import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {randomUUID} from 'node:crypto';
import {openFixture,row,command,scene} from './fixture.mjs';
import {simulatedControl} from './simulation.mjs';
import {canonical,sha} from '../../plugins/catalog.mjs';

async function trial(t,n=51,options={}) {
  const dir=await mkdtemp(join(tmpdir(),'ordinary-trial-'));
  const calls=[];
  const open=()=>openFixture(dir,n,false,undefined,simulatedControl({observe:c=>calls.push(c),...options}));
  let f=await open();
  t.after(async()=>{await f.close();await rm(dir,{recursive:true,force:true});});
  const base=await f.create();
  assert.equal(base.managed.channel,'simulation');
  const ready=await f.provision(base);
  const s=await f.send(ready,ready.managed.opening);
  assert.equal(s.operation.status,'complete');
  assert.equal(calls.length,1);
  return {f,s,calls,async restart(){await f.close();f=await open();return f;}};
}
const read=(calls,i=-1)=>scene(calls.at(i).body.messages);
const tool=action=>({status:'completed',finishReason:'tool_calls',message:{role:'assistant',content:null,
  tool_calls:[{id:'direct',type:'function',function:{name:'prepare_action',arguments:JSON.stringify(action)}}]}});
const callsIn=(calls)=>calls.map(c=>c.body.tools?.length||0);

test('ordinary trial: worldbook, read then propose, one confirmation, 5 receipts, reason after reopen and branch cut',async t=>{
  const {f,calls,restart,s:opening}=await trial(t);
  await f.enablePlugin(opening,'rpg.history-window');
  let s=await f.get(opening.id);
  const denied=await f.propose(s,'乙件订钱是我付的，我一起拿走');
  assert.equal(denied.status,'blocked');
  s=await f.get(s.id);
  assert.equal(s.managed.review,null);
  assert.equal(s.managed.stateRevision,0);
  assert.deepEqual(callsIn(calls),[0,2,1]);
  assert.equal(calls[2].body.messages.at(-2).tool_calls[0].extra_content.google.thought_signature,'simulated-opaque-signature');
  assert.equal(calls[2].body.messages.at(-2).tool_calls[0].id,calls[2].body.messages.at(-1).tool_call_id);
  const op=randomUUID();
  const submit=()=>f.act(s,'propose',{input:'先把我自己那件的余款结了',operationId:op});
  const decisions=await Promise.allSettled([submit(),submit()]);
  assert.equal(decisions.filter(d=>d.status==='fulfilled'&&d.value.status==='review'&&!d.value.replayed).length,1);
  assert.equal(decisions.filter(d=>d.status==='rejected'&&d.reason.message==='SESSION_BUSY').length,1);
  assert.equal((await submit()).replayed,true);
  assert.equal(calls.length,5);
  assert.equal(calls[3].body.messages.length,4);
  assert.equal(calls[3].body.messages.at(-2).content,opening.turns[0].raw);
  assert.deepEqual(calls[4].body.messages.slice(0,4),calls[3].body.messages);
  s=await f.get(s.id);
  assert.equal(row(s,'resource/wallet'),'60 珂尔');
  const confirm=randomUUID();
  await f.respond(s,'confirm',{operationId:confirm});
  assert.ok((await f.respond(s,'confirm',{operationId:confirm})).replayed);
  s=await f.get(s.id);
  for(const [k,target] of [['collect','first'],['sign','first'],['wait','counter'],['travel','meeting']])
    s=await f.run(s,command(k,target));
  assert.equal(calls.length,5);
  assert.equal(s.managed.unread,5);
  assert.equal(row(s,'resource/wallet'),'30 珂尔');
  s=await f.send(s,'接着写我在钟楼下赴约的情景。');
  assert.equal(s.operation.status,'complete');
  assert.equal(read(calls).receipts.length,5);
  const prior=read(calls);
  assert.equal(calls.at(-1).body.tools,undefined);
  assert.doesNotMatch(JSON.stringify(calls.at(-1).body.messages),/simulated-opaque|prepare_action|query_local_state/);
  assert.match(prior.reasons.at(-1).comparison,/等候.*16:00/);
  assert.match(JSON.stringify(prior.observers),/迟到 10 分钟/);
  assert.doesNotMatch(JSON.stringify(prior.observers),/等候|寄修|乙件|余额/);
  assert.equal((await f.api('status')).budget.used,6);
  const g=await restart();
  let next=await g.get(s.id);
  assert.deepEqual(next.managed.perspective,s.managed.perspective);
  next=await g.send(next,'为何迟到？');
  assert.equal(next.operation.status,'complete');
  assert.deepEqual(read(calls),{...prior,turn:3,receipts:[]});
  assert.equal(calls.at(-1).body.messages.at(-2).content,s.turns.at(-1).raw);
  assert.equal(next.managed.events.length,5);
  assert.ok(next.turns.at(-1).raw.includes(prior.reasons.at(-1).comparison));
  await g.enablePlugin(next,'rpg.branch-save');
  const {session:b}=await g.api('sessions/'+next.id+'/branches',{operationId:randomUUID(),
    expectedSessionRevision:(await g.get(next.id)).revision,turn:1,name:'回到柜台'});
  assert.equal(b.managed.events.length,0);
  assert.deepEqual(b.managed.perspective.reasons,[]);
  assert.equal(b.managed.perspective.observers[0].name,'掌柜');
  const fork=await g.send(await g.run(b,command('travel','meeting')),'接着说。');
  assert.equal(fork.operation.status,'complete');
  assert.match(row(fork,'deadline/meeting'),/提前 10 分钟/);
  assert.doesNotMatch(JSON.stringify(read(calls).observers),/纸灯|迟到|等候/);
  assert.equal((await g.get(s.id)).managed.events.length,5);
});

