// Build a self-contained, read-only local review. Raw prompts, private host
// files and complete old provider replies never enter this HTML file.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {hash} from '../../../agent-core/contracts.mjs';

const [dir,output]=process.argv.slice(2);
assert.ok(isAbsolute(dir)&&isAbsolute(output));
const source=file=>readFile(new URL(file,import.meta.url),'utf8');
const read=async name=>JSON.parse(await readFile(join(dir,name+'.json'),'utf8'));
const size=value=>{
  const s=typeof value==='string'?value:JSON.stringify(value);
  return {characters:Array.from(s).length,bytes:Buffer.byteLength(s)};
};
const measure=({messages,tools,task,hash:request})=>{
  const input=messages.findLastIndex(m=>m.role==='user');
  const parts={};
  messages.forEach((m,i)=>{
    const name=m.role==='system'?'系统与登记资料':i<input?'历史':i===input?'本次输入':m.role==='tool'?'工具结果':'工具调用';
    const prev=parts[name]??{characters:0,bytes:0},curr=size(m);
    parts[name]={characters:prev.characters+curr.characters,bytes:prev.bytes+curr.bytes};
  });
  if(tools.length)parts['工具声明']=size(tools);
  const total=size({messages,...(tools.length?{tools}:{})});
  const sum=k=>Object.values(parts).reduce((n,p)=>n+p[k],0);
  parts['外层结构']={characters:total.characters-sum('characters'),bytes:total.bytes-sum('bytes')};
  return {task,request,messagesHash:hash(messages),...total,parts,
    ...(task==='speaker'?{speaker:messages}:{}),
    ...(task==='continued'?{result:messages.at(-1).content,call:messages.at(-2).tool_calls[0].function}:{})};
};
const stats=calls=>{
  const items=calls.map(measure);
  const sum=k=>items.reduce((n,i)=>n+i[k],0);
  return {items,characters:sum('characters'),bytes:sum('bytes')};
};
const report={};
for(const id of ['tower','shop']){
  const {snapshots:steps,calls}=await read(id+'-walk');
  const replay=await read(id+'-replay'),negative=await read(id+'-negative');
  const {v4,v5}=await read(id+'-comparison');
  assert.equal(steps.length,8);
  assert.deepEqual(v4.map(x=>x.task),v5.map(x=>x.task));
  for(const s of steps){
    if(s.review)delete s.review.proposalId;
    assert.equal(s.events.length,s.revision);
    if(s.actor){
      assert.deepEqual(s.source.map(x=>x.ref),s.actor.known.map(x=>x.ref));
      assert.ok(s.speaker.cited.every(k=>s.actor.known.find(y=>y.ref===k.ref&&y.text===k.text)));
    }
  }
  const current=stats(calls);
  if(id==='shop'){
    for(const [left,right] of [[4,6],[5,7]]){
      const see=i=>current.items.slice(steps[i].from,steps[i].to).find(x=>x.task==='speaker').speaker;
      assert.deepEqual(see(left),see(right));
    }
  }
  report[id]={steps,current,replay,negative,v4:stats(v4),v5:stats(v5)};
  console.log(id,JSON.stringify([current,report[id].v4,report[id].v5].map(({items,bytes,characters})=>
    ({requests:items.length,bytes,characters}))));
}
const styles=await source('disclosure.css'),client=await source('disclosure-client.mjs');
const page=(await source('disclosure.html'))
  .replace('/*STYLES*/',()=>styles)
  .replace('/*SCRIPT*/',()=>client)
  .replace('/*DATA*/',()=>JSON.stringify(report).replaceAll('<','\\u003c'));
await writeFile(output,page,{flag:'wx'});
