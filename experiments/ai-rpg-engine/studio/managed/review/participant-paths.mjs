// Test and read-only review drivers. Requests enter the ordinary published
// archive dispatcher with a local simulation, never a provider credential.
import assert from 'node:assert/strict';
import {participantInstruction} from '../../../agent-core/managed/participant.mjs';
import {witnessInstruction} from '../../../agent-core/managed/speech.mjs';
import {command,openFixture,row} from '../fixture.mjs';
import {purpose} from '../boundary-sample.mjs';
import {simulatedControl} from '../simulation.mjs';
import {steps,storeSteps,plugins,adopt} from '../boundary-fixture.mjs';

export const sell=command('exchange','packs'),wait=command('wait','quote'),show=command('inspect','packs');
export const written='按刚才的报价卖给他一包';
export const totals=s=>['till','shelf','margin'].map(k=>parseInt(row(s,'resource/'+k),10));
export const phase=s=>s.managed.participant?.phase;
export const typeOf=c=>c.body.messages[0].content===participantInstruction?'人物决定':
  c.body.messages[0].content===witnessInstruction?'独立发言':({action:'行动解释',continued:'查询后提案',small:'小结',large:'大总结',memory:'记忆',story:'普通叙事'})[purpose(c)];
export const decisions=calls=>calls.filter(c=>typeOf(c)==='人物决定');
export const stamp=s=>({proposalId:s.managed.review.proposalId,proposalHash:s.managed.review.proposalHash});
export async function visit(directory,{preset='one-task',complete,branch=false,legacy=false,tower=false,record=false,memory=false,reviewHoldout=false}={}){
  const calls=[],responses=new Map();
  const connect=()=>{
    const control=simulatedControl({participant:!legacy,evolution:true,complete,observe:c=>calls.push(c)});
    if(reviewHoldout)control.managedTrial.reviewHoldout=true;
    if(record){
      const fetcher=control.fetcher;
      control.fetcher=async(...args)=>{
        const response=await fetcher(...args);
        if(args[1].method==='POST'){
          const payload=await response.clone().json();
          responses.set(payload.receipt.requestId,payload);
        }
        return response;
      };
    }
    return openFixture(directory,tower?51:56,false,undefined,control);
  };
  let f=await connect();
  try{
    const created=await f.create();
    const index=legacy||tower?0:created.managed.options.findIndex(o=>o.id===preset);
    assert.ok(index>=0);
    let s=await f.provision(created,index);
    if(memory)s=await plugins(f,s,['history-window','rolling-summary','memory-palace']);
    if(branch)s=await plugins(f,s,['branch-save','history-window']);
    s=await f.send(s,s.managed.opening);
    assert.equal(s.operation.status,'complete');
    return {get f(){return f;},s,calls,responses,reopen:async()=>{await f.close();f=await connect();return f;},close:()=>f.close()};
  }catch(e){await f.close();throw e;}
}
export async function quote(v,speech=false){
  const f=v.f;
  let s=await steps(f,v.s,storeSteps);
  if(speech)s=await adopt(f,s);
  s=await f.send(s,'我先把标价说清楚，等对方决定。');
  assert.equal(s.operation.status,'complete');
  assert.deepEqual(totals(s),[3470,2,0]);
  return s;
}
export async function ask(f,s,expected,op={}){
  const out=await f.act(s,'ask-participant',op);
  assert.equal(out.phase,expected,JSON.stringify(out));
  const after=await f.get(s.id);
  assert.deepEqual(after.managed.events,s.managed.events);
  assert.deepEqual(after.managed.perspective,s.managed.perspective);
  assert.deepEqual(totals(after),totals(s));
  assert.equal(after.managed.stateRevision,s.managed.stateRevision);
  assert.equal(phase(after),expected);
  return after;
}
