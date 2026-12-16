import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {directorInstruction} from '../../agent-core/managed/opportunity.mjs';
import {openFixture,command,row,scene} from './fixture.mjs';
import {steps,clockSteps,storeSteps,plugins,fork,adopt,result} from './boundary-fixture.mjs';
import {simulatedControl} from './simulation.mjs';

async function start(t,{shop=false,index=0,complete,branch=false,evolution=true}={}){
  const directory=await mkdtemp(join(tmpdir(),'r6-trial-'));
  const calls=[];
  const open=()=>openFixture(directory,shop?56:51,false,undefined,
    simulatedControl({evolution,disclosure:true,complete,observe:c=>calls.push(c)}));
  let f=await open();
  t.after(async()=>{await f.close();await rm(directory,{recursive:true,force:true});});
  const before=await f.provision(await f.create(),index);
  const launch=branch?await plugins(f,before,['branch-save']):before;
  const s=await f.send(launch,launch.managed.opening);
  assert.equal(s.operation.status,'complete');
  return {f,s,calls,reopen:async()=>{await f.close();f=await open();return f;}};
}
const selectors=calls=>calls.filter(c=>c.body.messages[0].content===directorInstruction);
test('real ordinary card dispatcher, offline C · durable choice, explicit follow-up, post-choice fork',async t=>{
  const ctx=await start(t,{index:1,branch:true});
  let {f,s,calls}=ctx;
  assert.equal(s.managed.evolution.mode,'c');
  s=await steps(f,s,clockSteps(true));
  assert.equal(row(s,'clock'),'16:10');
  assert.equal(s.managed.evolution.opportunity.phase,'available');
  assert.equal(calls.length,1);
  const op={goal:'slot',operationId:randomUUID()};
  const proposed=await f.act(s,'explore',op);
  assert.equal(proposed.status,'review',JSON.stringify(proposed));
  assert.equal((await f.act(s,'explore',op)).replayed,true);
  assert.equal(selectors(calls).length,1);
  const [task]=selectors(calls);
  assert.equal(task.body.messages.length,2);
  assert.ok(!task.body.tools);
  assert.doesNotMatch(JSON.stringify(task.body.messages),/珂尔|乙件|寄修铺|甲件|签收|掌柜|宫殿/);
  f=await ctx.reopen();
  const draft=await f.get(s.id);
  assert.equal(draft.managed.review.label,'开放下场补登');
  assert.equal(draft.managed.stateRevision,s.managed.stateRevision);
  const replay={operationId:randomUUID()};
  await f.respond(draft,'confirm',replay);
  assert.ok((await f.respond(draft,'confirm',replay)).replayed);
  s=await f.get(s.id);
  assert.equal(row(s,'clock'),'16:10');
  assert.equal(row(s,'stage/option'),'下场可以补登');
  s=await f.run(s,command('take','slot'));
  assert.equal(row(s,'clock'),'16:20');
  assert.equal(row(s,'stage/option'),'下场已登记');
  assert.equal(row(s,'resource/wallet'),'30 珂尔');
  s=await f.send(await adopt(f,s),'问问身边的人。');
  assert.equal(s.operation.status,'complete');
  assert.equal(scene(calls.at(-1).body.messages).values.find(x=>x[0]==='后续安排')[1],'下场已登记');
  const copy=await fork(f,s,2);
  assert.equal(copy.managed.evolution.opportunity.phase,'accepted');
  await assert.rejects(f.act(copy,'explore',{goal:'any'}),/OPPORTUNITY_UNAVAILABLE/);
  assert.equal((await fork(f,s,1)).managed.evolution.opportunity,null);
  assert.equal(selectors(calls).length,1);
});

test('paper · five minutes inclusive and a second wait disables native and local payment',async t=>{
  const {s,f,calls}=await start(t,{shop:true});
  let q=await steps(f,s,storeSteps);
  q=await f.run(q,'等候五分钟');
  assert.equal(row(q,'clock'),'09:05');
  assert.ok(q.managed.actions.find(a=>a.actionId==='exchange').changes);
  q=await f.run(q,command('wait','quote'));
  assert.equal(row(q,'clock'),'09:10');
  assert.equal((await f.propose(q,'确认当面成交')).status,'blocked');
  q=await f.get(q.id);
  assert.equal((await f.propose(q,command('exchange','packs'))).status,'blocked');
  q=await f.get(q.id);
  assert.equal(row(q,'resource/till'),'3470 元');
  assert.equal(q.managed.evolution.opportunity,null);
  assert.equal(selectors(calls).length,0);
});