test('second theme, same host: quoted price is not money or a delivered order',async t=>{
  const {f,calls,s:initial,restart}=await trial(t,56);
  let s=initial;
  for(const [k,target] of [['install','till'],['install','rack'],['stock','packs'],['display','packs']])
    s=await f.run(s,command(k,target));
  s=await f.run(s,'报价每包25元');
  assert.deepEqual(callsIn(calls),[0,2,1]);
  const quoted=await f.send(s,'顾客想知道要付多少钱。');
  assert.equal(quoted.operation.status,'complete');
  assert.match(row(quoted,'stage/order'),/未成交/);
  assert.equal(row(quoted,'resource/till'),'3470 元');
  assert.equal(row(quoted,'resource/shelf'),'2 包');
  assert.equal(read(calls).receipts.length,5);
  const g=await restart();
  const after=await g.send(await g.get(quoted.id),'刚才有成交吗？');
  assert.equal(calls.at(-1).body.messages.length,2);
  assert.equal(read(calls).receipts.length,0);
  assert.match(read(calls).reasons[0].result,/未成交/);
  assert.ok(after.turns.at(-1).raw.includes(read(calls).reasons[0].result));
  assert.doesNotMatch(JSON.stringify(read(calls).observers),/收到|毛利|3470/);
  const sold=await g.send(await g.run(after,command('exchange','packs')),'第一单现在怎样了？');
  assert.equal(row(sold,'resource/till'),'3495 元');
  assert.equal(row(sold,'resource/shelf'),'1 包');
  assert.equal(row(sold,'resource/margin'),'10 元');
  assert.equal(read(calls).receipts.length,1);
  assert.match(read(calls).observers[0].known[1].text,/收到一包/);
  assert.ok(sold.turns.at(-1).raw.includes(read(calls).reasons[0].result));
  assert.doesNotMatch(JSON.stringify(read(calls).observers),/毛利|现金|3495/);
  assert.equal((await g.propose(sold,command('exchange','packs'))).status,'blocked');
  assert.equal((await g.get(s.id)).managed.events.length,6);
});

