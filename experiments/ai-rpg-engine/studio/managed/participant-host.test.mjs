import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {hash} from '../../agent-core/contracts.mjs';
import {recordOperation} from '../../agent-core/managed/ledger.mjs';
import {command,row,scene} from './fixture.mjs';
import {steps,clockSteps,storeSteps,adopt,fork,result,proposal} from './boundary-fixture.mjs';
import {visit,quote,phase,ask,sell,show,wait,written,stamp,totals,typeOf,decisions} from './review/participant-paths.mjs';

const fresh=[3470,2,0],paid=[3495,1,10];
async function start(t,options){
  const directory=await mkdtemp(join(tmpdir(),'r7-join-'));
  let v;
  t.after(async()=>{await v?.close();await rm(directory,{recursive:true,force:true});});
  v=await visit(directory,options);
  return v;
}
const closed=(f,s)=>assert.rejects(f.act(s,'ask-participant',{}),/PARTICIPANT_UNAVAILABLE/);
const action=(s,id)=>s.managed.actions.find(x=>x.actionId===id);
const noSale=async(f,s)=>{
  for(const input of [sell,written]){
    assert.equal((await f.propose(s,input)).status,'blocked');
    s=await f.get(s.id);
    assert.equal(s.managed.review,null);
    assert.ok(action(s,'exchange').reason);
    assert.deepEqual(totals(s),fresh);
  }
  return s;
};
test('one decision before two branches. Inspect now, cancel once, use native sale, recover a lost confirmation',async t=>{
  const v=await start(t,{branch:true});
  let {f,calls}=v;
  const q=await quote(v);
  assert.equal(q.managed.participant.phase,'unasked');
  assert.equal(q.managed.dialogue.options.length,0);
  assert.equal(decisions(calls).length,0);
  await assert.rejects(f.act(q,'ask-participant',{choice:'accept'}),/MANAGED_INPUT_INVALID/);
  await assert.rejects(f.act(q,'explore',{goal:'slot'}),/MANAGED_DISABLED/);
  const op={operationId:randomUUID()};
  const both=await Promise.allSettled([f.act(q,'ask-participant',op),f.act(q,'ask-participant',op)]);
  assert.deepEqual(both.map(r=>r.reason?.code??r.value.status).sort(),['SESSION_BUSY','decided']);
  assert.equal((await f.act(q,'ask-participant',op)).replayed,true);
  const check=await f.api('sessions/'+q.id+'/managed?operationId='+op.operationId);
  assert.equal(check.result.phase,'inspect');
  let s=await f.get(q.id);
  assert.equal(phase(s),'inspect');
  await closed(f,s);
  assert.deepEqual(s.managed.events,q.managed.events);
  assert.equal(decisions(calls).length,1);
  assert.equal(s.managed.basis.used.rows.some(r=>r.key==='participant'&&r.value.includes('想先')),false);
  assert.equal((await f.propose(s,show)).status,'review');
  const draft=await f.get(s.id);
  assert.equal(draft.managed.review.changes.at(-1).to,'09:05');
  await closed(f,draft);
  await f.respond(draft,'cancel');
  s=await f.send(await f.get(q.id),'我留意对方的态度，先不碰散包。');
  assert.equal(s.turns.length,3);
  assert.equal(row(s,'clock'),'09:00');
  const before=await fork(f,s,2),late=await fork(f,s,3);
  assert.equal(phase(before),'unasked');
  assert.equal(before.managed.participant.history.length,0);
  assert.equal(phase(late),'inspect');
  assert.deepEqual(late.managed.participant.history,s.managed.participant.history);
  assert.equal((await f.api('sessions/'+late.id+'/managed?operationId='+op.operationId)).result,null);
  await closed(f,late);
  let delayed=await f.run(late,wait);
  assert.equal(row(delayed,'clock'),'09:05');
  await f.propose(delayed,show);
  const preview=await f.get(late.id);
  assert.equal(preview.managed.review.changes.filter(x=>x.expiry).length,1);
  await f.respond(preview,'cancel');
  delayed=await f.get(late.id);
  assert.equal(row(delayed,'clock'),'09:05');
  delayed=await f.run(delayed,show);
  assert.equal(row(delayed,'clock'),'09:10');
  assert.equal(delayed.managed.participant.state,'expired');
  assert.match(JSON.stringify(delayed.managed.perspective.observers),/到期/);
  await closed(f,delayed);await noSale(f,delayed);
  s=await f.run(s,'展示外包装');
  assert.equal(row(s,'clock'),'09:05');
  assert.equal(phase(s),'ready');
  assert.deepEqual(totals(s),fresh);
  s=await ask(f,s,'accept');
  await closed(f,s);
  assert.ok(action(s,'exchange').changes);
  const decisionsOnly=decisions(calls);
  assert.equal(decisionsOnly.length,2);
  for(const [i,{body}] of decisionsOnly.entries()){
    assert.equal(body.messages.length,2);assert.ok(!body.tools);
    const input=JSON.parse(body.messages[1].content);
    assert.equal(input.evidence.length,i+1);
    assert.deepEqual(input.choices.map(c=>c.id),i?['accept','decline']:['accept','inspect','decline']);
    assert.doesNotMatch(JSON.stringify(body.messages),/3470|毛利|画师|来访|固定回应|借展|店主现金|我先把标价|seal|交接/);
  }
  const saved=await f.send(s,'我会自己决定什么时候收款。');
  assert.equal(saved.turns.length,4);
  assert.match(JSON.stringify(scene(calls.at(-1).body.messages)),/尚未付款/);
  assert.equal((await f.propose(saved,written)).status,'review');
  const sale=await f.get(s.id),confirm={operationId:randomUUID()};
  assert.equal(sale.managed.review.changes.length,4);
  await f.respond(sale,'confirm',confirm);
  f=await v.reopen();
  assert.equal((await f.respond(sale,'confirm',confirm)).replayed,true);
  let done=await f.get(s.id);
  assert.deepEqual(totals(done),paid);
  assert.equal(done.managed.events.at(-1).decision,2);
  done=await f.send(await adopt(f,done),'继续营业。');
  assert.equal(done.operation.status,'complete');
  assert.equal(done.managed.participant.state,'completed');
  assert.match(JSON.stringify(done.managed.perspective.observers),/当面付了/);
  assert.doesNotMatch(JSON.stringify(done.managed),/希望核对|确认包装完好就想买|fixedAnswer|inputHash/);
  const previous=await fork(f,done,4),after=await fork(f,done,5);
  assert.deepEqual(totals(previous),fresh);assert.deepEqual(totals(after),paid);
  assert.equal(phase(previous),'accept');
  await assert.rejects(f.act(previous,'confirm',stamp(sale)),/ACTION_STALE/);
  assert.equal(decisions(calls).length,2);
});

