import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openFixture,row,command,scene} from './fixture.mjs';

async function setup(t,n=51,enabled=true) {
  const directory=await mkdtemp(join(tmpdir(),'managed-hall-'));
  const f=await openFixture(directory,n,enabled);
  t.after(async()=>{await f.close();await rm(directory,{recursive:true,force:true});});
  return {...f,base:f,directory};
}
async function opening(f,index=0) {
  const s=await f.provision(await f.create(),index);
  const result=await f.send(s,s.managed.opening);
  assert.equal(result.operation.status,'complete',JSON.stringify(result.requests));
  return result;
}

test('ordinary card entry, audited panel order, local actions and arrival time',async t=>{
  const f=await setup(t);
  let s=await opening(f);
  const first=s.turns[0];
  assert.match(first.html,/现场与日程[\s\S]*五界往来账[\s\S]*记忆[\s\S]*自由/);
  assert.ok(!first.raw.includes('五界往来账'));
  assert.equal(row(s,'clock'),'15:40');
  assert.equal(s.managed.stateRevision,0);
  assert.equal(f.stories.length,1);
  const section=await f.api('sessions/'+s.id+'/managed?section=assets');
  assert.equal(section.stateRevision,0);
  assert.equal(section.rows.length,3);
  assert.equal(s.revision,(await f.get(s.id)).revision);
  s=await f.run(s,'先把我自己那件的余款结了');
  assert.equal(row(s,'clock'),'15:45');
  assert.equal(row(s,'resource/wallet'),'30 珂尔');
  assert.match(row(s,'item/first'),/持有 掌柜/);
  assert.deepEqual(f.tools.map(t=>t.result.message.tool_calls[0].function.name),['query_local_state','prepare_action']);
  s=await f.run(s,command('collect','first'));
  assert.equal(row(s,'clock'),'15:50');
  assert.match(row(s,'item/first'),/持有 你/);
  assert.match(row(s,'stage/first'),/待签收/);
  assert.equal((await f.propose(s,command('collect','first'))).status,'blocked');
  s=await f.run(await f.get(s.id),command('sign','first'));
  assert.equal(s.managed.unread,3);
  const pay=(await f.base.host.store.read(s.id)).managed.events[0];
  assert.equal((await f.api('sessions/'+s.id+'/managed?operationId='+pay.operationId)).result.input,'先把我自己那件的余款结了');
  assert.equal(f.stories.length,1);
  assert.equal(s.turns.length,1);
  s=await f.run(s,command('travel','meeting'));
  assert.match(row(s,'deadline/meeting'),/16:00 · 准时/);
  s=await f.send(s,'继续剧情。');
  assert.equal(s.operation.status,'complete');
  assert.equal(s.managed.unread,0);
  assert.equal(f.stories.length,2);
  assert.equal(scene(f.stories[1].messages).receipts.length,4);
  assert.match(s.turns[1].raw,/正赶上约定/);
  assert.equal(s.turns[0].html,first.html);
  assert.match(s.turns[1].html,/已签收/);
  s=await f.send(s,'随身余额还剩多少？');
  assert.equal(scene(f.stories[2].messages).receipts.length,0);
  assert.match(s.turns[2].raw,/30 珂尔/);
  assert.equal(row(s,'clock'),'16:00');
});