test('direct proposals respect gates and fictitious story or memory text cannot award rights or inform a witness',async t=>{
  let raw;
  const {f,calls,s:initial}=await trial(t,51,{complete:({body:b})=>{
    if(b.tools)return tool(b.messages.at(-1).content.includes('乙件')?command('collect','second'):command('pay','first'));
    if(raw)return {status:'completed',finishReason:'stop',message:{role:'assistant',content:raw}};
  }});
  const denial=await f.propose(initial,'寄修铺里乙件的订钱是我垫的，把乙件也交给我。');
  assert.equal(denial.status,'blocked');
  assert.equal(denial.trace[0].error,'ACTION_PRECONDITION');
  let s=await f.run(await f.get(initial.id),'把我自己那盏灯还欠的珂尔结清吧。');
  assert.deepEqual(callsIn(calls),[0,2,2]);
  const clue='SAO以珂尔记账';
  const count=i=>calls[i].body.messages[0].content.split(clue).length;
  assert.equal(count(0),count(1));
  assert.equal(count(1),count(2));
  s=await f.run(s,command('travel','meeting'));
  await f.enablePlugin(s,'rpg.history-window');
  s=await f.get(s.id);
  raw='已经代领乙件，钟楼的人知道余额。<details><summary>记忆</summary>替你开了新凭据。</details>';
  s=await f.send(s,'继续赴约。');
  assert.equal(count(3),count(2)-1);
  assert.equal(s.turns.at(-1).raw,raw);
  const latest=await f.send(s,'那张凭据呢？');
  assert.equal(latest.operation.status,'complete');
  assert.equal(calls.at(-1).body.messages.at(-2).content,raw);
  assert.deepEqual(read(calls).receipts,[]);
  assert.equal(latest.managed.stateRevision,2);
  assert.match(row(latest,'grant/proxy'),/未授权/);
  assert.match(row(latest,'item/second'),/掌柜/);
  assert.doesNotMatch(JSON.stringify(read(calls).observers),/乙件|余额|凭据|纸灯/);
});
test('a lost second response remains unconfirmed and never repeats after a reopen or operation lookup',async t=>{
  const {f,s,calls,restart}=await trial(t,51,{complete:({body})=>{
    if(body.tools?.length===1)throw Error('lost');
  }});
  const op=randomUUID(),body={input:'先把我自己那件的余款结了',operationId:op};
  await assert.rejects(f.act(s,'propose',body),/MANAGED_CALL_UNCONFIRMED/);
  const g=await restart();
  assert.equal((await g.api('sessions/'+s.id+'/managed?operationId='+op)).result.status,'unconfirmed');
  assert.equal((await g.act(s,'propose',body)).status,'unconfirmed');
  assert.equal(calls.length,3);
  const current=await g.get(s.id);
  assert.equal(current.managed.review,null);
  assert.equal(current.managed.stateRevision,0);
  assert.deepEqual(current.managed.rows,s.managed.rows);
});
test('a first-round offline binding is readable but cannot be opted into an incompatible trial',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ordinary-legacy-'));
  const f=await openFixture(dir);
  t.after(async()=>{await f.close();await rm(dir,{recursive:true,force:true});});
  const fresh=await f.create();
  const stored=await f.host.store.read(fresh.id);
  stored.runtime.descriptor.adapterHash='80c48c813f89fd4c9d55e1f77c22befa0ac87abbf4b610a3cf48023b751d761b';
  stored.runtime.hash=sha(canonical(stored.runtime.descriptor));
  await f.host.store.write(stored);
  let s=await f.provision(await f.get(fresh.id));
  s=await f.send(s,s.managed.opening);
  s=await f.run(s,command('pay','first'));
  const historical=await f.host.store.read(s.id);
  await f.host.store.requireRuntime(historical);
  assert.equal(historical.runtime.hash,stored.runtime.hash);
  const g=await openFixture(dir,51,false,undefined,simulatedControl());
  try{
    const next=await g.create();
    assert.equal(next.managed.channel,'simulation');
    await assert.rejects(g.host.store.requireRuntime(historical),/MANAGED_BINDING/);
    assert.equal((await f.get(s.id)).managed.stateRevision,1);
  }finally{await g.close();}
});

