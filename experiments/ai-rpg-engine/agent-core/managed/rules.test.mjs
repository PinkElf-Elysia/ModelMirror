import assert from 'node:assert/strict';
import test from 'node:test';
import {hash} from '../contracts.mjs';
import {createRules, clockText} from './rules.mjs';
import {atTurn, forkLedger, initialize, interpret, transition, verifyLedger} from './ledger.mjs';

const pack={id:'fixture',version:'1',start:1400,actors:{player:'当班人',counter:'前台',owner:'所有人'},
  resources:{balance:{label:'余款',unit:'元',initial:5,max:100}},
  items:{k:{label:'钥匙',owner:'owner',holder:'counter',source:'登记簿'}},
  stages:{entry:{label:'进度',initial:'ready',values:{ready:'待取',taken:'已领'}}},
  deadlines:{return:{label:'交班',at:1450}},
  grants:{pass:{actor:'player',item:'k',scope:'take',label:'代取',source:'签名',active:true}},
  actions:[{actionId:'take',targetId:'k',label:'领用',requires:[
    {kind:'stage',id:'entry',is:'ready',reason:'已领取'},{kind:'access',id:'k',scope:'take',reason:'无代取许可'},
    {kind:'holder',id:'k',is:'counter',reason:'不在前台'},{kind:'before',id:'return',reason:'已过期'}
  ],effects:[
    {kind:'holder',id:'k',to:'player'},{kind:'stage',id:'entry',to:'taken'},
    {kind:'delta',id:'balance',amount:-5},{kind:'advance',minutes:51},{kind:'arrive',id:'return'},
    {kind:'grant',id:'pass',active:false}
  ]}]};
const rules=createRules(pack);
const binding={adapterId:pack.id,adapterVersion:'1',stateSchemaVersion:'1',rulesVersion:'1',sourceHash:hash('a'),
  effectiveContextHash:hash('b'),manifestHash:rules.hash};
const id='session-a', action={actionId:'take',targetId:'k'};
const fresh=()=>initialize(binding,'demo',rules);
const send=(ledger,kind,data,turnCount=0)=>transition({ledger,rules,sessionId:id,turnCount,kind,data});
const proposal=async()=> (await send(fresh(),'propose',{operationId:'preview',action})).ledger;
const command=l=>({proposalId:l.review.proposalId,proposalHash:l.review.proposal.hash,operationId:'done'});

test('a composite transition only commits after verification and records actual effects',async()=>{
  const l=await proposal();
  assert.deepEqual(l.state,rules.initial());
  assert.equal(l.stateRevision,0);
  const {ledger:done,result}=await send(l,'confirm',command(l));
  assert.equal(result.receipt.changes.length,6);
  assert.deepEqual(done.state,{resources:{balance:0},holders:{k:'player'},stages:{entry:'taken'},
    clock:1451,arrivals:{return:1451},grants:{pass:false}});
  assert.equal(clockText(1451),'+1日 00:11');
  assert.match(rules.rows(done.state).find(x=>x.section==='schedule'&&x.key!=='clock').value,/迟到 1/);
  verifyLedger(done,rules,binding,1);
  await assert.rejects(send(done,'confirm',command(l)),/ACTION_STALE/);
  await assert.rejects(send(l,'confirm',{...command(l),proposalHash:'bad'}),/ACTION_STALE/);
  await assert.rejects(transition({ledger:l,rules,sessionId:'other',turnCount:0,kind:'confirm',data:command(l)}),/ACTION_SCOPE/);
  assert.equal((await send(done,'propose',{operationId:'again',action})).result.status,'blocked');
  const tampered=structuredClone(done);tampered.state.resources.balance=10;
  assert.throws(()=>verifyLedger(tampered,rules,binding,1),/MANAGED_BINDING/);
  assert.throws(()=>verifyLedger(done,rules,{...binding,adapterVersion:'2'},1),/MANAGED_BINDING/);
});