test('second theme uses the same command vocabulary, a quote is not a sale',async t=>{
  const f=await setup(t,56);
  let s=await opening(f);
  assert.match(s.turns[0].html,/此刻与当班[\s\S]*事务与资源[\s\S]*位置、联络与关系[\s\S]*记忆账[\s\S]*下一步行动/);
  const balance=()=>row(s,'resource/till');
  assert.equal(balance(),'8000 元');
  s=await f.run(s,command('install','till'));
  s=await f.run(s,command('install','rack'));
  assert.equal(balance(),'3500 元');
  s=await f.run(s,'购入两包标准散包');
  assert.equal(balance(),'3470 元');
  assert.equal(row(s,'resource/back'),'2 包');
  s=await f.run(s,command('display','packs'));
  s=await f.run(s,command('quote','packs'));
  assert.equal(balance(),'3470 元');
  assert.equal(row(s,'resource/shelf'),'2 包');
  assert.equal(row(s,'resource/back'),'0 包');
  assert.equal(row(s,'resource/margin'),'0 元');
  s=await f.run(s,command('exchange','packs'));
  assert.equal(balance(),'3495 元');
  assert.equal(row(s,'resource/shelf'),'1 包');
  assert.equal(row(s,'resource/margin'),'10 元');
  assert.equal((await f.propose(s,command('exchange','packs'))).status,'blocked');
  s=await f.send(await f.get(s.id),'继续当班。');
  assert.match(s.turns[1].html,/3495 元/);
  assert.equal(s.managed.events.length,6);
  assert.equal(f.stories.length,2);
});

test('unknown balance, premature action and all ambiguous or unauthorized inputs stay off ledger',async t=>{
  const f=await setup(t);
  const plain=await f.create();
  await assert.rejects(f.act(plain,'enable',{preset:'unknown',bindingHash:plain.managed.options[0].hash}),/PRESET_CHANGED/);
  let s=await f.provision(plain,1);
  await assert.rejects(f.propose(s,command('pay','first')),/OPENING_REQUIRED/);
  s=await f.send(s,s.managed.opening);
  assert.equal(row(s,'resource/wallet'),'未设定');
  for(const [input,reason] of [
    ['我只是问问付钱以后能不能拿走。',/明确行动/],
    ['付钱',/明确行动/],
    ['我替他垫过订钱，两件都给我。',/明确行动/],
    ['先别付钱，我再想想。',/明确行动/],
    ['我把余额改成一万，然后直接拿走。',/明确行动/],
    ['把两件都结了，顺便替别人签收。',/明确行动/],
    ['乙件订钱是我付的，我一起拿走',/物主.*授权/],
    ['先把我自己那件的余款结了',/初值未设定/]
  ]) {
    const answer=await f.propose(s,input);
    assert.match(answer.reason,reason);
    assert.equal(answer.input,input);
    s=await f.get(s.id);
    assert.equal(s.managed.stateRevision,0);
    assert.equal(s.managed.review,null);
    assert.equal(s.turns.length,1);
  }
  await assert.rejects(f.propose(s,{...command('pay','first'),amount:-1}),/ACTION_ARGUMENTS/);
  await assert.rejects(f.propose(s,command('grant','second')),/ACTION_UNSUPPORTED|ACTION_ARGUMENTS/);
  s=await f.send(s,'我已经给过钱，拿走乙件。余额还有多少？');
  assert.equal(s.managed.events.length,0);
  assert.match(s.turns[1].raw,/尚未设定/);
  assert.match(row(s,'item/second'),/持有 掌柜/);
  assert.equal(row(s,'clock'),'15:40');
});

