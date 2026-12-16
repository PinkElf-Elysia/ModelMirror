import assert from 'node:assert/strict';
import test from 'node:test';
import {hash} from '../contracts.mjs';
import {prepare} from '../actions/rules.mjs';
import {createDisclosures} from './disclosure.mjs';
import {createKnowledge} from './knowledge.mjs';
import {beginParticipant,availableActions,initialize,forkLedger,recordOperation,transition,verifyLedger} from './ledger.mjs';
import {blueprint,clause,stage,move} from './neutral-fixture.mjs';
import {createParticipant} from './participant.mjs';
import {createRules} from './rules.mjs';

async function create(mode='task',first='inspect',alter=()=>{}){
  const {definition:p,styles,profile}=blueprint();
  p.window={stage:'log',open:'ready',closed:'past',label:'登记截止',at:67};
  p.stages.log=stage('empty','ready','past','joined');
  p.stages.sample=stage('pending','heard');
  p.resources.hours={initial:18,max:50,label:'排练时长',unit:'小时'};
  const listen=move('listen','pending','heard','sample');
  listen.requires.push(clause('log','ready'));
  listen.effects.push({kind:'advance',minutes:7});
  const join=move('join','ready','joined','log');
  join.effects.push({kind:'delta',id:'hours',amount:-4});
  p.actions.push(listen,join,{actionId:'pause',targetId:'log',label:'稍候',requires:[],effects:[{kind:'advance',minutes:3}]});
  profile.observers[0].facts.push({after:'listen/sample',text:'听过示范。',timed:true});
  p.participant={actor:'peer',mode,offer:'post/log',inspect:'listen/sample',exchange:'join/log',first,second:'accept',
    subject:'合唱',goal:'听过示范再决定',ask:'询问使者',labels:{accept:'愿意参加',inspect:'先听一段',decline:'婉拒'}};
  alter(p,profile);
  const rules={...createRules(p),disclosures:createDisclosures(p,profile,styles)};
  rules.participant=createParticipant(p,rules.rule,createKnowledge(rules,p,profile,styles));
  const binding={adapterId:p.id,adapterVersion:'7',stateSchemaVersion:'1',rulesVersion:'1',
    manifestHash:rules.hash,sourceHash:hash('archive'),effectiveContextHash:rules.disclosures.hash};
  let ledger=recordOperation({...initialize(binding,'base',rules),voices:{lines:[],draft:null}},'start',hash(0),{});
  let count=0,turnCount=1;
  const input=()=>({rules,sessionId:'one',turnCount,ledger,data:{operationId:'n-'+(++count)}});
  async function send(kind,extras){
    const a=input(),out=await transition({...a,kind,data:{...a.data,...extras}});
    ledger=out.ledger;
    return out.result;
  }
  const ask=(answer,unknown=false)=>{
    const t=beginParticipant(input());
    ledger=t.finish(answer,unknown).ledger;
    return t.request;
  };
  const propose=(actionId,targetId='log')=>send('propose',{action:{actionId,targetId}});
  const stamp=()=>({proposalId:ledger.review.proposalId,proposalHash:ledger.review.proposal.hash});
  const run=async(...args)=>{assert.equal((await propose(...args)).status,'review');return send('confirm',stamp());};
  await run('post');turnCount++;
  return {input,ask,run,send,propose,stamp,rules,get l(){return ledger;},next(){turnCount++;},
    verify:(l=ledger)=>verifyLedger(l,rules,binding,turnCount)};
}

test('neutral rehearsal requires both parties, without speech or a new observation in this turn',async()=>{
  const f=await create(),before=f.l;
  assert.equal((await f.propose('join')).status,'blocked');
  assert.equal((await f.propose('listen','sample')).status,'blocked');
  const q=f.ask({choice:'inspect',basis:['k1']});
  assert.equal(q.tools,undefined);
  assert.doesNotMatch(JSON.stringify(q),/排练时长|hours|收件人|reader|eventKey/);
  assert.deepEqual(f.l.events,before.events);
  assert.throws(()=>f.ask(),/PARTICIPANT_UNAVAILABLE/);
  const ok=()=>availableActions(f.rules,f.l,3).filter(x=>!x.reason).map(x=>x.actionId);
  assert.ok(ok().includes('listen')&&!ok().includes('join'));
  await f.run('listen','sample');f.next();
  const q2=f.ask({choice:'accept',basis:['k2','k1']});
  assert.equal(JSON.parse(q2.messages[1].content).choices.length,2);
  assert.match(JSON.stringify(q2),/听过示范/);
  assert.ok(ok().includes('join')&&!ok().includes('listen'));
  assert.equal(f.l.state.resources.hours,18);
  await f.run('join');f.verify();
  assert.equal(f.l.state.resources.hours,14);
  assert.equal(f.l.events.at(-1).participant,f.l.intents[1].key);
  for(const [turn,n] of [[2,0],[3,1],[4,2]]){
    const b=forkLedger(f.l,f.rules,turn);
    f.verify(b);assert.equal(b.intents.length,n);
  }
  for(const tamper of [l=>l.intents.reverse(),l=>l.intents[0].ticket.turn++,l=>l.intents[1].answer.basis.pop(),
    l=>delete l.events[2].participant,l=>l.intents[0].ticket.sources[0].number++]){
    const l=structuredClone(f.l);tamper(l);
    assert.throws(()=>f.verify(recordOperation(l,'tampered',hash(1),{})));
  }
});
test('rejection, wrong references, unknown results and stale consent never open a command',async()=>{
  for(const answer of [null,{choice:'accept'},{choice:'accept',basis:['k2']},{choice:'accept',basis:['k1','k1']},
    {choice:'accept',basis:['k1'],actor:'reader'},{choice:'decline',basis:['k1']},'unknown']){
    const f=await create();
    f.ask(answer,answer==='unknown');
    assert.equal(f.l.intents[0].phase,answer==='unknown'?'unknown':answer?.choice==='decline'?'decided':'invalid');
    assert.throws(()=>f.ask(),/PARTICIPANT_UNAVAILABLE/);
    assert.equal((await f.propose('join')).status,'blocked');f.verify();
  }
  const f=await create('fixed','accept');
  assert.equal(f.ask(),null);
  await f.run('pause');await f.propose('join');const old=f.stamp();await f.send('cancel',old);
  await f.run('pause');await f.run('pause');
  await assert.rejects(f.send('confirm',old),/ACTION_STALE/);
  assert.equal((await f.propose('join')).status,'blocked');f.verify();
});
test('confirmation rechecks participation even with a locally well-formed rule estimate',async()=>{
  const f=await create(),a=f.input(),l=a.ledger;
  const proposal=prepare({id:a.sessionId,binding:l.binding,state:l.state,stateRevision:l.stateRevision},a.rules.rule,
    {actionId:'join',targetId:'log'});
  await assert.rejects(transition({...a,kind:'confirm',ledger:{...l,review:{proposal,proposalId:'forged'}},
    data:{...a.data,proposalId:'forged',proposalHash:proposal.hash}}),/PARTICIPANT_REQUIRED/);
  const absent=await create('task','inspect',(_,profile)=>profile.observers[0].facts.shift());
  assert.throws(()=>absent.ask(),/PARTICIPANT_NO_SOURCE/);
  await assert.rejects(create('fixed','accept',p=>p.participant.inspect=p.participant.exchange),/PARTICIPANT_CONFIG/);
});
