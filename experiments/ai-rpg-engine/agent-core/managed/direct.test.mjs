import assert from 'node:assert/strict';
import test from 'node:test';
import {hash} from '../contracts.mjs';
import {beginParticipant,initialize,recordOperation,transition,verifyLedger,forkLedger,availableActions,queryScope} from './ledger.mjs';
import {createParticipant} from './participant.mjs';
import {createDisclosures} from './disclosure.mjs';
import {createKnowledge} from './knowledge.mjs';
import {compileDirectPack} from './direct-pack.mjs';
import {neutral} from './direct-fixture.mjs';
import {createRules} from './rules.mjs';

const room=(answer='accept')=>{
  const template=structuredClone(neutral);
  template.cases[0].answer=answer;
  const {presets:[{rules:def,perspective,speakers}]}=compileDirectPack(template);
  const rules={...createRules(def),disclosures:createDisclosures(def,perspective,speakers)};
  const knowledge=createKnowledge(rules,def,perspective,speakers);
  rules.participant=createParticipant(def,rules.rule,knowledge);
  const binding={adapterId:def.id,adapterVersion:'8',stateSchemaVersion:'1',rulesVersion:def.version,
    sourceHash:hash(template),manifestHash:rules.hash,effectiveContextHash:hash('room')};
  let n=0,turnCount=1;
  let ledger=recordOperation({...initialize(binding,'demo',rules),voices:{draft:null,lines:[]}},'open',hash('s'),{});
  const verify=(m=ledger)=>verifyLedger(m,rules,binding,turnCount,'reader-session');
  const args=()=>({ledger,rules,sessionId:'reader-session',turnCount,data:{operationId:'o'+(++n)}});
  const apply=out=>{ledger=out.ledger;verify();return out.result;};
  const propose=async action=>{const a=args();return apply(await transition({...a,kind:'propose',data:{...a.data,action}}));};
  const respond=async(kind='confirm')=>{
    const a=args(),p=ledger.review;
    return apply(await transition({...a,kind,data:{...a.data,proposalId:p.proposalId,proposalHash:p.proposal.hash}}));
  };
  const go=async action=>{assert.equal((await propose(action)).status,'review');return respond();};
  const ask=()=>{
    const task=beginParticipant(args());
    assert.equal(task.request,null);
    return apply(task.finish());
  };
  return {def,perspective,speakers,rules,knowledge,verify,go,ask,propose,respond,get ledger(){return ledger;},
    view:()=>rules.participant.view(ledger),next:()=>++turnCount};
};
const start={actionId:'begin',targetId:'scene'},tell={actionId:'invite',targetId:'reader'};
const perform={actionId:'read',targetId:'reader'},other={actionId:'quiet',targetId:'scene'},end={actionId:'exit',targetId:'scene'};
const cantAsk=x=>assert.throws(x.ask,/PARTICIPANT_UNAVAILABLE/);
test('B no stage, words or unchecked tool can stand in for observed notice and explicit consent',async()=>{
  const r=room();cantAsk(r);
  assert.equal((await r.propose(tell)).status,'blocked');
  await r.go(start);
  assert.equal((await r.propose(perform)).status,'blocked');
  await r.go(tell);r.next();
  const before=structuredClone(r.ledger);
  assert.equal(r.view().canAsk,true);
  assert.equal((await r.propose(perform)).status,'blocked');
  assert.throws(()=>r.rules.registry.execute('prepare_action',perform,queryScope(r.rules,r.ledger,3,'reader-session'),
    {allowed:['prepare_action']}),/ACTION_PRECONDITION/);
  assert.equal(r.ask().phase,'accept');
  cantAsk(r);
  assert.deepEqual(r.ledger.events,before.events);
  assert.deepEqual(r.view().history[0].source,[2]);
  assert.deepEqual(forkLedger(r.ledger,r.rules,2).intents,[]);
  assert.equal(forkLedger(r.ledger,r.rules,3).intents.length,1);
  assert.equal((await r.propose(perform)).status,'review');
  assert.equal(r.ledger.review.proposal.participant,r.ledger.intents[0].key);
  await r.respond('cancel');cantAsk(r);
  await assert.rejects(r.propose({...perform,targetId:'another'}),/ACTION_UNSUPPORTED/);
  const executed=await r.go(perform);
  assert.equal(executed.receipt.participant,r.ledger.intents[0].key);
  assert.equal(r.view().state,'completed');
  assert.equal((await r.propose(perform)).status,'blocked');
  const visible=r.knowledge(r.ledger,3).observers[0].known;
  assert.deepEqual(visible.map(k=>k.text).sort(),[neutral.steps.inform.observed,neutral.steps.perform.observed].sort());
  for(const change of [
    m=>m.intents[0].ticket.actor='other',m=>m.intents[0].ticket.revision=1,m=>m.intents[0].ticket.turn=4,
    m=>m.intents[0].answer.choice='decline',m=>m.intents.push(m.intents[0]),
    m=>m.intents=[],m=>m.events.at(-1).participant='invented'
  ]){
    const forged=structuredClone(r.ledger);change(forged);
    assert.throws(()=>r.verify(recordOperation(forged,'tamper',hash('edit'),{})),/PARTICIPANT/);
  }
});
test('B refusal, no answer and closed context cannot be overridden. Alternative stays playable',async()=>{
  for(const answer of ['decline','unknown','accept']){
    const r=room(answer);
    await r.go(start);await r.go(tell);
    const decision=r.ask();cantAsk(r);
    assert.equal(decision.status,answer==='unknown'?'unconfirmed':'decided');
    assert.equal(decision.phase,answer);
    if(answer!=='accept'){
      assert.ok(availableActions(r.rules,r.ledger,2).find(x=>x.actionId==='read').reason);
      assert.equal((await r.propose(perform)).status,'blocked');
      await r.go(other);
      assert.equal((await r.propose(tell)).status,'blocked');
    }
    await r.go(end);cantAsk(r);
    assert.equal(r.view().state,'ended');
    assert.equal((await r.propose(perform)).status,'blocked');
    assert.equal((await r.propose(start)).status,'blocked');
    assert.equal(r.ledger.events.filter(e=>e.participant).length,0);
    assert.deepEqual(r.knowledge(r.ledger,2).observers,[]);
  }
});
test('B direct scope requires a single registered actor, correct observation and protected graph',async()=>{
  const r=room();
  const {def,perspective,speakers}=r;
  for(const mutate of [p=>p.observers[0].facts.pop(),p=>p.kind='other',p=>p.routes.push({}),p=>p.observers[0].id='other']){
    const p=structuredClone(perspective);mutate(p);
    assert.throws(()=>createDisclosures(def,p,speakers),/DISCLOSURE_CONFIG/);
  }
  assert.throws(()=>createDisclosures({...def,participant:undefined},perspective,speakers),/DISCLOSURE_CONFIG/);
  for(const mutate of [d=>d.actions.push({...d.actions[2],actionId:'copy'}),d=>d.actions[3].effects=d.actions[2].effects,
    d=>d.participant.mode='task',d=>d.participant.allow='quiet/scene',d=>d.participant.actor='player']){
    const d=structuredClone(def);mutate(d);
    assert.throws(()=>createParticipant(d,r.rules.rule,r.knowledge),/PARTICIPANT_CONFIG/);
  }
  const noSource=createParticipant(def,r.rules.rule,()=>({options:[]}));
  await r.go(start);await r.go(tell);
  assert.throws(()=>noSource.freeze(r.ledger,'s',2,'o'),/PARTICIPANT_NO_SOURCE/);
});