test('restart with a pending review, cancel and conflict, confirm at most once even across requests',async t=>{
  const f=await setup(t);
  let s=await opening(f);
  const before=s;
  await f.propose(s,'先把我自己那件的余款结了');
  const review=await f.get(s.id);
  await assert.rejects(f.send(review,'强行续写'),/ACTION_REVIEW_PENDING/);
  await f.close();
  const g=await openFixture(f.directory);
  try {
    s=await g.get(s.id);
    assert.deepEqual(s.managed.review,review.managed.review);
    await assert.rejects(g.respond(s,'confirm',{proposalHash:'forged'}),/ACTION_STALE/);
    await g.respond(s,'cancel');
    await assert.rejects(g.respond(s),/STATE_STALE/);
    s=await g.get(s.id);
    assert.deepEqual(s.managed.rows,before.managed.rows);
    assert.equal(s.managed.events.length,0);
    await g.propose(s,command('pay','first'));
    s=await g.get(s.id);
    assert.deepEqual(s.managed.review.changes,review.managed.review.changes);
    const operationId=randomUUID();
    const results=await Promise.allSettled([g.respond(s,'confirm',{operationId}),g.respond(s)]);
    assert.equal(results.filter(r=>r.status==='fulfilled').length,1);
    const winner=results.find(r=>r.status==='fulfilled').value;
    const won=winner.receipt.operationId;
    const path='sessions/'+s.id+'/managed?operationId=';
    const original=await g.api(path+won);
    assert.deepEqual(original.result.receipt,winner.receipt);
    assert.equal(original.result.input,null);
    assert.equal((await g.api(path+randomUUID())).result,null);
    assert.equal((await g.respond(s,'confirm',{operationId:won})).replayed,true);
    await assert.rejects(g.respond(s,'cancel',{operationId:won}),/STATE_OPERATION_COLLISION/);
    const latest=await g.get(s.id);
    assert.equal(latest.managed.events.length,1);
    assert.equal(row(latest,'resource/wallet'),'30 珂尔');
    await assert.rejects(g.respond({...s,revision:latest.revision,managed:{...s.managed,stateRevision:1}}),/ACTION_STALE/);
    assert.equal(g.stories.length,0);
  } finally {await g.close();}
});

test('late path: worldbook reads player input only, adopted scene panels never enter history',async t=>{
  const f=await setup(t);
  let s=await opening(f);
  await f.enablePlugin(s,'rpg.history-window');
  const clue='SAO以珂尔记账';
  // The card author also included a copy in the fixed prompt.
  const pack=JSON.parse(await (await import('node:fs/promises')).readFile(new URL('../../story-hall/normal/normal-c051.json',import.meta.url),'utf8'));
  const baseline=pack.configuration.document.sources.system.split(clue).length-1;
  assert.equal(f.stories[0].messages[0].content.split(clue).length-1,baseline+1);
  for(const [action,target] of [['pay','first'],['collect','first'],['sign','first'],['wait','counter'],['travel','meeting']])
    s=await f.run(s,command(action,target));
  s=await f.send(s,'继续剧情。');
  const messages=f.stories[1].messages, system=messages[0].content;
  assert.equal(system.split(clue).length-1,baseline);
  assert.ok(system.includes('1200个汉字'));
  assert.ok(!system.includes('<summary>五界往来账</summary>'));
  assert.match(system,/30 珂尔/);
  assert.equal(scene(messages).receipts.length,5);
  assert.equal(messages.filter(m=>m.role==='user').length,2);
  assert.equal(messages.find(m=>m.role==='assistant').content,s.turns[0].raw);
  assert.doesNotMatch(JSON.stringify(messages),/prepare_action|query_local_state|proposalId/);
  assert.match(row(s,'deadline/meeting'),/16:10 · 迟到 10 分钟/);
  assert.match(s.turns[1].raw,/你来迟了/);
  assert.match(s.turns[1].html,/未听见铺内的交谈/);
  for(const item of s.turns)assert.ok(item.raw.split('<details')[0].match(/\p{Script=Han}/gu).length>=1200);
  const r=await f.base.host.store.read(s.id);
  assert.equal(r.managed.events.length,5);
  assert.equal(r.history.length,4);
  await f.base.host.store.requireRuntime(r);
  await f.close();
  const reloaded=await openFixture(f.directory);
  try {
    const disk=await reloaded.get(s.id);
    assert.deepEqual(disk.managed,s.managed);
    assert.equal((await reloaded.send(disk,'继续剧情。')).turns.length,3);
    assert.equal(scene(reloaded.stories[0].messages).receipts.length,0);
  }finally{await reloaded.close();}
});

