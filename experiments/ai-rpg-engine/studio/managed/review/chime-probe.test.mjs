import {test} from 'node:test';
import assert from 'node:assert/strict';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {mkdtemp,rm} from 'node:fs/promises';
import {directCards,fixtureStory} from '../consent/catalog.mjs';
import {runChimeProbe} from './chime-probe.mjs';
import {narrativeMetrics} from './consent-probe.mjs';

async function lab(t,{approve,breakFirst}={}){
  const directory=await mkdtemp(join(tmpdir(),'r9-text-'));
  assert.ok(directory.startsWith(join(tmpdir(),'r9-text-')));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const log=new Map(),calls=[];
  const run=()=>runChimeProbe({directory,approve,replayForTest:true,save:async(k,r)=>{
    assert.ok(!log.has(k));
    log.set(k,structuredClone(r));
  },exchange:async(k,c)=>{
    calls.push(k);
    const raw='桌边停了一拍。\n'+fixtureStory(directCards().find(p=>p.id==='normal-c218'),c.frame);
    const msg={choices:[{index:0,delta:{content:raw},finish_reason:breakFirst==='length'?'length':'stop'}]};
    const sse='data: '+JSON.stringify(msg)+'\n\ndata: '+JSON.stringify({choices:[],usage:{cost:0}})+'\n\ndata: [DONE]\n\n';
    return {sse,raw:breakFirst==='drift'?raw+'x':raw};
  }});
  return {calls,run,get:k=>log.get(k)};
}

test('ordinary narration stays read only in three isolated archives, then resumes the approved one with one event',async t=>{
  const {get,run}=await lab(t,{approve:async r=>r.action.actionId==='play-cue'&&r.revision===2});
  const r=await run();
  assert.equal(new Set(r.initial).size,3);
  assert.deepEqual(r.stages,['G1','G2','G3','G4']);
  const [one,two,three,four]=r.stages.map(k=>get(k+'-host-input'));
  assert.equal(one.player,four.player);
  assert.equal(one.input,two.input);
  assert.equal(two.input,three.input);
  assert.equal(one.packet.messages[1].content.length,156);
  assert.deepEqual([one,two,three,four].map(p=>p.frame.agreement.used),[false,false,false,true]);
  assert.deepEqual([one,two,three,four].map(p=>p.frame.receipts.map(x=>x.number)),[[],[],[],[3]]);
  assert.equal(four.frame.openingSpeech.name,'值班负责人');
  assert.equal(get('fixed-witness').source,'simulation');
  assert.deepEqual([one,two,three,four].map(p=>p.frame.agreement.choice),['accept','decline','unknown','accept']);
  assert.deepEqual([one,two,three,four].map(p=>p.matched.length),[1,1,1,1]);
  assert.deepEqual([one,two,three,four].map(p=>p.revision),[2,2,2,3]);
  assert.equal(four.packet.messages.at(-2).content,get('G1-outcome').storedRaw);
  assert.deepEqual(get('local-play').event,get('mock-replay').receipt);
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
  for(const id of ['play-proposal','local-play','mock-replay','G4-host-input'])assert.equal(get(id),undefined);
});
for(const [name,reason] of [['length',/TEXT_TRUNCATED/],['drift',/INCOMPLETE_STREAM/]]){
  test('bad first response stops before confirmation or retry: '+name,async t=>{
    const {run,get,calls}=await lab(t,{approve:async()=>true,breakFirst:name});
    await assert.rejects(run(),reason);
    assert.deepEqual(calls,['G1']);
    for(const id of ['play-proposal','local-play','G1-outcome'])assert.equal(get(id),undefined);
  });
}
test('body length excludes panels and counts Han characters only, extra panels fail separately',()=>{
  const body='春风。<details><summary>甲</summary>隐藏</details>';
  assert.deepEqual(narrativeMetrics(body,['甲']),{han:2,panels:['甲'],ordered:true});
  assert.equal(narrativeMetrics(body+body,['甲']).ordered,false);
});
