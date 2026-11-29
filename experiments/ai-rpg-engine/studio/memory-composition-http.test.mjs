import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {start} from './server.mjs';
import {canonical,sha} from '../plugins/catalog.mjs';

test('eight combinations use the normal send route, frozen request and offline transport',async t=>{
 const directory=await mkdtemp(join(tmpdir(),'mm-compose-'));
 const h=await start({directory,port:0,memoryPalace:true,autoSummaryV2:true,limit:0});
 const origin='http://127.0.0.1:'+h.server.address().port;
 t.after(async()=>{await h.plugins.close();await new Promise(resolve=>h.server.close(resolve));});
 async function http(path,body,expected=200){
  const res=await fetch(origin+'/rpg-app/'+path,body===undefined?{}:{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  const data=await res.json();assert.equal(res.status,expected,path+' '+JSON.stringify(data.error));return data;
 }
 async function grant(pluginId,action,session){
  const catalog=await h.plugins.catalog(),p=catalog.plugins.find(p=>p.id===pluginId);
  await http((session?'earth/api/sessions/'+session.id+'/':'api/')+'plugins/'+pluginId+'/'+action,{operationId:randomUUID(),pluginId,version:p.version,artifactSha256:p.artifactSha256,manifestSha256:p.manifestSha256,expectedRegistryRevision:catalog.revision,...(session?{sessionId:session.id,expectedSessionRevision:session.revision}:{}),...(action==='enable'?{permissions:p.permissions}:{})});
 }
 for(const id of ['rpg.history-window','rpg.rolling-summary','rpg.memory-palace'])await grant(id,'install');
 for(const window of [false,true])for(const summary of [false,true])for(const palace of [false,true])
 await t.test([window,summary,palace].join('/'),async()=>{
  const s=await http('earth/api/sessions',{characterText:'中性测试',world:'表世界',mode:'offline',params:{}},201);
  const path='earth/api/sessions/'+s.id;
  assert.equal(s.historyWindow.config.turns,2);
  assert.equal((await h.plugins.historyAuthorization(s.id)).enabled,true);
  if(!window)await grant('rpg.history-window','disable',s);
  if(summary)await grant('rpg.rolling-summary','enable',s);
  if(palace){
   await grant('rpg.memory-palace','enable',s);
   const m=await http(path+'/memory-palace');
   await http(path+'/memory-palace/settings',{operationId:randomUUID(),expectedSessionRevision:m.sessionRevision,expectedMemoryRevision:m.memoryRevision,selectionId:'offline-sample',catalogRevision:'offline-v1'});
  }
  for(let i=0;i<3;i++){
   const input='离线 钟楼 '+i, status=await http(path+'/memory-palace'),preview=await http(path+'/memory-composition/preview',{input});
   assert.equal(preview.timeline.selectedTurns.length,Math.min(i,window?2:summary?1:0));
   const before=await h.earth.read(s.id);
   assert.deepEqual(await http(path+'/memory-composition/preview',{input}),preview);
   const send={operationId:randomUUID(),expectedSessionRevision:status.sessionRevision,expectedMemoryRevision:status.memoryRevision,expectedContextPolicyRevision:status.effectivePolicy.revision,input,previewHash:preview.previewHash};
   if(i===0){
    await http(path+'/send',{...send,previewHash:'0'.repeat(64)},409);
    assert.deepEqual((await h.earth.read(s.id)).requests,before.requests);
   }
   await http(path+'/send',send);await h.earth.memoryTasks.wait(s.id);
   const saved=await h.earth.read(s.id),op=saved.memoryTasks.operations[send.operationId];
   assert.equal(op.status,'complete',op.error);const task=op.tasks.find(task=>task.purpose==='story');
   assert.equal(task.messagesHash,preview.requestHash);
   assert.equal(task.messages.filter(m=>m.role==='assistant').length,preview.timeline.selectedTurns.length);
   assert.equal(task.output.evidence.record.requestHash,sha(JSON.stringify({sessionId:s.id,requestId:task.requestId,selectionId:task.selection.selectionId,selectionRevision:task.selection.selectionRevision,messages:task.messages,parameters:task.selection.parameters})));
   assert.ok(task.messages.at(-1).content.includes(input));assert.equal(saved.turns.length,i+1);
   assert.equal(sha(canonical(task.messages)),saved.turns[i].memoryPolicy.requestHash);
   if(i===2){
    if(palace)assert.ok(preview.entries.length>0);
    await http(path+'/send',send);assert.equal((await h.earth.read(s.id)).turns.length,3);
   }
  }
 });
 await t.test('missing summary requires input-bound single-operation consent before dispatch',async()=>{
  const s=await http('earth/api/sessions',{characterText:'中性缺口',world:'表世界',mode:'offline',params:{}},201);
  const path='earth/api/sessions/'+s.id;
  await grant('rpg.history-window','disable',s);
  async function intent(input){
   const status=await http(path+'/memory-palace'),p=await http(path+'/memory-composition/preview',{input});
   return {p,body:{operationId:randomUUID(),expectedSessionRevision:status.sessionRevision,expectedMemoryRevision:status.memoryRevision,expectedContextPolicyRevision:status.effectivePolicy.revision,input,previewHash:p.previewHash}};
  }
  for(const text of ['未总结的一','未总结的二']){
   const {body}=await intent(text);await http(path+'/send',body);await h.earth.memoryTasks.wait(s.id);
  }
  await grant('rpg.rolling-summary','enable',await h.earth.read(s.id));
  const {p,body}=await intent('确认本次省略');
  assert.deepEqual(p.timeline.gaps,[1]);
  const prior=await h.earth.read(s.id);
  await http(path+'/send',body,409);
  await http(path+'/send',{...body,input:'另一条指令',omitGaps:true},409);
  assert.deepEqual((await h.earth.read(s.id)).memoryTasks.operations,prior.memoryTasks.operations);
  await http(path+'/send',{...body,omitGaps:true});await h.earth.memoryTasks.wait(s.id);
  const next=await h.earth.read(s.id);
  assert.equal(next.turns.length,3);assert.equal(next.turns[2].memoryPolicy.requestHash,p.requestHash);
  const again=await intent('新操作');await http(path+'/send',again.body,409);
 });
});