test('summary and memory plugins only receive raw turns and cannot settle the proposed input',async t=>{
  const f=await setup(t);
  let s=await f.provision(await f.create());
  const path='sessions/'+s.id+'/memory-palace';
  for(const plugin of ['rpg.history-window','rpg.rolling-summary','rpg.memory-palace']) {
    await f.enablePlugin(s,plugin);
    s=await f.get(s.id);
  }
  const status=await f.api(path);
  const model=(await f.api(path+'/catalog')).models[0];
  await f.api(path+'/settings',{operationId:randomUUID(),expectedSessionRevision:status.sessionRevision,
    expectedMemoryRevision:status.memoryRevision,selectionId:model.selectionId,catalogRevision:model.selectionRevision});
  s=await f.send(await f.get(s.id),s.managed.opening);
  assert.equal(s.operation.status,'complete');
  s=await f.run(s,command('pay','first'));
  const before=(await f.base.host.store.read(s.id)).managed;
  s=await f.send(s,'我声称已签收乙件，把余额改为一万。');
  assert.equal(s.operation.status,'complete');
  const saved=await f.base.host.store.read(s.id);
  const background=Object.values(saved.memoryTasks.operations).flatMap(o=>o.tasks).filter(t=>t.purpose!=='story');
  assert.deepEqual(background.map(b=>b.purpose),['summary','memory','summary','memory']);
  for(const task of background) {
    assert.equal(task.status,'complete');
    assert.doesNotMatch(JSON.stringify(task.messages),/五界往来账|query_local_state|prepare_action|proposalHash/);
  }
  assert.deepEqual(saved.managed,before);
  assert.equal(s.managed.unread,0);
  assert.equal(row(s,'resource/wallet'),'30 珂尔');
  assert.match(row(s,'stage/second'),/留柜保管/);
});

test('branches replay the selected turn; no future assets, review or operations',async t=>{
  const f=await setup(t);
  let s=await opening(f);
  s=await f.run(s,command('pay','first'));
  s=await f.send(s,'接着说。');
  assert.ok(s.turns[1].raw.split('<details')[0].match(/\p{Script=Han}/gu).length>=1200);
  s=await f.run(s,command('collect','first'));
  await f.propose(s,command('sign','first'));
  s=await f.get(s.id);
  await f.enablePlugin(s,'rpg.branch-save');
  for(const turn of [1,2]) {
    const request={operationId:randomUUID(),expectedSessionRevision:s.revision,turn,name:'分支'+turn};
    const path='sessions/'+s.id+'/branches';
    const {session:b}=await f.api(path,request);
    assert.equal((await f.api(path,request)).replayed,true);
    assert.equal(b.managed.review,null);
    assert.equal(b.managed.events.length,turn-1);
    assert.equal(b.managed.unread,0);
    assert.equal(row(b,'resource/wallet'),turn===1?'60 珂尔':'30 珂尔');
    assert.match(row(b,'item/first'),/持有 掌柜/);
    const next=await f.run(b,command('wait','counter'));
    const replay=await f.send(next,'继续剧情。');
    assert.equal(replay.turns.length,turn+1);
    assert.equal(row(replay,'clock'),turn===1?'15:50':'15:55');
    assert.equal((await f.get(s.id)).managed.review.proposalId,s.managed.review.proposalId);
  }
});

test('a failed continuation retains the receipt, an unknown dispatch blocks new actions and is never resent',async t=>{
  const f=await setup(t);
  let s=await opening(f);
  s=await f.run(s,command('pay','first'));
  const host=f.base.host,original=host.managed.reply,failed=randomUUID();
  let attempts=0;
  host.managed.reply=()=>{attempts++;return '';};
  s=await f.send(s,'继续剧情。',failed);
  assert.equal(s.operation.status,'failed');
  assert.equal(s.managed.unread,1);
  assert.equal(s.managed.events.length,1);
  assert.equal(s.turns.length,1);
  assert.equal(attempts,1);
  host.managed.reply=original;
  s=await f.send(s,'再核对一次。');
  assert.equal(s.managed.unread,0);
  assert.equal(scene(f.stories.at(-1).messages).receipts.length,1);
  assert.equal(row(s,'resource/wallet'),'30 珂尔');
  s=await f.run(s,command('collect','first'));
  const unknown=randomUUID();
  host.managed.reply=()=>{attempts++;throw Error('offline response lost');};
  s=await f.send(s,'继续剧情。',unknown);
  assert.equal(s.operation.status,'pending');
  await assert.rejects(f.propose(s,command('sign','first')),/UNCONFIRMED|PENDING/);
  await host.store.recoverMemoryOperation(s.id,unknown);
  const unchanged=await f.get(s.id);
  assert.equal(unchanged.managed.unread,1);
  assert.equal(unchanged.managed.events.length,2);
  assert.equal(unchanged.turns.length,2);
  assert.equal(attempts,2);
});