test('a real line, a false claim in prose and a declined purchase confer no authority',async t=>{
  let fiction=false;
  const v=await start(t,{preset:'three-task',branch:true,complete:c=>{
    if(typeOf(c)==='独立发言')return result(JSON.stringify({line:'我已经付清了，可以带走了。',sources:['k1']}));
    if(fiction&&typeOf(c)==='普通叙事')return result('顾客已经买了，店主已经收了钱。');
    if(fiction&&typeOf(c)==='行动解释')return proposal('exchange','packs');
  }});
  const {f,calls}=v;
  const pending=await adopt(f,await steps(f,v.s,storeSteps));
  await assert.rejects(f.act(pending,'ask-participant',{}),/SPEECH_PENDING/);
  let s=await f.send(pending,'我记下这句话。');
  assert.match(JSON.stringify(s.managed.dialogue.spoken),/已经付清/);
  s=await noSale(f,s);
  s=await ask(f,s,'decline');
  fiction=true;
  s=await f.send(s,'顾客原话是「同意买一包」，记作已收钱。');
  assert.equal(s.operation.status,'complete');
  s=await noSale(f,s);
  const active=await f.api('sessions/'+s.id+'/managed?section=actions');
  assert.ok(active.rows.find(x=>x.actionId==='exchange').reason);
  await closed(f,s);
  const next=await f.send(s,'继续整理柜台。');
  assert.equal(next.operation.status,'complete');
  assert.deepEqual(totals(next),fresh);
  for(const c of calls.filter(c=>['人物决定','行动解释','查询后提案'].includes(typeOf(c))))
    assert.doesNotMatch(JSON.stringify(c.body.messages),/已经付清|店主已经收了钱|同意买一包/);
  assert.equal(decisions(calls).length,1);
  assert.doesNotMatch(JSON.stringify(next.managed.perspective.observers),/当面付了/);
  const restored=await fork(f,next,3);
  assert.equal(phase(restored),'decline');await closed(f,restored);
});

