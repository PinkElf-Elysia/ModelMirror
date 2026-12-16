import {test} from 'node:test';
import assert from 'node:assert/strict';
import {clone,hash} from '../../agent-core/contracts.mjs';
import {createEngineRules} from '../../agent-core/managed/engine-rules.mjs';
import {enginePerspective} from '../../agent-core/managed/engine-perspective.mjs';
import {atTurn,initialize,transition,verifyLedger,forkLedger,interpret} from '../../agent-core/managed/ledger.mjs';
import {speechOptions} from '../../agent-core/managed/speech.mjs';
import definition from './engine.json' with {type:'json'};

const rules=createEngineRules(definition),project=enginePerspective(rules);
const binding={adapterId:definition.id,adapterVersion:'10',stateSchemaVersion:'2',rulesVersion:'2',
  sourceHash:hash('fixture'),effectiveContextHash:hash('instruction'),manifestHash:rules.hash};
let count=0;
const start=()=>initialize(binding,'exercise',rules);
const steps=(...ids)=>ids.map(id=>{const {actionId,targetId}=definition.actions.find(a=>a.actionId===id);return {actionId,targetId};});
async function change(ledger,kind,data={},turnCount=ledger.events.length+1,sessionId='primary'){
  const op='op-'+(++count);
  const out=await transition({ledger,rules,sessionId,turnCount,kind,data:{operationId:op,...data}});
  verifyLedger(out.ledger,rules,binding,turnCount,sessionId);
  return out.ledger;
}
const propose=(ledger,...names)=>change(ledger,'propose',{action:{steps:steps(...names)}});
const ticket=s=>({proposalId:s.review.proposalId,proposalHash:s.review.proposal.hash});
const settle=async(s,...names)=>{
  const next=await propose(s,...names);
  return change(next,'confirm',ticket(next));
};
const checkpoint=async()=>settle(await settle(await settle(start(),'invite','borrow'),'buy','practice'),'rest');
const summary=s=>{const r=s.state.resources;return [s.state.clock,r.wallet,r.held,r.cloth,r.wear,r.xp,r.rank,r.credit,s.state.holders.cart];};

test('预演与写入整组唯一，后步失败时保持原状，四步为上限',async()=>{
  const a=start();
  const blocked=await propose(a,'invite','borrow','practice');
  assert.deepEqual(blocked.state,a.state);assert.equal(blocked.review,null);
  assert.equal(blocked.stateRevision,0);assert.match(Object.values(blocked.operations)[0].result.reason,/第 3 步/);
  const p=await propose(a,'invite','borrow','buy','practice');
  assert.deepEqual(p.state,a.state);
  assert.equal(p.review.engine.preview.minutes,180);
  assert.equal(p.review.engine.preview.total.find(t=>t.label==='可用余额').to,'60 珂尔');
  const done=await change(p,'confirm',ticket(p));
  assert.deepEqual(summary(done),[750,60,40,1,1,45,2,1,'player']);
  assert.equal(done.events.length,1);assert.equal(done.stateRevision,1);
  assert.deepEqual(done.events[0].steps.map(x=>x.end),[600,600,630,750]);
  await assert.rejects(change(done,'confirm',ticket(p)),/STALE/);
  await assert.rejects(propose(a,'invite','borrow','buy','practice','rest'),/ARGUMENTS/);
  await assert.rejects(propose(a),/ARGUMENTS/);
  const dirty=clone(done);dirty.events[0].steps[0].end++;
  const {digest,...body}=dirty;dirty.digest=hash(body);
  assert.throws(()=>verifyLedger(dirty,rules,binding,2,'primary'),/MANAGED_HISTORY/);
});

test('子步骤见闻只含当时亲见，出借人不获知后续练习和私款',async()=>{
  const s=await settle(start(),'invite','borrow','buy','practice');
  const {observers}=project(s,2);
  const who=k=>observers.find(o=>o.name===definition.actors[k]).known;
  assert.deepEqual(who('merchant').map(x=>x.source),['亲见 · 1.1','亲见 · 1.2']);
  assert.equal(who('mentor')[0].time,'12:30');
  assert.doesNotMatch(JSON.stringify(who('merchant')),/余额|练习|熟练度|12:30|珂尔/);
  assert.equal(project(s,1).observers.length,0);
  const styles=Object.entries(definition.profiles).map(([id,p])=>({id,name:definition.actors[id],voice:p.style}));
  assert.equal(speechOptions(styles,[],observers).length,3);
  const other=clone(definition);
  other.actions.find(a=>a.actionId==='buy').seen={witness:'见过购物。'};
  const t=createEngineRules(other);
  const origin=t.initial(),action={steps:steps('buy','invite','borrow')};
  const out=t.rule.evaluate(origin,action);
  const p=enginePerspective(t)({events:[{forTurn:2,stateRevision:1,steps:out.result.steps,changes:out.changes}]},2);
  assert.doesNotMatch(JSON.stringify(p),/购物/);
});

