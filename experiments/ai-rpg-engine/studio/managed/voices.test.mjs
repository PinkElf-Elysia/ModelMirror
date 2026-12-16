import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {openFixture,command,scene,row} from './fixture.mjs';
import {simulatedControl} from './simulation.mjs';
import {speakerInstruction} from '../../agent-core/managed/speech.mjs';

const speaker=c=>c.body.messages[0].content===speakerInstruction;
const answer=(line,sources)=>({status:'completed',finishReason:'stop',
  message:{role:'assistant',content:JSON.stringify({line,sources})}});
const ask=(f,s,id=s.managed.dialogue.options[0].id,extra={})=>f.act(s,'speak',{speaker:id,...extra});
const decide=(f,s,kind='adopt-speech',extra={})=>f.act(s,kind,{key:s.managed.dialogue.pending.key,...extra});
const privateMark='玩家私记-短签-497';
async function opened(t,card=51,options={}){
  const directory=await mkdtemp(join(tmpdir(),'r3-sp-')),calls=[];
  const create=()=>openFixture(directory,card,false,undefined,simulatedControl({dialogue:true,observe:c=>calls.push(c),...options}));
  let f=await create();
  t.after(async()=>{await f.close();await rm(directory,{recursive:true,force:true});});
  const a=await f.provision(await f.create());
  let s=await f.send(a,a.managed.opening+'。'+privateMark);
  assert.equal(s.operation.status,'complete');
  assert.deepEqual(s.managed.dialogue.options,[]);
  await f.enablePlugin(s,'rpg.history-window');
  s=await f.get(s.id);
  return {f,s,calls,async reopen(){await f.close();f=await create();return f;}};
}
async function setup(t,late,options){
  const h=await opened(t,51,options);
  let s=h.s;
  for(const [action,target] of [['pay','first'],['collect','first'],['sign','first'],
    ...(late?[['wait','counter']]:[]),['travel','meeting']])s=await h.f.run(s,command(action,target));
  return {...h,s};
}
test('a bound actor turn is independent of private player history and worldbook, never a state update',async t=>{
  const {f,s,calls,reopen}=await setup(t,true);
  assert.deepEqual(s.managed.dialogue.options,[{id:'contact',name:'钟楼赴约者'}]);
  const op=randomUUID();
  const first=await ask(f,s,'contact',{operationId:op});
  assert.equal(first.status,'speech-ready');
  assert.equal((await ask(f,s,'contact',{operationId:op})).replayed,true);
  assert.equal(calls.length,2);
  assert.ok(speaker(calls[1]));
  const m=calls[1].body.messages;
  assert.equal(m.length,2);
  assert.ok(!calls[1].body.tools);
  assert.match(m[1].content,/16:10.*迟到 10 分钟.*一盏纸灯/);
  assert.doesNotMatch(JSON.stringify(m),/短签|柜|等候|甲件|乙件|珂尔|代领|reasons|观察者|worldbook|receipts|values/);
  assert.ok(!JSON.stringify(m).includes(s.id));
  const g=await reopen();
  const draft=await g.get(s.id);
  assert.equal(draft.managed.unread,5);
  assert.equal(draft.managed.dialogue.pending.accepted,false);
  assert.deepEqual(draft.managed.events,s.managed.events);
  assert.equal(draft.turns.length,1);
  assert.equal((await g.api('sessions/'+s.id+'/managed?operationId='+op)).result.key,first.key);
  await assert.rejects(g.send(draft,'不应直接采用'),/SPEECH_REVIEW_PENDING/);
  await assert.rejects(decide(g,draft,'adopt-speech',{key:'wrong'}),/SPEECH_STALE/);
  await assert.rejects(decide(g,draft,'adopt-speech',{line:'伪造'}),/MANAGED_INPUT_INVALID/);
  const adoptId=randomUUID();
  await decide(g,draft,'adopt-speech',{operationId:adoptId});
  assert.ok((await decide(g,draft,'adopt-speech',{operationId:adoptId})).replayed);
  const ready=await g.get(s.id);
  assert.ok(ready.managed.dialogue.pending.accepted);
  assert.equal(calls.length,2);
  const story=await g.send(ready,'接着写我在钟楼下赴约的情景。让对方先开口，写出寄修铺那一趟对日程的影响。');
  assert.equal(story.operation.status,'complete');
  const messages=calls.at(-1).body.messages;
  const frame=scene(messages);
  assert.equal(frame.receipts.length,5);
  assert.ok(JSON.stringify(messages).includes(privateMark));
  assert.equal(frame.openingSpeech.line,draft.managed.dialogue.pending.line);
  assert.equal(frame.observers,undefined);
  assert.ok(!JSON.stringify(frame.openingSpeech).includes('sources'));
  assert.equal(story.managed.unread,0);
  assert.equal(story.managed.dialogue.pending,null);
  assert.equal(story.managed.dialogue.spoken.length,1);
  assert.deepEqual(story.managed.dialogue.options,[]);
  assert.deepEqual(story.managed.events,s.managed.events);
  const after=await reopen();
  const resumed=await after.get(s.id);
  assert.deepEqual(resumed.managed.dialogue,story.managed.dialogue);
  const follow=await after.send(resumed,'核对一下我的随身余额。');
  assert.equal(follow.operation.status,'complete');
  assert.equal(calls.length,4);
  assert.deepEqual(scene(calls.at(-1).body.messages).lastSpeech,frame.openingSpeech);
  assert.deepEqual(scene(calls.at(-1).body.messages).receipts,[]);
  assert.equal(row(follow,'resource/wallet'),'30 珂尔');
});

