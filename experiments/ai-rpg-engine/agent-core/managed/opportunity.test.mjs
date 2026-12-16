import assert from 'node:assert/strict';
import test from 'node:test';
import {hash} from '../contracts.mjs';
import {createRules} from './rules.mjs';
import {beginOpportunity,initialize,transition,verifyLedger,forkLedger} from './ledger.mjs';
import {blueprint,stage,clause,move} from './neutral-fixture.mjs';

function scenario(mode='c'){
  const p=blueprint().definition;
  p.mode=mode;
  p.stages.room=stage('open','expired');
  p.stages.extra=stage('idle','corner','private');
  p.window={stage:'room',at:65,label:'合唱报名',open:'open',closed:'expired'};
  p.offer={scene:'礼堂报名结束',trigger:'enter/log',stage:'extra',
    goals:[{id:'listen',label:'想听听'}, {id:'leave',label:'算了',decline:true}],
    candidates:[{id:'side',activate:'free/extra',use:'watch/extra'}]};
  p.actions.push({...move('enter','empty','ready','log'),effects:[
    {kind:'advance',minutes:12},{kind:'stage',id:'log',to:'ready'}]},
    {...move('free','idle','corner','extra'),label:'开放旁听席',requires:[clause('extra','idle'),clause('room','expired')],reserved:true},
    {...move('watch','corner','private','extra'),label:'入座旁听',effects:[{kind:'stage',id:'extra',to:'private'},
      {kind:'advance',minutes:7}],afterOffer:true});
  return p;
}
const yes={choice:'side',basis:['arrival','window']};
async function create(mode) {
  const rules=createRules(scenario(mode));
  const binding={adapterId:'archive',adapterVersion:'6',stateSchemaVersion:'1',rulesVersion:'1',
    manifestHash:rules.hash,sourceHash:hash('source'),effectiveContextHash:hash('system')};
  const verify=(l,turn=1)=>verifyLedger(l,rules,binding,turn,'room');
  let ledger=initialize(binding,'base',rules),seq=0;
  async function action(kind,action){
    const data={operationId:'op'+ ++seq,...(action?{action}:{proposalId:ledger.review.proposalId,proposalHash:ledger.review.proposal.hash})};
    ({ledger}=await transition({ledger,rules,sessionId:'room',turnCount:1,kind,data}));
    verify(ledger);
  }
  const explore=(goal='listen')=>beginOpportunity({rules,ledger,sessionId:'room',turnCount:1,data:{goal,operationId:'plan'}});
  assert.throws(explore,/OPPORTUNITY_INELIGIBLE/);
  await action('propose',{actionId:'enter',targetId:'log'});await action('confirm');
  return {get ledger(){return ledger;},rules,verify,action,explore,finish(...args){
    const out=explore().finish(...args);ledger=out.ledger;verify(ledger);return out.result.status;
  }};
}
test('new domain · fixed and simulated selectors share a scoped task and cannot execute the follow-up',async()=>{
  for(const mode of ['b','c']){
    const f=await create(mode);
    const {request}=f.explore();
    assert.equal(!!request,mode==='c');
    if(request){
      assert.deepEqual(Object.keys(request),['messages']);
      const input=JSON.parse(request.messages[1].content);
      assert.deepEqual(input.candidates,[{id:'side',title:'开放旁听席',action:'入座旁听',minutes:7}]);
      assert.doesNotMatch(JSON.stringify(input),/operationId|session|stateRevision|private|free|watch|余款|log/);
    }
    await assert.rejects(f.action('propose',{actionId:'free',targetId:'extra'}),/ACTION_UNSUPPORTED/);
    assert.equal(f.finish(yes),'review');
    assert.equal(f.ledger.stateRevision,1);
    assert.throws(f.explore,/OPPORTUNITY_UNAVAILABLE/);
    await f.action('confirm');
    assert.equal(f.ledger.state.clock,72);
    assert.equal(f.ledger.state.stages.extra,'corner');
    await f.action('propose',{actionId:'watch',targetId:'extra'});await f.action('confirm');
    assert.equal(f.ledger.state.clock,79);
    assert.equal(f.ledger.state.stages.room,'expired');
    assert.equal(f.ledger.decision.phase,'accepted');
    const early=forkLedger(f.ledger,f.rules,1),later=forkLedger(f.ledger,f.rules,2);
    assert.equal(early.decision,null);
    assert.equal(later.decision.phase,'accepted');
    f.verify(later,2);
    for(const tamper of [
      d=>d.ticket.revision++,d=>d.ticket.turn++,d=>d.ticket.session='elsewhere',
      d=>d.ticket.inputHash=hash('fake'),d=>d.answer.choice='other',d=>d.phase='cancelled']){
      const {digest,...copy}=structuredClone(later);
      tamper(copy.decision);
      assert.throws(()=>f.verify({...copy,digest:hash(copy)},2));
    }
  }
});
test('abstain, decline, malformed, extra effects, missing evidence, unknown and cancelled attempts cannot reroll',async()=>{
  for(const [answer,expected] of [[{choice:null,basis:[]},'none'],[{...yes,choice:'bad'},'invalid'],
    [{...yes,amount:1},'invalid'],[{...yes,basis:['arrival']},'invalid'],[null,'invalid'],[undefined,'unconfirmed'],[yes,'review']]){
    const f=await create('c');
    assert.equal(f.explore('leave').request,null);
    assert.equal(f.explore('leave').finish(yes).result.status,'none');
    const prior=structuredClone(f.ledger.state);
    assert.equal(f.finish(answer,answer===undefined),expected);
    if(expected==='review')await f.action('cancel');
    assert.throws(f.explore,/OPPORTUNITY_UNAVAILABLE/);
    assert.deepEqual(prior,f.ledger.state);
    assert.equal(f.ledger.events.length,1);
    const branch=forkLedger(f.ledger,f.rules,2);
    f.verify(branch,2);
    assert.equal(branch.decision.phase,f.ledger.decision.phase);
    assert.deepEqual(branch.operations,{});
  }
});
test('an offer cannot grant credentials, move time or mix up open and use',()=>{
  for(const tamper of [
    p=>p.actions.at(-2).effects.push({kind:'advance',minutes:3}),
    p=>p.actions.at(-1).effects[0].to='idle',
    p=>p.actions.at(-2).reserved=false,p=>p.offer.candidates[0].use='pass/note',
    p=>p.offer.goals[0].prefer='missing',p=>p.offer=null]){
    const def=scenario();tamper(def);
    assert.throws(()=>createRules(def),/OPPORTUNITY_CONFIG/);
  }
});