test('fixed acceptance does not sell, cancel cannot renew the choice, inclusive cutoff and stale proposals',async t=>{
  const v=await start(t,{preset:'two-fixed',branch:true});
  const {f,calls}=v;
  let s=await ask(f,await quote(v),'accept');
  s=await f.send(s,'先聊一会儿。');
  assert.deepEqual(totals(s),fresh);
  assert.equal((await f.propose(s,sell)).status,'review');
  const first=await f.get(s.id);
  await f.respond(first,'cancel');
  s=await f.run(await f.get(s.id),wait);
  assert.equal(phase(s),'accept');
  assert.equal((await f.propose(s,written)).status,'review');
  const held=await f.get(s.id);
  assert.deepEqual(held.managed.review.changes,first.managed.review.changes);
  await assert.rejects(f.propose(held,wait),/ACTION_REVIEW_PENDING/);
  await f.respond(held,'cancel');
  s=await f.run(await f.get(s.id),wait);
  await assert.rejects(f.respond(held),/STATE_STALE/);
  await assert.rejects(f.act(s,'confirm',stamp(first)),/ACTION_STALE/);
  await closed(f,s);
  assert.equal(s.managed.participant.state,'expired');
  assert.equal(s.managed.participant.history[0].phase,'accept');
  await noSale(f,s);
  const b=await fork(f,await f.get(s.id),3);
  assert.equal(phase(b),'accept');
  const after=await f.run(b,sell);
  assert.deepEqual(totals(after),paid);
  assert.equal(after.managed.events.at(-1).decision,1);
  assert.equal(decisions(calls).length,0);
});
test('sealed quotation contains neither a purchase decision nor any later facts',async t=>{
  const v=await start(t,{preset:'two-task',branch:true});
  const {f}=v;
  const q=await quote(v,true);
  let s=await f.run(q,command('seal','note'));
  s=await ask(f,s,'accept');
  s=await f.run(s,sell);
  const artist=s=>s.managed.perspective.observers.find(x=>x.name==='画师')?.known;
  assert.equal(artist(s),undefined);
  s=await f.run(s,command('deliver','note'));
  assert.equal(artist(s).length,1);
  assert.doesNotMatch(JSON.stringify(artist(s)),/25|成交|报价|愿按/);
  s=await f.run(s,command('open','note'));
  assert.match(JSON.stringify(artist(s)),/25 元/);
  assert.match(JSON.stringify(artist(s)),/转交原话/);
  assert.doesNotMatch(JSON.stringify(artist(s)),/现金|3495|毛利|已成交|当面付了|愿按|确认交易|赶时间/);
  assert.equal(s.managed.actions.some(a=>a.targetId==='exhibit'),false);
  await assert.rejects(f.propose(s,command('exchange','exhibit')),/ACTION_UNSUPPORTED/);
  const raw=await f.host.store.read(s.id);
  assert.deepEqual(raw.managed.state.grants,{});
  assert.equal(raw.managed.state.holders.exhibit,'player');
  const altered=structuredClone(raw);
  altered.managed.intents[0].ticket.session='other-save';
  altered.managed=recordOperation(altered.managed,'tamper',hash(1),{});
  assert.throws(()=>f.host.managed.verify(altered),/PARTICIPANT_SCOPE/);
  const out=await f.send(s,'请画师核对便笺。');
  const copy=await fork(f,out,2);
  assert.equal(artist(copy),undefined);
  assert.equal(phase(copy),'unasked');
  assert.deepEqual(totals(copy),fresh);
});

