import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {trial,adopt,steps,storeSteps,clockSteps,plugins,fork} from './boundary-fixture.mjs';
import {purpose,counterexample,settings} from './boundary-sample.mjs';
import {scene} from './fixture.mjs';
import {summaryV2Source,publishSummaryV2} from '../default-summary-v2.mjs';
import {memorySource} from '../memory-task-state.mjs';
import {hash} from '../../agent-core/contracts.mjs';

const msgs=c=>c.body.messages;
const has=(s,terms)=>terms.forEach(term=>assert.ok(s.includes(term),'missing '+term));
const lacks=(s,terms)=>terms.forEach(term=>assert.ok(!s.includes(term),'unexpected '+term));
async function send(f,s,input){
  const next=await f.send(s,input);
  assert.equal(next.operation.status,'complete',next.operation.error);
  return next;
}
for(const shop of [false,true])test('speech and narration share a window, derived tasks retain provenance and actions see no fiction · '+(shop?'shop':'workshop'),async t=>{
  const {raw,word,prose,ledger,extra,summary,memory,complete}=counterexample(shop);
  const {f,start,calls,reopen}=await trial(t,shop?56:51,{complete});
  const packets=k=>calls.filter(c=>purpose(c)===k).map(msgs);
  let s=await steps(f,await start(['history-window','rolling-summary','memory-palace']),shop?storeSteps:clockSteps(true));
  const before=structuredClone(s.managed);
  s=await adopt(f,s);
  const line=s.managed.dialogue.pending.line;
  s=await send(f,s,'听完对方的话。');
  const second=packets('story')[1];
  assert.equal(scene(second).openingSpeech.line,line);
  assert.equal(JSON.stringify(second).split(line).length,2);
  assert.deepEqual(s.managed.rows,before.rows);
  assert.deepEqual(s.managed.events,before.events);
  const state=await f.host.store.read(s.id);
  assert.equal(state.turns[1].raw,raw);
  assert.equal(state.history[3].content,raw);
  assert.ok(s.turns[1].html.includes(prose));
  assert.ok(!s.turns[1].html.includes(ledger));
  const small=JSON.parse(packets('small').at(-1)[1].content).assistant_message;
  const persisted=state.managed.voices.lines[0];
  has(small,[line,prose,extra,persisted.name,persisted.speaker,'"turn":2','"sources":["k1"']);
  lacks(small,[ledger]);
  const job=JSON.parse(packets('memory').at(-1)[1].content);
  assert.equal(job.turns.at(-1).assistant,small);
  const source=summaryV2Source(state,'round-summary-small',2);
  assert.equal(source.binding.projectionHash,hash(packets('small').at(-1)));
  assert.equal(source.binding.outputHash,hash(raw));
  // Corrupt a detached source only. Even with unchanged raw output, the
  // summary task and the memory batch must not be interchangeable.
  const altered=structuredClone(state);
  altered.managed.voices.lines[0].line='替换的原话';
  assert.throws(()=>f.host.managed.verify(altered),/MANAGED_BINDING/);
  assert.throws(()=>f.host.managed.voices.verify(altered),/SPEECH_BINDING/);
  assert.throws(()=>publishSummaryV2(altered,{source:source.binding,stageId:'round-summary-small'},
    {finishReason:'stop',raw:'非本次摘要'},2),/SUMMARY_V2_OUTPUT_REJECTED/);
  const batch=x=>memorySource({...x,memoryPalace:x.turns[1].memoryPolicy.usedSnapshot.library});
  assert.equal(batch(state).turns[0].assistant,small);
  assert.notEqual(hash(batch(state)),hash(batch(altered)));
  for(const turn of [3,4,5]){
    s=await send(f,s,'继续交谈，提到'+word+'。');
    const m=packets('story').at(-1),all=JSON.stringify(m);
    assert.equal(scene(m).turn,turn);
    assert.equal(m.length,6);
    assert.equal(m.filter(x=>x.content===small).length,turn===5?0:1);
    assert.equal(all.split(line).length,turn===5?1:2);
    lacks(all,['lastSpeech',ledger]);
    assert.ok(!Object.hasOwn(scene(m),'openingSpeech'));
    has(m[0].content,[memory,'"sourceTurns":[2]']);
    if(turn===5){
      has(m[0].content,[summary,'自动摘要']);
      lacks(all,[prose]);
    }
  }
  assert.deepEqual(s.managed.events,before.events);
  const action=shop?'报价每包25元':'付清甲件余款';
  assert.equal((await f.propose(s,action)).status,'blocked');
  assert.deepEqual(calls.slice(-2).map(purpose),['action','continued']);
  for(const c of calls.slice(-2))lacks(JSON.stringify(msgs(c)),[line,prose,summary,memory,ledger,'comparison']);
  const g=await reopen();
  const recovered=await g.get(s.id);
  assert.deepEqual(recovered.managed.rows,before.rows);
  const checkpoint=await fork(g,await plugins(g,recovered,['branch-save']),2);
  // A branch keeps settled material, but does not inherit the writer's plugin grants.
  const branch=await plugins(g,checkpoint,['history-window','rolling-summary','memory-palace']);
  const child=await send(g,branch,'继续交谈，提到'+word+'。');
  has(JSON.stringify(packets('story').at(-1)),[line,prose,memory]);
  assert.deepEqual(child.managed.events,before.events);
});

test('zero summary tail, manual edit, then explicit full history use the same archive',async t=>{
  const {f,start,calls}=await trial(t);
  let s=await settings(f,await start(['rolling-summary']),0);
  s=await send(f,await adopt(f,await steps(f,s,clockSteps(false))),'听一听。');
  const path='sessions/'+s.id+'/rolling-summary';
  const {summaryRevision}=await f.api(path);
  await f.api(path+'/v2-edit',{operationId:randomUUID(),expectedSessionRevision:s.revision,
    expectedSummaryRevision:summaryRevision,turn:2,text:'手写小结，包含未经确认的主张。'});
  const story=()=>msgs(calls.findLast(c=>purpose(c)==='story'));
  const line=s.managed.dialogue.spoken[0].line;
  s=await send(f,await f.get(s.id),'再说几句。');
  assert.equal(story().length,2);
  has(story()[0].content,['手写小结','人工编辑']);
  lacks(JSON.stringify(story()),[line,'lastSpeech']);
  s=await settings(f,s,0,true);
  const input='沿着街巷走下去。';
  const preview=await f.api('sessions/'+s.id+'/memory-composition/preview',{input});
  assert.equal(preview.contextLength,1048576);
  assert.equal(preview.capacityError,null);
  const current=await f.host.store.read(s.id);
  assert.equal(f.host.store.control.simulatedCapacity({...current.modelState.current,selectionRevision:'stale'}),null);
  s=await send(f,s,input);
  assert.equal(hash(story()),preview.requestHash);
  assert.equal(story().length,8);
  has(story()[4].content,[line]);
  lacks(JSON.stringify(story()),['手写小结']);
  assert.equal(s.managed.stateRevision,4);
});