async function branch(f,s,turn){
  const {session:b}=await f.api('sessions/'+s.id+'/branches',{operationId:randomUUID(),
    expectedSessionRevision:(await f.get(s.id)).revision,turn,name:'分支 · '+turn});
  return f.get(b.id);
}
async function adopt(f,s){
  assert.equal((await ask(f,s)).status,'speech-ready');
  const draft=await f.get(s.id);
  assert.equal((await decide(f,draft)).status,'speech-adopted');
  return f.get(s.id);
}

test('same customer across quote and sale, two different views, neither sees till or other history',async t=>{
  const {f,s:opening,calls,reopen}=await opened(t,56);
  let s=opening;
  await assert.rejects(ask(f,s,'customer'),/SPEECH_NO_SOURCE/);
  for(const [action,target] of [['install','till'],['install','rack'],['stock','packs'],['display','packs'],['quote','packs']])
    s=await f.run(s,command(action,target));
  const q=await adopt(f,s);
  const quote=q.managed.dialogue.pending;
  assert.equal(quote.cited.length,1);
  assert.match(quote.cited[0].text,/报价/);
  assert.equal(row(q,'resource/till'),'3470 元');
  assert.equal(row(q,'resource/shelf'),'2 包');
  assert.equal(row(q,'resource/margin'),'0 元');
  await assert.rejects(f.propose(q,command('exchange','packs')),/SPEECH_PENDING/);
  const told=await f.send(q,'顾客听到报价后看了看货架。');
  assert.equal(told.operation.status,'complete');
  assert.equal(told.managed.dialogue.spoken[0].key,quote.key);
  await assert.rejects(ask(f,told,'customer'),/SPEECH_NO_SOURCE/);
  const sold=await f.run(told,command('exchange','packs'));
  const g=await reopen();
  const after=await adopt(g,await g.get(sold.id));
  assert.equal(after.managed.dialogue.pending.cited.length,2);
  const replies=calls.filter(speaker).map(c=>JSON.stringify(c.body.messages));
  assert.equal(replies.length,2);
  assert.doesNotMatch(replies[0],/已付|收到一包/);
  assert.match(replies[1],/收到一包/);
  assert.ok(!replies[1].includes(quote.line));
  for(const body of replies)assert.doesNotMatch(body,/毛利|3470|3495|进货|短签|成本|收银/);
  const result=await g.send(after,'继续写店里的情景。');
  const frame=scene(calls.at(-1).body.messages);
  assert.equal(frame.lastSpeech.line,quote.line);
  assert.equal(frame.openingSpeech.line,after.managed.dialogue.pending.line);
  assert.equal(frame.receipts.length,1);
  assert.equal(result.managed.events.length,6);
  assert.equal(row(result,'resource/till'),'3495 元');
  assert.equal(row(result,'resource/shelf'),'1 包');
  assert.equal(row(result,'resource/margin'),'10 元');
  await g.enablePlugin(result,'rpg.branch-save');
  const before=await branch(g,result,1),quoted=await branch(g,result,2);
  assert.equal(before.managed.events.length,0);
  assert.deepEqual(before.managed.dialogue,{options:[],spoken:[],pending:null});
  assert.deepEqual(quoted.managed.dialogue,told.managed.dialogue);
  assert.equal(row(quoted,'resource/till'),'3470 元');
  const fork=await g.send(quoted,'在原处继续。');
  assert.equal(fork.operation.status,'complete');
  const next=scene(calls.at(-1).body.messages);
  assert.equal(next.lastSpeech.line,quote.line);
  assert.ok(!JSON.stringify(next).includes(after.managed.dialogue.pending.line));
  assert.equal(next.openingSpeech,undefined);
  assert.equal((await g.get(result.id)).managed.dialogue.spoken.length,2);
});