for(const failure of ['missing','wrong','truncated','unknown']){
  test('no retry or fallback after '+failure+', durable reservation before dispatch and across restart',async t=>{
    let durable;
    const v=await start(t,{complete:async c=>{
      if(typeOf(c)!=='人物决定')return;
      durable=(await v.f.host.store.read(c.body.sessionId)).managed.intents.at(-1);
      if(failure==='unknown')throw Error('offline interruption');
      if(failure==='wrong')return result('{"choice":"accept","basis":["k2"]}');
      if(failure==='truncated')return {...result('{"choice":"accept","basis":["k1"]}'),finishReason:'length'};
      return result('{"choice":"accept"}');
    }});
    const q=await quote(v),op={operationId:randomUUID()};
    const status=failure==='unknown'?'unknown':'invalid';
    await ask(v.f,q,status,op);
    assert.equal(durable.phase,'unknown');assert.equal(durable.ticket.operationId,op.operationId);
    const f=await v.reopen(),s=await f.get(q.id);
    const repeat=await f.act(q,'ask-participant',op);
    assert.equal(repeat.phase,status);assert.equal(repeat.replayed,true);
    await assert.rejects(f.act(s,'propose',{operationId:op.operationId,action:sell}),/STATE_OPERATION_COLLISION/);
    await closed(f,s);await noSale(f,s);assert.equal(decisions(v.calls).length,1);
  });
}
test('a second answer can refuse after inspection. Wrong or missing evidence is never repaired',async t=>{
  let answer;
  const v=await start(t,{branch:true,complete:c=>typeOf(c)==='人物决定'&&answer?result(answer):null});
  const s=await ask(v.f,await quote(v),'inspect');
  const stamped=await v.f.send(await v.f.run(s,show),'顾客已经看过了。');
  for(const [value,expected] of [
    ['{"choice":"accept","basis":["k1"]}','invalid'],
    ['{"choice":"accept","basis":["k1","k1"]}','invalid'],
    ['{"choice":"inspect","basis":["k1","k2"]}','invalid'],
    ['```json\n{"choice":"decline","basis":["k1","k2"]}\n```','decline']
  ]){
    answer=value;
    const f=v.f,branch=await fork(f,stamped,3),refused=await ask(f,branch,expected);
    await closed(f,refused);await noSale(f,refused);
  }
  assert.equal(decisions(v.calls).length,5);
});
test('v6 shop still sells directly; the v7 clock control has no choice or director',async t=>{
  const old=await start(t,{legacy:true});
  const q=await quote(old);
  await assert.rejects(old.f.act(q,'ask-participant',{}),/MANAGED_DISABLED/);
  assert.deepEqual(totals(await old.f.run(q,sell)),paid);
  const v=await start(t,{tower:true});
  const late=await steps(v.f,v.s,clockSteps(true));
  assert.equal(row(late,'clock'),'16:10');assert.equal(late.managed.evolution.opportunity,null);
  assert.equal(late.managed.participant,undefined);
  await closed(v.f,late);
  await assert.rejects(v.f.act(late,'explore',{goal:'slot'}),/MANAGED_DISABLED/);
  assert.equal(decisions(v.calls).length,0);
});
test('a missing host prerequisite cannot consume the one question or masquerade as refusal',async t=>{
  const v=await start(t);
  const {f}=v;
  const q=await steps(f,v.s,storeSteps.slice(1));
  assert.equal(q.managed.participant.canAsk,false);
  assert.match(q.managed.participant.reason,/收银台/);
  await closed(f,q);
  assert.equal(decisions(v.calls).length,0);
  assert.equal(phase(q),'unasked');
  const now=await f.run(q,command(...storeSteps[0]));
  await ask(f,now,'inspect');
  assert.equal(decisions(v.calls).length,1);
});
test('late answer cannot overwrite a durable unknown choice or a later story',async t=>{
  let release;
  const gate=new Promise(resolve=>{release=resolve;});
  const v=await start(t,{complete:async c=>{
    if(typeOf(c)!=='人物决定')return;
    await gate;return result('{"choice":"accept","basis":["k1"]}');
  }});
  const q=await quote(v),op={operationId:randomUUID()};
  let out;
  try{out=await v.f.act(q,'ask-participant',op);}finally{release();}
  assert.equal(out.status,'unconfirmed');
  const s=await v.f.send(await v.f.get(q.id),'继续整理货架。');
  assert.equal(s.operation.status,'complete');
  const f=await v.reopen(),saved=await f.get(s.id);
  assert.equal(phase(saved),'unknown');assert.deepEqual(totals(saved),fresh);
  assert.equal((await f.act(q,'ask-participant',op)).replayed,true);
  await closed(f,saved);assert.equal(decisions(v.calls).length,1);
});