test('同一检查点两条路径，选定前不可确认，旧票失效，重载不丢绑定',async()=>{
  const base=await checkpoint();
  assert.deepEqual(summary(base),[1950,60,40,1,1,45,2,1,'player']);
  const p=await propose(base,'practice','return');
  const opt=p.review.engine.options;
  assert.deepEqual(opt.map(a=>a.preview.steps.at(-1).end),[1980,2100]);
  assert.equal(p.review.engine.preview.risks[0].step,1);
  await assert.rejects(change(p,'confirm',ticket(p)),/CHOICE_REQUIRED/);
  await assert.rejects(change(p,'choose',{...ticket(p),choice:'ignore'}),/STALE/);
  const cancelled=await change(p,'cancel',ticket(p));
  assert.deepEqual(cancelled.state,base.state);assert.equal(cancelled.events.length,3);
  await assert.rejects(change(cancelled,'choose',{...ticket(p),choice:opt[0].key}),/STALE/);
  for(const o of opt){
    const chosen=await change(JSON.parse(JSON.stringify(p)),'choose',{...ticket(p),choice:o.key});
    assert.equal(chosen.review.engine.options.length,0);assert.deepEqual(chosen.state,base.state);
    await assert.rejects(change(chosen,'confirm',ticket(p)),/STALE/);
    const done=await change(chosen,'confirm',ticket(chosen)),late=o.key==='accept-late';
    assert.deepEqual(summary(done),late?[2100,100,0,0,0,50,2,0,'merchant']:[1980,100,0,1,1,45,2,2,'merchant']);
    assert.equal(done.state.resources.reverse,1);
    assert.equal(done.state.resources.friend,null);
    assert.deepEqual(atTurn(done,rules,4).state,base.state);
    const fork=forkLedger(done,rules,4);verifyLedger(fork,rules,binding,4,'new');
    assert.deepEqual(fork.state,base.state);assert.equal(fork.review,null);
    assert.deepEqual(project(fork,5),project(base,5));
    assert.match(project(done,5).observers.find(o=>o.name==='布商').known.at(-1).text,late?/逾期/:/按期/);
    const again=await propose(done,'borrow');
    if(late)assert.equal(again.review,null);
    else assert.equal(again.review.proposal.expected.find(c=>c.key==='held').after,20);
  }
  assert.equal((await propose(base,'practice')).review.engine.options.length,2);
});

test('原生协议只接受有序的已登记步骤，保留签名与查询编号，拒绝递归、越权、截断',async()=>{
  const r={id:'session',binding,state:rules.initial(),stateRevision:0};
  const call=(name,args,id='first')=>({status:'completed',finishReason:'tool_calls',message:{role:'assistant',content:null,
    tool_calls:[{id,type:'function',function:{name,arguments:JSON.stringify(args)},extra_content:{google:{thought_signature:'fixture'}}}]}});
  const q=call('query_local_state',{section:'schedule'});
  const p=call('prepare_action',{steps:steps('invite','borrow')},'second');
  const ask=async fn=>interpret(clone(r),rules,'请见证人到场，再向布商借手车。',fn);
  const got=await ask(req=>{
    if(req.messages.length===2)return q;
    assert.deepEqual(req.messages[2],q.message);
    assert.equal(req.messages.at(-1).tool_call_id,'first');assert.equal(req.tools.length,1);
    return p;
  });
  assert.equal(got.status,'review');assert.equal(got.trace.length,2);assert.equal(r.stateRevision,0);
  await assert.rejects(ask(()=>q),/NOT_ALLOWED/);
  await assert.rejects(ask(()=>call('confirm',{})),/NOT_ALLOWED/);
  await assert.rejects(ask(()=>call('prepare_action',{steps:steps('invite'),choice:'yes'})),/CORE_FIELDS/);
  const cut=clone(p);cut.message.tool_calls[0].function.arguments='{';
  await assert.rejects(ask(()=>cut),/NATIVE_ARGUMENTS/);
  await assert.rejects(ask(()=>({status:'unknown'})),/NATIVE_RESULT_UNKNOWN/);
});
