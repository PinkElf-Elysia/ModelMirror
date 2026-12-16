import assert from 'node:assert/strict';
import test from 'node:test';
import {hash} from '../contracts.mjs';
import {createRules} from './rules.mjs';
import {initialize,transition,verifyLedger,forkLedger} from './ledger.mjs';
import {blueprint,stage,move} from './neutral-fixture.mjs';

function fixture(){
  const p=blueprint().definition;
  p.start=1436;
  p.stages.entry=stage('active','complete','closed');
  p.window={stage:'entry',open:'active',closed:'closed',at:1441,label:'借阅截止'};
  p.actions.push(move('register','active','complete','entry'),
    {actionId:'walk',targetId:'plaza',requires:[],label:'步行',effects:[{kind:'advance',minutes:5}]});
  return p;
}
const walk={actionId:'walk',targetId:'plaza'};
const action={actionId:'register',targetId:'entry'};
const rules=createRules(fixture());
const binding={adapterId:'archive',adapterVersion:'6',stateSchemaVersion:'1',rulesVersion:'1',
  manifestHash:rules.hash,sourceHash:hash('source'),effectiveContextHash:hash('system')};
test('inclusive window across days, no synthetic time on instant steps, and no retroactive closure',()=>{
  const s=rules.initial(),at=rules.rule.evaluate(s,walk).state;
  assert.equal(s.clock,1436);
  assert.equal(at.clock,1441);
  assert.match(rules.rows(at).find(x=>x.key==='cutoff/entry').value,/\+1日 00:01.*剩余 0/);
  const done=rules.rule.evaluate(at,action);
  assert.equal(done.state.clock,1441);
  assert.deepEqual(rules.rule.evaluate(done.state,walk).changes.map(c=>c.key),['clock']);
  const after=rules.rule.evaluate(at,walk);
  assert.equal(after.state.stages.entry,'closed');
  assert.deepEqual(after.changes.at(-1).expiry,{at:1441,start:1441,end:1446});
  assert.throws(()=>rules.rule.evaluate(after.state,action),/ACTION_PRECONDITION/);
  assert.equal(rules.rule.evaluate(after.state,walk).changes.length,1);
  const unbounded=fixture();delete unbounded.window;
  const off=createRules(unbounded);
  assert.equal(off.rule.evaluate(off.rule.evaluate(at,walk).state,action).state.stages.entry,'complete');
});
test('preview and cancellation do not tick, confirmation and replay attach exactly one consequence',async()=>{
  let ledger=initialize(binding,'test',rules);
  const send=async(kind,operationId,turnCount=1)=>{
    const data=kind==='propose'?{operationId,action:walk}:{operationId,
      proposalId:ledger.review.proposalId,proposalHash:ledger.review.proposal.hash};
    ({ledger}=await transition({ledger,kind,data,turnCount,sessionId:'home',rules}));
    verifyLedger(ledger,rules,binding,turnCount);
  };
  await send('propose','first');await send('confirm','first-go');
  const before=structuredClone(ledger.state);
  await send('propose','second',2);
  const estimate=ledger.review.proposal.expected;
  assert.equal(estimate.length,2);
  await send('cancel','never',2);
  assert.deepEqual(ledger.state,before);
  await send('propose','third',2);await send('confirm','third-go',2);
  assert.equal(ledger.events.length,2);
  assert.equal(ledger.stateRevision,2);
  assert.deepEqual(ledger.events[1].changes,estimate);
  assert.deepEqual(forkLedger(ledger,rules,2).state,before);
  assert.deepEqual(forkLedger(ledger,rules,3).state,ledger.state);
  const {digest,...bad}=structuredClone(ledger);
  bad.events[1].changes.pop();
  assert.throws(()=>verifyLedger({...bad,digest:hash(bad)},rules,binding,2),/MANAGED_HISTORY/);
});
test('malformed cutoff, opening a closed window, premature closure and stale open state fail closed',()=>{
  for(const change of [{stage:'missing'},{open:'closed'},{at:100},{at:NaN},{at:1500.1},{eval:true}])
    assert.throws(()=>createRules({...fixture(),window:{...fixture().window,...change}}));
  for(const [from,to] of [['active','closed'],['closed','active']]){
    const p=fixture();p.actions.push(move('forge',from,to,'entry'));
    assert.throws(()=>createRules(p),/MANAGED_RULE_INVALID/);
  }
  assert.throws(()=>rules.validate({...rules.initial(),clock:1442}),/MANAGED_STATE/);
  const early=rules.initial();early.stages.entry='closed';
  assert.throws(()=>rules.validate(early),/MANAGED_STATE/);
});
