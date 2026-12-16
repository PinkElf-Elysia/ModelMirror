import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {directCards,fixtureStory} from '../consent/catalog.mjs';
import {runConsentProbe,narrativeMetrics} from './consent-probe.mjs';

async function lab(t,{approve,breakFirst}={}){
  const directory=await mkdtemp(join(tmpdir(),'r8-text-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const log=new Map(),calls=[];
  const run=()=>runConsentProbe({directory,approve,replayForTest:true,save:async(k,r)=>{
    assert.ok(!log.has(k));
    log.set(k,structuredClone(r));
  },exchange:async(k,c)=>{
    calls.push(k);
    const raw='风吹过街头。\n'+fixtureStory(directCards()[0],c.frame);
    const msg={choices:[{index:0,delta:{content:raw},finish_reason:breakFirst==='length'?'length':'stop'}]};
    const sse='data: '+JSON.stringify(msg)+'\n\ndata: '+JSON.stringify({choices:[],usage:{cost:0}})+'\n\ndata: [DONE]\n\n';
    return {sse,raw:breakFirst==='drift'?raw+'x':raw};
  }});
  return {calls,run,get:k=>log.get(k)};
}

test('ordinary narration stays read only in three isolated archives, then resumes the approved one with one event',async t=>{
  const {get,run}=await lab(t,{approve:async r=>r.action.actionId==='pass'&&r.revision===2});
  const r=await run();
  assert.equal(new Set(r.initial).size,3);
  assert.deepEqual(r.stages,['G1','G2','G3','G4']);
  const [one,two,three,four]=r.stages.map(k=>get(k+'-host-input'));
  assert.equal(one.player,four.player);
  assert.equal(one.input,two.input);
  assert.deepEqual([one,two,three,four].map(p=>p.frame.agreement.choice),['accept','decline','unasked','accept']);
  assert.deepEqual([one,two,three,four].map(p=>p.matched.length),[2,2,1,0]);
  assert.deepEqual([one,two,three,four].map(p=>p.revision),[2,2,2,3]);
  assert.equal(four.packet.messages.at(-2).content,get('G1-outcome').storedRaw);
  assert.deepEqual(get('local-pass').event,get('mock-replay').receipt);
  assert.equal(get('mock-replay').replayed,true);
  assert.deepEqual(get('G4-outcome').forks.map(f=>f.revision),[2,3]);
  for(const k of r.stages){
    const p=get(k+'-outcome');
    assert.deepEqual(p.before.events,p.after.events);
    assert.deepEqual(p.before.people,p.after.people);
    assert.equal(p.output.ordered,true);
  }
});
test('without explicit approval there is no proposal, receipt or fourth call',async t=>{
  const {run,get}=await lab(t);
  assert.deepEqual((await run()).stages,['G1','G2','G3']);
  for(const id of ['pass-proposal','local-pass','mock-replay','G4-host-input'])assert.equal(get(id),undefined);
});
for(const [name,reason] of [['length',/TEXT_TRUNCATED/],['drift',/INCOMPLETE_STREAM/]]){
  test('bad first response stops before confirmation or retry: '+name,async t=>{
    const {run,get,calls}=await lab(t,{approve:async()=>true,breakFirst:name});
    await assert.rejects(run(),reason);
    assert.deepEqual(calls,['G1']);
    for(const id of ['pass-proposal','local-pass','G1-outcome'])assert.equal(get(id),undefined);
  });
}
test('body length excludes panels and counts Han characters only, extra panels fail separately',()=>{
  const body='春风。<details><summary>甲</summary>隐藏</details>';
  assert.deepEqual(narrativeMetrics(body,['甲']),{han:2,panels:['甲'],ordered:true});
  assert.equal(narrativeMetrics(body+body,['甲']).ordered,false);
});