test('default v5 cannot invoke the selector',async t=>{
  const {s,f}=await start(t,{evolution:false});
  assert.equal(s.managed.evolution,undefined);
  await assert.rejects(f.act(s,'explore',{goal:'desk'}),/MANAGED_DISABLED/);
});

test('only once at a signed, expired arrival. Declining or cancelling is final even on a later branch',async t=>{
  const ctx=await start(t,{branch:true});
  let {f,s,calls}=ctx;
  for(const path of [clockSteps(false),[['wait','counter'],['wait','counter'],['travel','meeting']],
    [['pay','first'],['collect','first'],['wait','counter'],['travel','meeting']]]){
    const other=await steps(f,await fork(f,s,1),path);
    assert.equal(other.managed.evolution.opportunity,null);
    await assert.rejects(f.act(other,'explore',{goal:'desk'}),/OPPORTUNITY_INELIGIBLE/);
  }
  s=await steps(f,s,clockSteps(true));
  await assert.rejects(f.act(s,'explore',{goal:'hack'}),/OPPORTUNITY_INELIGIBLE/);
  await assert.rejects(f.act(s,'explore',{goal:'desk',amount:10}),/MANAGED_INPUT_INVALID/);
  await assert.rejects(f.propose(s,command('open','slot')),/ACTION_UNSUPPORTED/);
  await assert.rejects(f.propose(s,command('open','desk')),/ACTION_UNSUPPORTED/);
  assert.equal((await f.propose(s,command('take','slot'))).status,'blocked');
  s=await f.get(s.id);
  assert.equal((await f.act(s,'explore',{goal:'desk'})).status,'review');
  const draft=await f.get(s.id);
  assert.equal(draft.managed.review.label,'临时开放自查桌');
  const {proposalId,proposalHash}=draft.managed.review;
  await assert.rejects(f.respond(draft,'confirm',{proposalHash:'other'}),/ACTION_STALE/);
  await f.respond(draft,'cancel');
  const cancelled=await f.get(s.id);
  assert.equal(cancelled.managed.evolution.opportunity.phase,'cancelled');
  assert.deepEqual(cancelled.managed.events,s.managed.events);
  assert.deepEqual(cancelled.managed.perspective,s.managed.perspective);
  await assert.rejects(f.act(cancelled,'confirm',{proposalId,proposalHash}),/ACTION_STALE/);
  const story=await f.send(cancelled,'知道了，先聊几句。');
  assert.equal(story.operation.status,'complete');
  assert.doesNotMatch(JSON.stringify(calls.at(-1).body.messages),/临时开放自查桌|今天就想自己看一眼/);
  const later=await fork(f,story,2);
  await assert.rejects(f.act(later,'explore',{goal:'slot'}),/OPPORTUNITY_UNAVAILABLE/);
  assert.equal(selectors(calls).length,0);
});

test('new control does not run on chat, early refusal, or a competing pending proposal',async t=>{
  const {f,s,calls}=await start(t,{index:1});
  let a=await steps(f,s,clockSteps(true));
  a=await f.send(a,'我想准备自查，先别替我选。');
  assert.equal(a.managed.evolution.opportunity.phase,'available');
  await f.propose(a,command('tell','account'));
  const review=await f.get(s.id);
  await assert.rejects(f.act(review,'explore',{goal:'slot'}),/OPPORTUNITY_STALE/);
  await f.respond(review,'cancel');
  assert.equal((await f.act(await f.get(s.id),'explore',{goal:'skip'})).status,'none');
  assert.equal(selectors(calls).length,0);
  const closed=await f.get(s.id);
  assert.equal(closed.managed.evolution.opportunity.phase,'none');
  assert.equal(closed.managed.stateRevision,a.managed.stateRevision);
});

test('simultaneous choice and confirmation, caller can recover by id, no extra reservation',async t=>{
  const {f,s,calls}=await start(t,{index:1});
  const arrived=await steps(f,s,clockSteps(true));
  const ask={goal:'desk',operationId:randomUUID()};
  const confirm={operationId:randomUUID()};
  const two=async fn=>{
    const result=await Promise.allSettled([fn(),fn()]);
    assert.equal(result.filter(x=>x.status==='fulfilled'&&!x.value.replayed).length,1);
    for(const r of result)if(r.status==='rejected')assert.match(r.reason.message,/SESSION_BUSY/);
  };
  await two(()=>f.act(arrived,'explore',ask));
  const before=await f.get(s.id);
  assert.equal(before.managed.review.label,'临时开放自查桌');
  await two(()=>f.respond(before,'confirm',confirm));
  for(const [op,status] of [[ask,'review'],[confirm,'executed']]){
    const check=await f.api('sessions/'+s.id+'/managed?operationId='+op.operationId);
    assert.equal(check.result.status,status);
  }
  const actual=await f.get(s.id);
  assert.equal(selectors(calls).length,1);
  assert.equal(actual.managed.stateRevision,arrived.managed.stateRevision+1);
  assert.equal(row(actual,'clock'),'16:10');
});