test('the public evidence fixes the required set and tickets keep their original prompt version',async()=>{
  const f=await create('c'),ledger=f.ledger;
  const args={ledger,sessionId:'room',turnCount:1,data:{goal:'listen',operationId:'check'}};
  const t=beginOpportunity({...args,rules:f.rules});
  const [system,scene]=t.request.messages;
  const refs=JSON.parse(scene.content).evidence.map(e=>e.ref);
  assert.match(system.content,/全部 ref/);
  const valid=t.finish({choice:'side',basis:[...refs].reverse()});
  assert.equal(valid.result.status,'review');
  assert.equal(valid.ledger.decision.ticket.version,'managed-opportunity/2');
  assert.deepEqual(valid.ledger.decision.answer.basis,[...refs].reverse());
  f.verify(valid.ledger);
  assert.equal(t.finish({choice:null,basis:[]}).result.status,'none');
  for(const bad of [{choice:'side'}, {basis:refs}, {choice:'side',basis:refs.slice(1)},
    {choice:'side',basis:[refs[0],refs[0]]}, {choice:'side',basis:[...refs,'extra']},
    {choice:'side',basis:[refs[0],'extra']}, {choice:'other',basis:refs},
    {choice:'side',basis:refs,action:'use'}, {choice:null,basis:refs}, {choice:null}]){
    const r=t.finish(bad);
    assert.equal(r.result.status,'invalid');
    assert.equal(r.ledger.decision.answer,null);
    assert.equal(r.ledger.review,null);
    assert.deepEqual(r.ledger.state,ledger.state);
    assert.deepEqual(r.ledger.events,ledger.events);
    f.verify(r.ledger);
  }
  const old=createRules(scenario('c'),{legacyDirectorHash:ledger.binding.effectiveContextHash});
  const previous=beginOpportunity({...args,rules:old});
  assert.deepEqual(previous.request.messages[1],scene);
  assert.notEqual(previous.request.messages[0].content,system.content);
  const former=previous.finish(yes).ledger;
  assert.equal(former.decision.ticket.version,'managed-opportunity/1');
  verifyLedger(former,old,ledger.binding,1,'room');
  assert.throws(()=>f.verify(former),/OPPORTUNITY_STALE/);
});