test('a true local reference cannot turn an unsupported claim into an action, a draft or adoption can be abandoned',async t=>{
  const falseLine='昨天我就见过那一张红色收据了。';
  const {f,s,calls}=await setup(t,false,{complete:c=>speaker(c)?answer(falseLine,['k1']):null});
  await assert.rejects(ask(f,s,'keeper'),/SPEECH_NO_SOURCE/);
  await assert.rejects(ask(f,s,'contact',{known:['甲件']}),/MANAGED_INPUT_INVALID/);
  assert.equal(calls.length,1);
  await ask(f,s);
  const draft=await f.get(s.id);
  assert.equal(draft.managed.dialogue.pending.line,falseLine);
  assert.equal(draft.managed.dialogue.pending.accepted,false);
  assert.ok(!JSON.stringify(draft.managed.perspective).includes(falseLine));
  await assert.rejects(ask(f,s),/STATE_STALE/);
  await assert.rejects(ask(f,draft,'contact'),/SPEECH_PENDING/);
  await decide(f,draft,'discard-speech');
  const cleared=await f.get(s.id);
  await assert.rejects(f.act(cleared,'adopt-speech',{key:draft.managed.dialogue.pending.key}),/SPEECH_STALE/);
  assert.equal(cleared.managed.dialogue.pending,null);
  const accepted=await adopt(f,cleared);
  assert.notEqual(accepted.managed.dialogue.pending.key,draft.managed.dialogue.pending.key);
  await decide(f,accepted,'discard-speech');
  const story=await f.send(await f.get(s.id),'继续。');
  assert.equal(story.operation.status,'complete');
  assert.deepEqual(story.managed.dialogue.spoken,[]);
  assert.ok(!JSON.stringify(calls.at(-1).body.messages).includes(falseLine));
  assert.deepEqual(story.managed.events,s.managed.events);
  assert.deepEqual(story.managed.rows,s.managed.rows);
  assert.equal(calls.length,4);
});

test('invalid or interrupted speaker output is never adopted, even on transport recovery',async t=>{
  let broken=false;
  const {f,s,calls,reopen}=await setup(t,false,{complete:c=>{
    if(!speaker(c))return;
    if(broken)throw Error('no response');
    return answer('不可能核对的见闻。',['k404']);
  }});
  const bad=await ask(f,s);
  assert.equal(bad.status,'blocked');
  const next=await f.get(s.id);
  assert.equal(next.managed.dialogue.pending,null);
  broken=true;
  const operationId=randomUUID();
  const lost=await ask(f,next,'contact',{operationId});
  assert.equal(lost.status,'unconfirmed');
  const g=await reopen();
  assert.equal((await g.api('sessions/'+s.id+'/managed?operationId='+operationId)).result.status,'unconfirmed');
  assert.equal((await ask(g,next,'contact',{operationId})).status,'unconfirmed');
  assert.equal(calls.length,3);
  const restored=await g.get(s.id);
  assert.equal(restored.managed.dialogue.pending,null);
  assert.equal(restored.managed.stateRevision,s.managed.stateRevision);
  assert.deepEqual(restored.managed.events,s.managed.events);
});
