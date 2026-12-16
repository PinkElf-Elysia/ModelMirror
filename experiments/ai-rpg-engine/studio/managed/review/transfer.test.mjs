// End-to-end regression for the second installed card, no live transport.
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {directCards,findDirectCard,installDirectCard} from '../consent/catalog.mjs';
import {oldCard,nextCard} from './transfer-cases.mjs';
import {openFixture} from '../fixture.mjs';
import {simulatedControl} from '../simulation.mjs';
import {source,transfer,openTransfer} from './transfer-trial.mjs';
import {compare,controls,counterexample} from './transfer-checks.mjs';
import {equivalent} from './transfer-registry.mjs';
import {tableTrials,inspectTurn} from './transfer-tables.mjs';

async function scratch(t){
  const root=await mkdtemp(join(tmpdir(),'transfer-r9-'));
  t.after(()=>rm(root,{recursive:true,force:true,maxRetries:3}));
  return root;
}

test('R9 selects both published origins by id and digest, with distinct scopes',async()=>{
  const cards=JSON.parse(await readFile(new URL('../consent/catalog.json',import.meta.url),'utf8'));
  for(const card of [oldCard,nextCard]){
    const entry=cards.find(q=>q.id===card.id);
    const pack=findDirectCard(card.id,card.sha);
    assert.ok(directCards().includes(pack));
    assert.deepEqual(pack.presets.map(p=>p.id),card.cases.map(([id])=>id));
    assert.equal(source(card).entry.id,card.id);
    assert.throws(()=>findDirectCard('other',card.sha),/CONSENT_SOURCE_CHANGED/);
    assert.throws(()=>findDirectCard(card.id,'0'.repeat(64)),/CONSENT_SOURCE_CHANGED/);
    assert.throws(()=>installDirectCard({...entry,scenes:[...entry.scenes,entry.scenes[0]]}),/CONSENT_REGISTRATION/);
    for(const preset of pack.presets)assert.equal(preset.rules.participant.mode,'fixed');
  }
  assert.throws(()=>findDirectCard(nextCard.id,oldCard.sha),/CONSENT_SOURCE_CHANGED/);
});

test('R9 three matched openings, withdrawal, exact replay, closed and independent forks',async t=>{
  const root=await scratch(t),paths=[];
  for(const row of nextCard.cases){
    const x=await transfer(root,nextCard,row);
    for(const turn of x.turns)assert.equal(inspectTurn(nextCard,turn).tables,null);
    paths.push(x);
  }
  assert.equal(compare(paths).requests,4);
});

test('R9 starting via buttons and starting via local tool requests have the same consequences',async t=>{
  const root=await scratch(t);
  for(const pair of nextCard.cases)await equivalent(root,nextCard,pair);
});

test('R9 flag off and unregistered control remain ordinary',async t=>{
  await controls(await scratch(t));
});

test('R9 prose, a quotation, summary and recalled memory cannot authorize or change observations',async t=>{
  const run=await counterexample(await scratch(t));
  assert.equal(run.failures.length,6);
  assert.equal(run.answer,'decline');
  assert.equal(run.events.length,2);
  assert.equal(Object.keys(run.start).length,4);
});

test('R9 the original templates keep their own table columns, including bad static rows',async t=>{
  const root=await scratch(t);
  for(const card of [oldCard,nextCard])await tableTrials(root,card);
});

test('R9 a normal night chat stays ordinary and cannot be retrofitted',async t=>{
  const f=await openFixture(await scratch(t),source(nextCard).number,false,undefined,simulatedControl({agreement:true}));
  t.after(()=>f.close());
  const plain=await f.create();
  const choice=plain.managed.options[0];
  const draft='这一班：深夜 · 首发值班室。留在夜班，继续工作。';
  const night=await f.send(plain,draft);
  assert.equal(night.operation.status,'complete');
  assert.equal(night.turns[0].input,draft);
  assert.equal(night.managed?.active??false,false);
  await assert.rejects(f.act(night,'enable',{preset:choice.id,bindingHash:choice.hash}),/MANAGED_NEW_SESSION_ONLY/);
  const reopened=await f.get(night.id);
  assert.deepEqual(reopened.turns,night.turns);
  assert.equal((await f.host.store.read(night.id)).managed??null,null);
});

test('R9 after an independent task the original session can close, keeping only its decision history active',async t=>{
  const root=await scratch(t);
  for(const [key,answer] of nextCard.cases.slice(1)){
    const v=await openTransfer(join(root,key),nextCard,key);
    try{
      const {f,commands:a}=v;
      let s=await f.run(await f.run(v.s,a.start),a.inform);
      assert.equal((await f.act(s,'ask-participant',{})).phase,answer);
      s=await f.run(await f.get(s.id),a.other);
      const history=s.managed.participant.history;
      s=await f.send(s,'分镜核对完了。');
      s=await f.run(s,a.end);
      const g=await v.reopen();
      const after=await g.get(s.id);
      assert.equal(after.managed.participant.state,'ended');
      assert.equal(after.managed.participant.phase,answer);
      assert.deepEqual(after.managed.participant.history,history);
      assert.deepEqual(after.managed.events.map(e=>e.action),['start','inform','other','end'].map(k=>v.d.steps[k].label));
      assert.deepEqual(after.managed.perspective.observers,[]);
      await assert.rejects(g.act(after,'ask-participant',{}),/PARTICIPANT_UNAVAILABLE/);
      assert.equal((await g.propose(after,a.perform)).status,'blocked');
      assert.deepEqual((await g.get(s.id)).managed.events,after.managed.events);
    }finally{await v.close();}
  }
});
