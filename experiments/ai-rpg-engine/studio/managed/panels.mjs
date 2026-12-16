import {parseFragment,serialize} from 'parse5';

const esc=v=>String(v).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const text=n=>n?.value??(n?.childNodes??[]).map(text).join('');
const heading=n=>n.tagName==='details'?text(n.childNodes.find(x=>x.tagName==='summary')).trim():'';
// Drop only a declared account block. Source offsets keep the rest of the
// author's Markdown, whitespace, inline entities and other panels intact.
export function withoutLedger(raw,title){
  if(!raw.includes('<'))return raw;
  const pending=[parseFragment(raw,{sourceCodeLocationInfo:true})],ranges=[];
  while(pending.length){
    const node=pending.pop(),loc=node.sourceCodeLocation;
    // A parser-created closing tag can span unrelated prose to the end
    // of the response. Only splice ranges with an explicit closing tag.
    if(heading(node)===title&&loc?.endTag){
      ranges.push([loc.startOffset,loc.endOffset]);
    }else if(node.childNodes){
      for(const child of node.childNodes)pending.push(child);
    }
  }
  if(!ranges.length)return raw;
  let end=0,clean='';
  for(const [start,stop] of ranges.sort((a,b)=>a[0]-b[0])){
    if(start>=end)clean+=raw.slice(end,start);
    end=Math.max(end,stop);
  }
  return clean+raw.slice(end);
}

function table(rows) {
  return '<table><tbody>'+rows.map(([k,v])=>'<tr><th>'+esc(k)+'</th><td>'+esc(v)+'</td></tr>').join('')+'</tbody></table>';
}
function details(name,content) {
  return parseFragment('<details open><summary>'+esc(name)+'</summary>'+content+'</details>').childNodes[0];
}
// Only splice the display copy, after the standard renderer has sanitized it.
// The text provider receipt, saved raw story and history are never rewritten.
export function composePanels(html,frame,pack) {
  const doc=parseFragment(html);
  const timeline=table(frame.rows.filter(x=>x.section==='schedule').map(x=>[x.label,x.value]));
  const ledger=table(frame.rows.map(x=>[x.label,x.value+(x.source?' · '+x.source:'')]));
  const changes=frame.events.flatMap(e=>e.changes.map(([what,before,after])=>[e.action+' · '+what,before+' → '+after]));
  const local=details(pack.ledger,ledger+(changes.length?table(changes):'<p>本轮无新结算</p>'));
  let scene;
  function inspect(parent) {
    parent.childNodes=parent.childNodes.filter(n=>{
      if(heading(n)===pack.ledger)return false;
      if(heading(n)===pack.scene&&!scene)scene=n;
      if(n.childNodes)inspect(n);
      return true;
    });
  }
  inspect(doc);
  if(!scene) {
    scene=details(pack.scene,'');
    scene.parentNode=doc;
    const index=doc.childNodes.findIndex(n=>heading(n)===pack.memory);
    doc.childNodes.splice(index<0?doc.childNodes.length:index,0,scene);
  }
  const clock=parseFragment(timeline).childNodes[0];
  clock.parentNode=scene;
  scene.childNodes.splice(scene.childNodes.findIndex(n=>n.tagName==='summary')+1,0,clock);
  const children=scene.parentNode.childNodes;
  local.parentNode=scene.parentNode;
  children.splice(children.indexOf(scene)+1,0,local);
  return serialize(doc);
}

// Reconstruct an immutable display copy for each turn. Only committed action
// turns advance STM numbering. Six source rows stay traceable inside each LTM.
export function enginePanels(turns,frames,pack){
  const notes=[];
  return turns.map((t,i)=>{
    const frame=frames[i],clean=withoutLedger(t.html,pack.memory);
    const root=parseFragment(clean);
    let location='';
    function inspect(n){
      if(heading(n)===pack.scene&&!location)location=n.childNodes.filter(x=>x.tagName!=='summary')
        .map(text).join(' ').replace(/\s+/gu,' ').trim().slice(0,110);
      else for(const c of n.childNodes??[])inspect(c);
    }
    inspect(root);
    if(frame.events.length){
      const trace=frame.events.map(e=>'回执 '+e.number+' · '+e.at+' '+e.action).join(' / ');
      const where=frame.rows.find(x=>x.key==='place')?.value;
      notes.push('S'+(notes.length+1)+' · 第 '+frame.turn+' 轮 · '+[where,trace,location&&'现场摘录「'+location+'」'].filter(Boolean).join(' · '));
    }
    const rows=[['PIN',frame.pins?.join(' / ')||'暂无']];
    let first=0;
    for(;first+6<=notes.length;first+=6)rows.push(['LTM · L'+(first/6+1),notes.slice(first,first+6).join(' / ')]);
    if(!first)rows.push(['LTM','暂无']);
    rows.push(['STM',notes.slice(first).join(' / ')||'暂无']);
    const memory=details(pack.memory,table(rows));
    memory.attrs=[];
    const rendered=parseFragment(composePanels(clean,frame,pack));
    function insert(n){
      const list=n.childNodes??[],at=list.findIndex(x=>heading(x)===(pack.beforeMemory??pack.ledger));
      if(at>=0){
        list.splice(at+1,0,memory);
        memory.parentNode=n;
        return true;
      }
      return list.some(insert);
    }
    if(!insert(rendered))rendered.childNodes.push(memory);
    return {...t,html:serialize(rendered)};
  });
}