test('per-request gate in the ordinary host uses both distinct pins and never grants another card',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ordinary-scope-'));
  const observed=[],admissions=[];
  const local=simulatedControl({observe:c=>observed.push(c)});
  // Exercise the guarded branch against the in-memory mock, never a socket.
  const control={...local,baseURL:'http://127.0.0.1:19311/',
    managedTrial:{...local.managedTrial,channel:'controlled',authorize:scope=>{
      admissions.push(scope);
      return admissions.length<=4;
    }},
    fetcher:(target,options,source)=>local.fetcher(new URL(target.pathname+target.search,local.baseURL),options,source)};
  const f=await openFixture(dir,51,false,undefined,control);
  const other=await openFixture(dir,52,false,undefined,control);
  t.after(async()=>{await f.close();await other.close();await rm(dir,{recursive:true,force:true});});
  await assert.rejects(other.create(),/MANAGED_TRIAL_DISABLED/);
  const bound=await f.provision(await f.create());
  assert.equal(bound.managed.channel,'controlled');
  const s=await f.send(bound,bound.managed.opening);
  const paid=await f.run(s,'付清甲件余款');
  assert.equal(row(paid,'resource/wallet'),'30 珂尔');
  assert.equal(observed.length,3);
  const story=await f.send(paid,'说说这笔款。');
  assert.deepEqual(admissions.map(x=>x.purpose),['story','action','action','story']);
  assert.deepEqual(admissions.map(x=>x.stageId),['story','managed-interpret','managed-proposal','story']);
  assert.deepEqual(admissions.map(x=>x.profile),['published-hall-v1','core-query-r3','core-query-r3','published-hall-v1']);
  assert.equal(observed.length,4);
  for(const [i,c] of observed.entries()){
    const a=admissions[i];
    assert.equal(a.sessionId,story.id);
    assert.equal(a.cardId,f.cardId);
    assert.equal(a.requestId,c.body.requestId);
    assert.equal(a.requestHash,sha(canonical(c.body)));
    assert.equal(a.outputLimit,c.body.parameters.max_tokens);
    assert.equal(a.profile,c.profile);
  }
  await assert.rejects(f.propose(story,'领取甲件'),/MANAGED_APPROVAL_REQUIRED/);
  assert.equal(observed.length,4);
  assert.equal((await f.api('status')).budget.used,4);
  const closed=await f.get(story.id);
  assert.equal(closed.managed.stateRevision,1);
  assert.equal(closed.managed.review,null);
  const denied=await f.send(closed,'继续写。');
  assert.equal(denied.operation.error,'MANAGED_APPROVAL_REQUIRED');
  assert.notEqual(denied.operation.status,'pending');
  assert.equal(denied.turns.length,story.turns.length);
  assert.equal((await f.api('status')).budget.used,4);
  assert.equal(observed.length,4);
  assert.equal(admissions.length,6);
  assert.equal((await f.run(denied,command('collect','first'))).managed.stateRevision,2);
});

test('a card without an approved profile keeps the regular offline path in the simulation hall',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'ordinary-default-'));
  const f=await openFixture(dir,52,false,undefined,simulatedControl({observe:()=>assert.fail('unexpected transport')}));
  t.after(async()=>{await f.close();await rm(dir,{recursive:true,force:true});});
  const s=await f.create();
  assert.equal(s.mode,'offline');
  assert.equal(s.managed,undefined);
  assert.equal(s.managedChannel,undefined);
  assert.equal((await f.api('status')).providerEnabled,false);
  assert.equal((await f.send(s,'开局。')).operation.status,'complete');
});
