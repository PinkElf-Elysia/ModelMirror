// Measurement only. Never routed through a provider. Each group preserves
// the same current user input, card, book matches and selected turn numbers.
import assert from 'node:assert/strict';
export const marker='【宿主已核准的本轮资料】\n';
export const size=s=>[...s].length;
const measure=s=>[size(s),Buffer.byteLength(s)];
const sum=(a,b)=>[a[0]+b[0],a[1]+b[1]];
const sub=(a,b)=>[a[0]-b[0],a[1]-b[1]];
export const totals=items=>{
  const result={};
  for(const item of items)for(const [k,v] of Object.entries(item))result[k]=sum(result[k]??[0,0],v);
  return result;
};
export const countHan=text=>(text.split('<details')[0].replace(/<[^>]*>/g,'').match(/\p{Script=Han}/gu)??[]).length;
const take=r=>[r.label,r.value,...(r.source?[r.source]:[])];
function readFrame(system){
  const mark=system.indexOf(marker);
  if(mark<0)return '';
  return system.slice(mark+marker.length).split('\n')[0];
}
export function meter(body,book){
  const {messages,tools}=body,system=messages[0].content;
  const user=messages.findLastIndex(m=>m.role==='user');
  assert.ok(user>0);
  const scope=readFrame(system);
  const wire=measure(JSON.stringify(body));
  const fields={
    fixed:sub(sub(measure(system),measure(book)),measure(scope)),
    book:measure(book),state:measure(scope),
    // Cost comparison runs history-window only. Plugin combinations have
    // separate contract tests and must not silently enter this sample.
    summary:[0,0],memory:[0,0],
    history:measure(messages.slice(1,user).map(m=>m.content).join('')),
    input:measure(messages[user].content),
    tools:measure(tools?JSON.stringify(tools):''),
    call:measure(messages.slice(user+1).filter(m=>m.role==='assistant').map(m=>JSON.stringify(m)).join('')),
    result:measure(messages.slice(user+1).filter(m=>m.role==='tool').map(m=>m.content).join(''))
  };
  const business=Object.values(fields).reduce(sum,[0,0]);
  const envelope=sub(wire,business);
  assert.ok([...fields.fixed,...envelope].every(e=>e>=0));
  return {...fields,envelope,dynamic:sub(sub(business,fields.fixed),fields.book),wire};
}

export function compare(card,body,input,s,originalTurn){
  const {messages}=body,system=messages[0].content;
  const scope=readFrame(system);
  assert.ok(scope);
  const data=JSON.parse(scope),all=s.managed.rows.map(take);
  assert.equal(data.revision,s.managed.stateRevision);
  assert.equal(data.version,'managed-context/2');
  for(const [name,value] of data.values)assert.ok(all.some(([k,v])=>name===k&&value===v));
  const full=structuredClone(body);
  full.messages[0].content=system.replace(scope,()=>JSON.stringify({...data,values:all}));
  const pos=messages.findLastIndex(m=>m.role==='user');
  const history=messages.slice(1,pos);
  const built=card.assemble({history},input);
  assert.equal(built.current,messages[pos].content);
  const book=built.messages[0].content.replace(card.system,'');
  const {tools,tool_choice,...base}=body;
  const groups={};
  const raw={full,scoped:body};
  if(originalTurn){
    raw.bare={...base,messages:built.messages};
    // Proxy for an unadapted full-panel history. Use the *same* visible
    // snapshots, not invented model completions or future ledger rows.
    const included=s.turns.slice(s.turns.length-history.length/2);
    assert.equal(history.length,included.length*2);
    const originalHistory=history.map((m,i)=>{
      const t=included[Math.floor(i/2)];
      assert.equal(m.role,i%2?'assistant':'user');
      if(i%2)return {...m,content:t.html};
      assert.equal(t.input,m.content);
      return m;
    });
    raw.original={...base,messages:card.assemble({history:originalHistory},input).messages};
  }
  for(const [name,wire] of Object.entries(raw))groups[name]=meter(wire,book);
  return {groups,raw,data,book,all:all.length};
}
