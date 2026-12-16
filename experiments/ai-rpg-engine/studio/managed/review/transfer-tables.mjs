// Audit known HTML fixture shapes only. This never transforms a player's text.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {result} from '../boundary-fixture.mjs';
import {kind,headers} from './agreement-paths.mjs';
import {openTransfer,source} from './transfer-trial.mjs';

export function inspectTables(text){
  const captured={};
  for(const [,id,body] of text.matchAll(/<table\b[^>]*>\s*(?:<caption>)?(PIN|LTM|STM)(?:<\/caption>)?([\s\S]*?)<\/table>/g)){
    assert.equal(captured[id],undefined);
    const cols=Array.from(body.matchAll(/<th\b[^>]*>([\s\S]*?)<\/th>/g),m=>m[1]);
    const rows=Array.from(body.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/g),m=>
      Array.from(m[1].matchAll(/<td\b[^>]*>([\s\S]*?)<\/td>/g),n=>n[1])).filter(row=>row.length);
    captured[id]={cols,rows,widths:rows.map(row=>row.length),
      mismatches:rows.filter(row=>row.length!==cols.length).length};
  }
  return captured;
}

// The literal ellipsis denotes the documented markup example, not a panel.
const templateTitles=t=>headers(t).filter(h=>h!=='…');
export function inspectTurn(card,turn){
  const template=source(card).doc.sources.system;
  const titles=templateTitles(template);
  assert.equal(titles.length,9);
  assert.deepEqual(headers(turn.raw),titles);
  assert.deepEqual(headers(turn.html),titles);
  const ref=inspectTables(template);
  for(const [id,n] of Object.entries(card.tables))assert.equal(ref[id].cols.length,n);
  const raw=inspectTables(turn.raw),shown=inspectTables(turn.html);
  assert.deepEqual(shown,raw);
  for(const [id,value] of Object.entries(raw))assert.deepEqual(value.cols,ref[id].cols);
  const body=turn.raw.split('<details')[0];
  return {titles,han:(body.match(/\p{Script=Han}/gu)??[]).length,
    captionTags:[turn.raw,turn.html].map(t=>(t.match(/<caption>/g)??[]).length),
    tables:Object.keys(raw).length?raw:null};
}

function specimen(card,split){
  const template=source(card).doc.sources.system;
  const rawTables=template.match(/<table><caption>(?:PIN|LTM|STM)<\/caption>[\s\S]*?<\/table>/g);
  assert.equal(rawTables.length,3);
  const tables=rawTables.map(raw=>{
    const [id]=Object.keys(inspectTables(raw));
    const cells=Array.from({length:card.tables[id]},(_,i)=>id+' '+(i+1));
    if(id==='STM'){
      cells[0]='S001 · 当日';
      if(split)cells.splice(0,1,'S001','当日');
    }
    const row='<tr>'+cells.map(v=>'<td>'+v+'</td>').join('')+'</tr>';
    return raw.includes('<tbody>')?raw.replace(/<tbody>[\s\S]*?<\/tbody>/,'<tbody>'+row+'</tbody>'):
      raw.replace('</table>',row+'</table>');
  });
  const group=template.match(/<summary>([^<]+)<\/summary><table><caption>PIN/)[1];
  return '静态验收样本。\n'+templateTitles(template).map(title=>'<details><summary>'+title+'</summary>'+
    (title===group?tables.join(''):'<p>静态示例</p>')+'</details>').join('\n');
}

export async function tableTrials(dir,card){
  const raw=[specimen(card,false),specimen(card,true)];
  let i=0;
  const v=await openTransfer(join(dir,card.id),card,card.cases[0][0],
    {complete:c=>{if(kind(c)==='story')return result(raw[i++]);}});
  try{
    const s=await v.f.send(v.s,'继续查看。');
    assert.equal(i,2);
    assert.deepEqual(s.managed.events,[]);
    return s.turns.map((t,j)=>{
      assert.equal(t.raw,raw[j]);
      const r=inspectTurn(card,t);
      assert.deepEqual(Object.keys(r.tables),['PIN','LTM','STM']);
      assert.deepEqual(Object.values(r.tables).map(t=>t.mismatches),[0,0,j]);
      return {...r,raw:t.raw,html:t.html};
    });
  }finally{await v.close();}
}