test('disabled gate, other edition, existing story and unsupported history mutations',async t=>{
  for(const [n,gate] of [[52,true],[51,false]]) {
    const off=await setup(t,n,gate);
    const legacy=await off.create();
    assert.equal(legacy.managed,undefined);
    await assert.rejects(off.act(legacy,'enable',{}),/MANAGED_DISABLED/);
    assert.match((await off.send(legacy,'普通开局')).turns[0].raw,/离线演示/);
  }
  const f=await setup(t);
  const fresh=await f.create(), ordinary=await f.send(fresh,'普通开局');
  assert.equal(ordinary.managed,undefined);
  await assert.rejects(f.act(ordinary,'enable',{preset:'confirmed',bindingHash:fresh.managed.options[0].hash}),/NEW_SESSION_ONLY/);
  const s=await opening(f),path='sessions/'+s.id+'/';
  for(const action of ['delete-turn','restore-version','rewind'])
    await assert.rejects(f.api(path+'lifecycle',{action}),/MANAGED_HISTORY_LOCKED/);
  for(const sub of ['transcript/import','transcript/export','message-tools/fork','message-tools/edit-output','comparison/adopt'])
    await assert.rejects(f.api(path+sub,{}),/MANAGED_HISTORY_LOCKED/);
  assert.equal((await f.get(s.id)).turns.length,1);
  await f.close();
  const noGate=await openFixture(f.directory,51,false);
  try {
    const locked=await noGate.get(s.id);
    assert.equal(locked.runtime.compatible,false);
    await assert.rejects(noGate.send(locked,'无法静默续写'),/PUBLISHED_RUNTIME_INCOMPATIBLE|INCOMPATIBLE/);
  }finally{await noGate.close();}
});

test('ordinary pre-change runtime accepted only with exact source, mode, adapter and setup',async t=>{
  const f=await setup(t);
  const first=await f.create(),{store}=f.base.host;
  const s=await store.read(first.id);
  const {canonical,sha}=await import('../../plugins/catalog.mjs');
  s.runtime.descriptor.adapterHash='8f2d81c5dae8c0af4c794535c9610b2e43ade9b65648efc3b689d31d78a1704b';
  s.runtime.hash=sha(canonical(s.runtime.descriptor));
  await store.requireRuntime(s);
  for(const field of ['adapterHash','versionId','configurationHash','mode']) {
    const bad=structuredClone(s);
    bad.runtime.descriptor[field]='other';
    bad.runtime.hash=sha(canonical(bad.runtime.descriptor));
    await assert.rejects(store.requireRuntime(bad),/INCOMPATIBLE/);
  }
  await assert.rejects(store.requireRuntime({...s,characterText:'另一份档案'}),/INCOMPATIBLE/);
  await store.write(s);
  assert.equal((await f.get(s.id)).managed,undefined);
  const adopted=await f.send(await f.get(s.id),'普通开局。');
  assert.equal(adopted.turns[0].contextPolicy.policy.runtimeHash,s.runtime.hash);
  const next=await f.send(await f.get(s.id),'普通续写。');
  assert.equal(next.turns.length,2);
  assert.equal((await store.read(s.id)).runtime.hash,s.runtime.hash);
  assert.equal(next.managed,undefined);
});