test('events bind to the next successful story; an earlier branch cannot obtain future state or a live proposal',async()=>{
  const l=await proposal();
  assert.equal(forkLedger(l,rules,1).review,null);
  const {ledger}=await send(l,'confirm',command(l),1);
  assert.deepEqual(atTurn(ledger,rules,1).state,rules.initial());
  assert.equal(atTurn(ledger,rules,2).current.length,1);
  assert.equal(atTurn(ledger,rules,3).current.length,0);
  const old=forkLedger(ledger,rules,1),current=forkLedger(ledger,rules,2);
  assert.deepEqual(old,fresh());
  assert.deepEqual(current.state,ledger.state);
  assert.deepEqual(current.operations,{});
  verifyLedger(current,rules,binding,2);
});

test('cancellation is terminal and has no effects',async()=>{
  const l=await proposal(),{ledger}=await send(l,'cancel',command(l));
  assert.equal(ledger.review,null);assert.equal(ledger.events.length,0);
  assert.deepEqual(ledger.state,rules.initial());
  await assert.rejects(send(ledger,'confirm',{...command(l),operationId:'again'}),/ACTION_STALE/);
});

test('missing initial value, insufficient funds, authorization and time checks, type/overflow and atomic failure',()=>{
  for(const [change,reason] of [
    [s=>s.resources.balance=null,/INITIAL_VALUE/],[s=>s.resources.balance=4,/INSUFFICIENT/],
    [s=>s.grants.pass=false,/PRECONDITION/],[s=>s.clock=1451,/PRECONDITION/],
    [s=>s.resources.balance=1.1,/MANAGED_STATE/],[s=>s.holders.k='owner',/PRECONDITION/]
  ]){
    const state=rules.initial();change(state);const copy=structuredClone(state);
    assert.throws(()=>rules.rule.evaluate(state,action),reason);assert.deepEqual(copy,state);
  }
  const altered=structuredClone(pack);altered.actions[0].effects[2].amount=Number.MAX_SAFE_INTEGER;
  const r=createRules(altered);
  assert.throws(()=>r.rule.evaluate(r.initial(),action),/OVERFLOW/);
  altered.actions[0].effects[0].kind='eval';
  assert.throws(()=>createRules(altered),/RULE_INVALID/);
  for(const bad of [{...action,amount:-3},{...action,path:'any'}, {...action,sessionId:id},{actionId:'__proto__',targetId:'k'}])
    assert.throws(()=>rules.rule.evaluate(rules.initial(),bad),/ARGUMENTS/);
});

const call=(name,args,id)=>({status:'completed',finishReason:'tool_calls',message:{role:'assistant',content:null,
  tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)}}]}});
test('the native interpretation port only reads or proposes; validates tools, limits, and scope',async()=>{
  const r={...fresh(),id},copy=structuredClone(r);
  let count=0;
  const out=await interpret(r,rules,'请代取',async request=>{
    assert.deepEqual(request.tools.map(x=>x.function.name),count?['prepare_action']:['query_local_state','prepare_action']);
    if(count++===0)return call('query_local_state',{section:'assets'},'a');
    assert.equal(request.messages.at(-1).tool_call_id,'a');
    assert.equal(JSON.parse(request.messages.at(-1).content).rows.length,2);
    return call('prepare_action',action,'b');
  });
  assert.equal(out.status,'review');assert.equal(count,2);assert.deepEqual(copy,r);
  for(const bad of [call('confirm',action,'a'),call('query_local_state',{section:'assets',session:'other'},'a'),
    call('prepare_action',{...action,price:0},'a'),call('query_local_state',{section:'assets'},'a'),
    {status:'completed',finishReason:'length',message:{role:'assistant',content:'cut'}}])
    await assert.rejects(interpret(r,rules,'?',async()=>bad));
  assert.deepEqual(copy,r);
});