for(const failure of ['unknown','invalid','none']){
  test('recover '+failure+' across process reopen without dispatch or settlement',async t=>{
    let live, persist;
    const ctx=await start(t,{index:1,complete:async c=>{
      if(!selectors([c]).length)return;
      const raw=await live.host.store.read(c.body.sessionId);
      persist=raw.managed.decision;
      if(failure==='unknown')throw Error('simulated lost response');
      return result(JSON.stringify(failure==='none'?{choice:null,basis:[]}:
        {choice:'slot',basis:['window','arrival'],operation:'force-payment'}));
    }});
    live=ctx.f;
    const a=await steps(live,ctx.s,clockSteps(true)),op={operationId:randomUUID(),goal:'balance'};
    const outcome=await live.act(a,'explore',op);
    assert.equal(persist.phase,'unknown');
    assert.equal(persist.ticket.operationId,op.operationId);
    assert.equal(outcome.status,failure==='unknown'?'unconfirmed':failure);
    live=await ctx.reopen();
    const copy=await live.get(a.id);
    assert.equal(copy.managed.review,null);
    assert.deepEqual(copy.managed.events,a.managed.events);
    assert.deepEqual(copy.managed.rows,a.managed.rows);
    assert.deepEqual(copy.managed.perspective,a.managed.perspective);
    assert.equal(copy.managed.evolution.opportunity.phase,failure);
    assert.equal((await live.act(a,'explore',op)).replayed,true);
    await assert.rejects(live.act(copy,'explore',{goal:'desk'}),/OPPORTUNITY_UNAVAILABLE/);
    const continued=await live.send(copy,'继续交谈。');
    assert.equal(continued.operation.status,'complete');
    assert.equal(selectors(ctx.calls).length,1);
    assert.doesNotMatch(JSON.stringify(ctx.calls.at(-1).body.messages),/force-payment|下场可以补登|想正式登记，又想尽快离开/);
  });
}

test('clock controls transaction eligibility, not the history of a sealed quotation',async t=>{
  const ctx=await start(t,{shop:true,branch:true});
  let {s,f,calls}=ctx;
  let q=await steps(f,s,storeSteps);
  q=await f.send(await adopt(f,q),'这笔还没付。');
  const quoted=q.turns.length;
  q=await f.run(q,command('seal','note'));
  q=await f.run(q,command('wait','quote'));
  await f.propose(q,command('exchange','packs'));
  const old=await f.get(q.id);
  const {proposalId,proposalHash}=old.managed.review;
  await f.respond(old,'cancel');
  q=await f.run(await f.get(q.id),command('wait','quote'));
  await assert.rejects(f.act(q,'confirm',{proposalId,proposalHash}),/ACTION_STALE/);
  q=await f.run(q,command('deliver','note'));
  const known=w=>w.managed.perspective.observers.find(p=>p.name==='画师').known;
  assert.equal(known(q).length,1);
  assert.doesNotMatch(JSON.stringify(known(q)),/25|元|成交|报价/);
  q=await f.run(q,command('open','note'));
  assert.match(JSON.stringify(known(q)),/25 元/);
  assert.doesNotMatch(JSON.stringify(known(q)),/现金|3470|3495|毛利|已成交/);
  const contact=q.managed.perspective.observers.find(p=>p.name==='到店顾客');
  assert.ok(contact.known.some(k=>k.text.includes('到期')));
  assert.ok(!contact.known.some(k=>k.text.includes('付款')||k.text.includes('收到了')));
  assert.equal((await f.propose(q,'确认当面成交')).status,'blocked');
  assert.doesNotMatch(JSON.stringify(calls.slice(-2)),/封存的顾客原话|听到店主报价|报价已成交/);
  q=await f.send(await f.get(q.id),'收起这张旧便笺。');
  assert.equal(q.operation.status,'complete');
  f=await ctx.reopen();
  const back=await fork(f,await f.get(q.id),quoted);
  const at=await f.run(back,command('wait','quote'));
  const sale=await f.run(at,'确认当面成交');
  assert.equal(row(sale,'resource/till'),'3495 元');
  assert.equal(row(sale,'resource/shelf'),'1 包');
  assert.equal(row(sale,'resource/margin'),'10 元');
  assert.equal(sale.managed.disclosure.history.length,0);
  assert.equal(row(await f.get(q.id),'stage/order'),'报价失效 · 未成交');
});

