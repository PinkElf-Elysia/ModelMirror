import test from 'node:test';
import assert from 'node:assert/strict';
import {hash} from '../contracts.mjs';
import {verifyLedger,recordOperation,forkLedger} from './ledger.mjs';
import {blueprint,neutral} from './neutral-fixture.mjs';

const start=async()=>{
  const f=neutral();
  await f.run('post','log');f.line();f.next();
  return f;
};
test('a report cannot alter the underlying source; unrelated effects and ambiguous recipients fail closed',async()=>{
  const f=await start();
  const before=structuredClone(f.ledger.state);
  await f.run('say','rumor');
  before.stages.rumor='shared';
  assert.deepEqual(f.ledger.state,before);
  assert.equal(f.ledger.events.at(-1).disclosure.kind,'tell');
  for(const mutate of [
    b=>b.definition.actions[1].effects.push({kind:'advance',minutes:1}),
    b=>b.profile.routes[0].recipient='stranger',
    b=>b.styles[1].name=b.styles[0].name,
    b=>b.definition.actors.reader='未知',
    b=>b.profile.routes[1].proof=b.profile.routes[0].proof,
    b=>b.definition.actions[0].requires.push({kind:'stage',id:'rumor',is:'shared',reason:'信任'}),
    b=>b.profile.routes[0].proof.after='pass/note'
  ]){
    const b=blueprint();mutate(b);assert.throws(()=>neutral(b),{code:'DISCLOSURE_CONFIG'});
  }
});
test('selection never accepts a forged origin or a draft, ambiguous or unfinished line',async()=>{
  const f=neutral();
  assert.equal((await f.propose('file')).status,'blocked');
  await f.run('post','log'); f.line();
  assert.equal((await f.propose('file')).status,'blocked');
  f.next();
  const [row]=f.ledger.voices.lines;
  for(const lines of [[],[row,row],[{...row,turn:5}],[{...row,speaker:'reader'}]]){
    f.ledger={...f.ledger,voices:{draft:row,lines}};
    assert.equal((await f.propose('file')).status,'blocked');
    assert.equal(f.ledger.review,null);
    assert.equal(f.ledger.events.length,1);
  }
  await assert.rejects(f.send('propose',{action:{actionId:'file',targetId:'note',recipient:'other'}}),
    {code:'ACTION_ARGUMENTS'});
});
test('sealing binds a past public line before confirmation, including across read and branch',async()=>{
  const f=await start();
  await f.propose('file');
  const review=structuredClone(f.ledger),stamp=f.stamp();
  verifyLedger(f.ledger,f.rules,f.binding,2,'one');
  const board=f.rules.disclosures.available(f.rules,f.ledger,3);
  assert.equal(board.find(r=>r.actionId==='file').preview.parts[1].text,'周四有彩排吗？');
  f.line('临时改期。');
  await assert.rejects(f.send('confirm',stamp),{code:'DISCLOSURE_STALE'});
  f.ledger=review;f.branch();
  await assert.rejects(f.send('confirm',stamp),{code:'ACTION_SCOPE'});
});
test('once-only staged handoff, prior commits, replay and ancestry',async()=>{
  const f=await start();
  await f.propose('file');
  const old=f.stamp();
  await f.send('cancel',old);
  await assert.rejects(f.send('confirm',old),{code:'ACTION_STALE'});
  await f.run('file');
  assert.equal((await f.propose('unfold')).status,'blocked');
  assert.equal(f.ledger.stateRevision,2);
  const frozen=forkLedger(f.ledger,f.rules,3);
  f.next();await f.run('pass');
  f.next();await f.run('unfold');
  verifyLedger(f.ledger,f.rules,f.binding,5,'one');
  assert.equal((await f.propose('unfold')).status,'blocked');
  const [,seal,pass,open]=f.ledger.events;
  assert.deepEqual([seal,pass,open].map(e=>e.disclosure.contentHash),Array(3).fill(seal.disclosure.contentHash));
  assert.equal(open.disclosure.prior.length,2);
  assert.equal(f.ledger.state.clock,60);
  const changed=structuredClone(f.ledger);
  changed.events[3].disclosure.recipient='peer';
  assert.throws(()=>verifyLedger(recordOperation(changed,'change',hash('change'),{}),f.rules,f.binding,5,'one'),
    {code:'DISCLOSURE_HISTORY'});
  f.ledger=frozen;f.branch();
  assert.equal(f.ledger.state.stages.note,'sealed');
  await f.run('pass');
  assert.notEqual(f.ledger.events.at(-1).sessionId,seal.sessionId);
  verifyLedger(f.ledger,f.rules,f.binding,5,'two');
});
