import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {createArchiveHost} from './session-host.mjs';
import {canonical,sha} from '../plugins/catalog.mjs';

test('现代人生普通入口同时启用窗口和总结，原文只出现在窗口内',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'modern-life-memory-'));
  const {store,plugins,handle}=await createArchiveHost(dir,null,{cardId:'modern-life',name:'中性测试',system:'中性夹具',autoSummaryV2:true});
  t.after(()=>plugins.close());
  async function call(route,data){
    let value;
    await handle({route:'api/'+route,method:data?'POST':'GET',data,plugins,send:(status,result)=>{
      assert.ok(status===200||status===201,String(status));value=result;
    }});
    assert.ok(value);return value;
  }
  async function grant(pluginId,action,s){
    const catalog=await plugins.catalog(),item=catalog.plugins.find(p=>p.id===pluginId);
    await plugins.change(action,{operationId:randomUUID(),pluginId,version:item.version,artifactSha256:item.artifactSha256,manifestSha256:item.manifestSha256,expectedRegistryRevision:catalog.revision,
      ...(s?{sessionId:s.id,expectedSessionRevision:s.revision,permissions:item.permissions}:{})});
  }
  await grant('rpg.history-window','install');await grant('rpg.rolling-summary','install');
  const session=await call('sessions',{opening:'中性开场'});
  await grant('rpg.rolling-summary','enable',session);
  const path='sessions/'+session.id;
  for(let i=1;i<=22;i++){
    const input='独有标记-'+i,status=await call(path+'/memory-palace'),preview=await call(path+'/memory-composition/preview',{input});
    const body={operationId:randomUUID(),expectedSessionRevision:status.sessionRevision,expectedMemoryRevision:status.memoryRevision,expectedContextPolicyRevision:status.effectivePolicy.revision,input,previewHash:preview.previewHash};
    await call(path+'/send',body);await store.memoryTasks.wait(session.id);
    const saved=await store.read(session.id),op=saved.memoryTasks.operations[body.operationId];
    assert.equal(op.status,'complete',op.error);
    const wire=op.tasks.find(task=>task.purpose==='story');
    assert.equal(sha(canonical(wire.messages)),preview.requestHash);
    if(i<22)assert.ok(!op.plan.some(stage=>stage.stageId==='round-summary-merge'));
    if(i===22){
      assert.deepEqual(op.tasks.map(task=>task.stageId),['story','round-summary-small','round-summary-merge']);
      const next=await call(path+'/memory-composition/preview',{input:'下一轮'});
      assert.equal(next.timeline.largeThrough,20);assert.deepEqual(next.timeline.smallTurns,[]);
      assert.deepEqual(next.timeline.selectedTurns,[21,22]);assert.deepEqual(next.timeline.gaps,[]);
    }
    if(i===4){
      assert.deepEqual(preview.timeline.selectedTurns,[2,3]);assert.deepEqual(preview.timeline.smallTurns,[1]);
      assert.deepEqual(wire.messages.filter(m=>m.role==='user').map(m=>m.content),['独有标记-2','独有标记-3','独有标记-4']);
      assert.equal(wire.messages.filter(m=>m.role==='assistant').length,2);
    }
  }
});
