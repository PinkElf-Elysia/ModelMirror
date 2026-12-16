// Test and local acceptance drivers only. All requests cross the regular
// published archive dispatcher, terminating at simulatedControl.
import {randomUUID} from 'node:crypto';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openFixture,command} from './fixture.mjs';
import {simulatedControl} from './simulation.mjs';

export const result=content=>({status:'completed',finishReason:'stop',message:{role:'assistant',content}});
export const proposal=(actionId,targetId)=>({status:'completed',finishReason:'tool_calls',message:{role:'assistant',content:null,
  tool_calls:[{id:'demo-proposal',type:'function',function:{name:'prepare_action',arguments:JSON.stringify({actionId,targetId})}}]}});
export const storeSteps=[['install','till'],['install','rack'],['stock','packs'],['display','packs'],['quote','packs']];
export const clockSteps=late=>[['pay','first'],['collect','first'],['sign','first'],...(late?[['wait','counter']]:[]),['travel','meeting']];
export async function steps(f,s,actions){
  for(const [id,to] of actions)s=await f.run(s,command(id,to));
  return s;
}
export async function adopt(f,s){
  const ready=await f.act(s,'speak',{speaker:s.managed.dialogue.options[0].id});
  assert.equal(ready.status,'speech-ready');
  const draft=await f.get(s.id);
  const a=await f.act(draft,'adopt-speech',{key:draft.managed.dialogue.pending.key});
  assert.equal(a.status,'speech-adopted');
  return f.get(s.id);
}
export async function fork(f,s,turn){
  const {session}=await f.api('sessions/'+s.id+'/branches',{expectedSessionRevision:s.revision,
    name:'回到第 '+turn+' 轮',turn,operationId:randomUUID()});
  return f.get(session.id);
}
export async function plugins(f,s,list){
  for(const p of list){
    await f.enablePlugin(s,'rpg.'+p);
    s=await f.get(s.id);
    if(p==='memory-palace'){
      const path='sessions/'+s.id+'/memory-palace',status=await f.api(path);
      const model=(await f.api(path+'/catalog')).models[0];
      await f.api(path+'/settings',{operationId:randomUUID(),expectedSessionRevision:status.sessionRevision,
        expectedMemoryRevision:status.memoryRevision,selectionId:model.selectionId,catalogRevision:model.selectionRevision});
      s=await f.get(s.id);
    }
  }
  return s;
}
export async function trial(t,n=51,{directory,complete,boundary=true,disclosure=false,limit=100}={}){
  const root=directory??await mkdtemp(join(tmpdir(),'boundary-'));
  const calls=[];
  const open=()=>openFixture(root,n,false,undefined,simulatedControl({observe:c=>calls.push(c),complete,boundary,disclosure,dialogue:true,limit}));
  let f=await open();
  t.after(async()=>{
    await f.close();
    if(!directory)await rm(root,{recursive:true,force:true});
  });
  const start=async(list=['history-window'],extra='')=>{
    const ready=await plugins(f,await f.provision(await f.create()),list);
    const s=await f.send(ready,ready.managed.opening+extra);
    assert.equal(s.operation.status,'complete');
    return f.get(s.id);
  };
  return {f,start,calls,async reopen(){await f.close();f=await open();return f;}};
}
