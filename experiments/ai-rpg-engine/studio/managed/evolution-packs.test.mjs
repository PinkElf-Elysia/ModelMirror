import test from 'node:test';
import assert from 'node:assert/strict';
import {createRules} from '../../agent-core/managed/rules.mjs';
import {createDisclosures} from '../../agent-core/managed/disclosure.mjs';
import {createKnowledge} from '../../agent-core/managed/knowledge.mjs';
import {createPerspective} from '../../agent-core/managed/perspective.mjs';
import {packs} from './packs.mjs';
import {disclosurePack} from './disclosure-packs.mjs';
import {evolutionPack} from './evolution-packs.mjs';

function run(card,mode) {
  const pack=evolutionPack(disclosurePack(packs.find(p=>p.presets[0].rules.id===card)));
  const {rules:p,perspective:v}=pack.presets.find(x=>x.mode===mode);
  const rules={...createRules(p),disclosures:createDisclosures(p,v,pack.speakers)};
  const ledger={events:[],voices:{lines:[]},state:rules.initial()};
  const facts=createKnowledge(rules,p,v,pack.speakers);
  const view=createPerspective(rules,p,v);
  const perform=(...keys)=>keys.map(k=>{
    const [actionId,targetId]=k.split('/'),action={actionId,targetId};
    const {state,changes,result}=rules.rule.evaluate(ledger.state,action);
    const n=ledger.events.length+1;
    ledger.events.push({stateRevision:n,forTurn:2,sessionId:'check',proposalHash:'p',operationId:'op'+n,
      label:result.label,action,changes,start:ledger.state.clock,end:state.clock});
    ledger.state=state;
    return changes;
  });
  return {perform,rules,ledger,observe:()=>facts(ledger,2),reasons:()=>view(ledger,2).reasons};
}
const sign=['pay/first','collect/first','sign/first'];
const setup=['install/till','install/rack','stock/packs','display/packs','quote/packs'];
for (const mode of ['a','b','c'])test('tower '+mode+' · same costs, same meeting, only the timed window can close',()=>{
  const early=run('workshop',mode);
  early.perform(...sign,'travel/meeting','register/trial');
  assert.equal(early.ledger.state.clock,960);
  assert.equal(early.ledger.state.stages.trial,'registered');
  assert.throws(()=>early.perform('register/trial'),/ACTION_PRECONDITION/);
  for(const wait of [1,2]){
    const late=run('workshop',mode);
    late.perform(...sign,...Array(wait).fill('wait/counter'));
    assert.deepEqual(late.observe().observers.map(o=>o.name),['掌柜']);
    const [changes]=late.perform('travel/meeting');
    const state=late.ledger.state;
    assert.equal(state.arrivals.meeting,960+wait*10);
    assert.equal(state.resources.wallet,30);
    assert.equal(state.holders.second,'keeper');
    assert.equal(state.grants.proxy,false);
    assert.equal(late.observe().observers[0].known.length,2);
    assert.match(late.reasons().find(x=>x.comparison).comparison,/16:00/);
    assert.equal(late.ledger.events.flatMap(e=>e.changes).filter(c=>c.expiry).length,Number(mode!=='a'));
    assert.equal(changes.some(c=>c.expiry),wait===1&&mode!=='a');
    if(mode==='a')late.perform('register/trial');
    else{
      assert.throws(()=>late.perform('register/trial'),/ACTION_PRECONDITION/);
      const r={id:'check',binding:{},state,stateRevision:5};
      assert.ok(!late.rules.actions(state).some(a=>a.actionId==='take'||a.targetId==='desk'));
      assert.throws(()=>late.rules.registry.execute('prepare_action',{actionId:'open',targetId:'desk'},
        r,{allowed:['prepare_action'],counts:{}}),/ACTION_UNSUPPORTED/);
      assert.throws(()=>late.perform('take/slot'),/ACTION_PRECONDITION/);
      late.perform('tell/account','show/slip');
    }
  }
});
for(const mode of ['a','b'])test('paper '+mode+' · older quote cannot authorize customer payment after expiration',()=>{
  for(const wait of [1,2]){
    const store=run('card-store',mode);
    store.perform(...setup,...Array(wait).fill('wait/quote'));
    const expired=mode==='b'&&wait===2;
    assert.equal(store.ledger.state.clock,540+5*wait);
    assert.equal(store.observe().observers[0].known.some(f=>f.text.includes('到期')),expired);
    if(expired){
      assert.throws(()=>store.perform('exchange/packs'),/ACTION_PRECONDITION/);
      assert.throws(()=>store.perform('wait/quote'),/ACTION_PRECONDITION/);
    }else{
      store.perform('exchange/packs');
      assert.throws(()=>store.perform('wait/quote'),/ACTION_PRECONDITION/);
    }
    assert.deepEqual(store.ledger.state.resources,expired?
      {till:3470,shelf:2,back:0,margin:0}:{till:3495,shelf:1,back:0,margin:10});
    assert.equal(store.ledger.state.grants.proxy,undefined);
    assert.equal(store.observe().observers[0].known.some(f=>f.text.includes('收到一包')),!expired);
  }
});

test('a skipped delay cannot silently carry over access that depends on having missed the deadline',()=>{
  for(const mode of ['b','c'])for(const id of ['desk','slot']){
    const late=run('workshop',mode);
    const compare=()=>late.reasons().find(x=>x.comparison)?.comparison;
    late.perform(...sign,'wait/counter','travel/meeting');
    assert.match(compare(),/16:00/);
    late.perform('open/'+id);
    assert.match(compare(),/不可比较/);
    late.perform('take/'+id);
    assert.match(compare(),/不可比较/);
    assert.doesNotMatch(JSON.stringify(late.observe()),/不可比较|若省去/);
  }
});