test('the deadline can pass before arrival. Only an explicit proof at the square conveys the earlier signature',async t=>{
  const {f,s,calls}=await start(t,{index:1,branch:true});
  let q=await steps(f,s,[...clockSteps(true).slice(0,-1),['wait','counter']]);
  assert.equal(row(q,'clock'),'16:10');
  assert.equal(row(q,'stage/trial'),'已截止 · 未登记');
  assert.deepEqual(q.managed.perspective.observers.map(x=>x.name),['掌柜']);
  await assert.rejects(f.act(q,'explore',{goal:'balance'}),/OPPORTUNITY_INELIGIBLE/);
  q=await f.run(q,command('travel','meeting'));
  assert.equal(row(q,'clock'),'16:20');
  const before=q.managed.perspective.observers;
  assert.deepEqual(before.map(x=>x.name),['钟楼赴约者']);
  assert.doesNotMatch(JSON.stringify(before),/代付|16:10|等候|签收|甲件|乙件|30 珂尔/);
  assert.equal((await f.act(q,'explore',{goal:'desk'})).status,'review');
  const offered=await f.get(s.id);
  const box=offered.managed.evolution.opportunity;
  assert.equal(box.closure+1,box.trigger);
  assert.deepEqual(offered.managed.perspective.observers,before);
  const other=await steps(f,await fork(f,offered,1),clockSteps(true));
  await assert.rejects(f.act(other,'confirm',{proposalId:offered.managed.review.proposalId,
    proposalHash:offered.managed.review.proposalHash}),/ACTION_STALE/);
  assert.equal((await f.get(other.id)).managed.evolution.opportunity.phase,'available');
  await f.respond(offered);
  q=await f.get(s.id);
  assert.match(JSON.stringify(q.managed.perspective.observers),/自查桌临时开放/);
  assert.doesNotMatch(JSON.stringify(q.managed.perspective.observers),/签收|自己检查|登记了下一场/);
  q=await f.run(q,'把甲件签收记录给他看');
  q=await f.send(await adopt(f,q),'谈谈带来的纸灯。');
  assert.equal(q.operation.status,'complete');
  const actor=JSON.stringify(calls.at(-2).body.messages);
  assert.match(actor,/15:50/);
  assert.doesNotMatch(actor,/30 珂尔|乙件|代领|掌柜|16:10/);
  const original=await f.host.store.read(q.id);
  assert.equal(original.managed.events.flatMap(e=>e.changes).filter(x=>x.expiry).length,1);
  assert.equal(selectors(calls).length,1);
});

test('an actual director deadline consumes the request, including a late valid reply',async t=>{
  let permit;
  const gate=new Promise(resolve=>{permit=resolve;});
  const ctx=await start(t,{index:1,complete:async c=>{
    if(!selectors([c]).length)return;
    await gate;
    return result(JSON.stringify({choice:'desk',basis:['window','arrival']}));
  }});
  const {f,s,calls}=ctx;
  const late=await steps(f,s,clockSteps(true));
  const op={operationId:randomUUID(),goal:'desk'};
  let outcome;
  try{outcome=await f.act(late,'explore',op);}finally{permit();}
  assert.equal(outcome.status,'unconfirmed');
  assert.equal(selectors(calls).length,1);
  const saved=await f.get(s.id);
  assert.equal(saved.managed.evolution.opportunity.phase,'unknown');
  assert.equal(saved.managed.review,null);
  const next=await f.send(saved,'我们照旧聊几句。');
  assert.equal(next.operation.status,'complete');
  const reopened=await ctx.reopen();
  const after=await reopened.get(s.id);
  assert.deepEqual(after.managed.events,late.managed.events);
  assert.equal(after.managed.review,null);
  assert.equal(after.managed.evolution.opportunity.phase,'unknown');
  assert.equal((await reopened.act(late,'explore',op)).replayed,true);
  await assert.rejects(reopened.act(after,'explore',{goal:'any'}),/OPPORTUNITY_UNAVAILABLE/);
  assert.equal(selectors(calls).length,1);
});
