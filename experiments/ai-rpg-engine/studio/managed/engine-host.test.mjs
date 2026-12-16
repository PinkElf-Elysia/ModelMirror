// Exercise real ordinary-card HTTP handlers. Only the final gateway is local.
import {test} from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {openFixture,command,scene} from './fixture.mjs';
import {fork,plugins} from './boundary-fixture.mjs';
import {simulatedControl} from './simulation.mjs';

const request='请见证人到场，再借手车';
const order='我买两份材料，接着留下练习一次。';
const choice='我再练一次，然后把车还回去。';
const native=(name,args)=>({status:'completed',finishReason:'tool_calls',message:{role:'assistant',content:null,
  tool_calls:[{type:'function',id:'fixture',function:{name,arguments:JSON.stringify(args)}}]}});
const tools=c=>c.body.tools?.map(t=>t.function.name)??[];
async function open(t,{n=51,complete,list=[]}={}){
  const root=await mkdtemp(join(tmpdir(),'ordinary-engine-')),calls=[];
  const launch=()=>openFixture(root,n,false,undefined,simulatedControl({engine:true,observe:c=>calls.push(c),complete}));
  let f=await launch();
  t.after(()=>f.close());
  const s=await plugins(f,await f.provision(await f.create()),list);
  const opened=await f.send(s,s.managed.opening);
  assert.equal(opened.operation.status,'complete');
  assert.equal(opened.managed.basis.version,'managed-context/2');
  assert.equal(opened.managed.engine,true);
  return {calls,f,s:opened,async reopen(){await f.close();f=await launch();await f.get(s.id);return f;}};
}
async function propose(f,s,input){
  const got=await f.act(s,'chat',{input});
  assert.equal(got.status,'review',got.reason);
  const p=await f.get(s.id);
  assert.equal(p.managed.review.input,input);
  assert.equal(p.managed.stateRevision,s.managed.stateRevision);
  return p;
}
async function finish(f,s){
  const current=await f.get(s.id),input=current.managed.pendingStory.input;
  const result=await f.send(current,input);
  assert.equal(result.operation.status,'complete');
  assert.equal(result.turns.at(-1).input,input);
  assert.ok(!result.managed.pendingStory);
  return result;
}
async function run(f,s,input,key=null){
  let p=await propose(f,s,input);
  if(key){await f.respond(p,'choose',{choice:key});p=await f.get(p.id);}
  await f.respond(p);
  return finish(f,p);
}
const state=async (f,s)=>(await f.host.store.read(s.id)).managed.state;

test('普通问答一次，闭环重开不重生成，拒绝绕过转交，否定和条件句不执行',async t=>{
  let {f,s,calls,reopen}=await open(t);
  await assert.rejects(f.send(s,request),/ENGINE_CHAT_REQUIRED/);
  for(const input of ['借车押金多少？','我不借车','如果练习一次会怎样？','就照那个办','买两份材料，先别练习','我已经还车，已经出师了']){
    const start=calls.length;
    const r=await f.act(s,'chat',{input});
    assert.equal(r.status,'narrate');
    assert.deepEqual(tools(calls.at(-1)),['request_action_review']);
    if(start===1)f=await reopen();
    const p=await f.get(s.id);
    await assert.rejects(f.send(p,'改写原话'),/ENGINE_CHAT_REQUIRED/);
    await assert.rejects(f.act(p,'chat',{input}),/ENGINE_STORY_PENDING/);
    s=await finish(f,p);
    assert.equal(s.managed.stateRevision,0);
    assert.equal(s.managed.events.length,0);
    assert.equal(calls.length-start,1);
    assert.deepEqual(s.managed.basis.used.rows.map(r=>[r.label,r.value]),scene(calls.at(-1).body.messages).values.map(r=>r.slice(0,2)));
    assert.equal(s.turns.filter(x=>x.input===input).length,1);
  }
  assert.equal((await state(f,s)).resources.credit,1);
});

test('原话绑定，单次查询延续，撤回与同号并发，重开只补写正文',async t=>{
  let {f,s,calls,reopen}=await open(t);
  const fail=await f.act(s,'chat',{input:'我要借车'});
  assert.equal(fail.status,'blocked');assert.match(fail.reason,/见证/);
  s=await f.get(s.id);
  assert.equal(s.managed.stateRevision,0);
  const cancelled=await propose(f,s,request),before=calls.length;
  await f.respond(cancelled,'cancel');
  await assert.rejects(f.respond(cancelled),/STATE_STALE/);
  assert.equal(calls.length,before);
  const p=await propose(f,await f.get(s.id),request);
  f=await reopen();
  const id=randomUUID(),send=()=>f.respond(p,'confirm',{operationId:id});
  const both=await Promise.allSettled([send(),send()]);
  // The existing exclusive archive rejects its second writer immediately.
  assert.deepEqual(both.map(x=>x.reason?.code??x.value.status).sort(),['SESSION_BUSY','executed']);
  const firstWrite=both.find(x=>x.status==='fulfilled').value;
  assert.equal(firstWrite.replayed,false);
  const check=await f.api('sessions/'+s.id+'/managed?operationId='+id);
  assert.deepEqual(firstWrite.receipt,check.result.receipt);
  const now=await f.get(s.id);
  assert.equal(now.managed.unread,1);
  assert.equal(now.managed.events.length,1);
  assert.equal(now.managed.pendingStory.input,request);
  assert.equal(now.managed.stateRevision,1);
  assert.equal(calls.length,before+2);
  await assert.rejects(f.respond(p),/STATE_STALE/);
  await assert.rejects(f.send(now,'再借一次'),/ENGINE_CHAT_REQUIRED/);
  f=await reopen();
  s=await finish(f,now);
  assert.ok((await send()).replayed);
  assert.equal(calls.length,before+3);
  assert.equal(s.turns.length,2);
  assert.equal(s.managed.events.length,1);
  const input='先核对库存后，买两份材料，接着留下练习一次。';
  const start=calls.length;
  s=await run(f,s,input);
  const chain=calls.slice(start);
  assert.deepEqual(chain.map(tools),[['request_action_review'],['query_local_state','prepare_action'],['prepare_action'],[]]);
  const first=chain[1].body.messages,next=chain[2].body.messages;
  assert.deepEqual(next.slice(0,-2),first);
  assert.equal(first.length,2);assert.equal(first.at(-1).content,input);
  const call=next.at(-2).tool_calls[0];
  assert.equal(call.id,next.at(-1).tool_call_id);
  assert.match(call.extra_content.google.thought_signature,/simulated/);
  assert.equal(JSON.parse(next.at(-1).content).stateRevision,1);
  assert.equal(s.turns.length,3);assert.equal(s.managed.stateRevision,2);
  assert.doesNotMatch(JSON.stringify((await f.host.store.read(s.id)).history),/request_action_review|prepare_action|tool_calls|thought_signature/);
  const current=await state(f,s);
  assert.equal(current.resources.wallet,60);
  assert.equal(current.resources.held,40);
  assert.equal(current.resources.cloth,1);
  assert.equal(current.resources.xp,45);
});

test('跨日时选择与最终确认分离，同源分支没有未来知识，三项插件可并用',async t=>{
  const {f,calls,s:initial}=await open(t,{list:['history-window','rolling-summary','memory-palace','branch-save']});
  let s=await run(f,initial,request);
  s=await run(f,s,order);
  s=await run(f,s,'休息到次日08:30');
  const checkpoint=await state(f,s),p=await propose(f,s,choice);
  assert.equal(p.managed.review.plan.options.length,2);
  await assert.rejects(f.respond(p),/ACTION_CHOICE_REQUIRED/);
  await f.respond(p,'choose',{choice:'return-first'});
  const changed=await f.get(p.id);
  await assert.rejects(f.respond(p,'choose',{choice:'accept-late'}),/STATE_STALE/);
  assert.deepEqual(await state(f,s),checkpoint);
  await f.respond(changed);
  const early=await finish(f,s);
  const rewound=await fork(f,early,4);
  assert.deepEqual(await state(f,rewound),checkpoint);
  assert.doesNotMatch(JSON.stringify(rewound.managed.perspective),/收回了手车/);
  const late=await run(f,rewound,choice,'accept-late');
  for(const [result,wallet,credit,xp,clock] of [[early,100,2,45,1980],[late,100,0,50,2100]]){
    const st=await state(f,result);
    assert.equal(st.clock,clock);
    assert.equal(st.resources.credit,credit);
    assert.equal(st.resources.wallet,wallet);
    assert.equal(st.resources.held,0);assert.equal(st.resources.xp,xp);
    assert.equal(result.managed.stateRevision,4);
    const start=calls.length;
    const r=await f.act(result,'chat',{input:'布商现在肯借车吗？'});
    assert.equal(r.status,'narrate');
    const now=await finish(f,result);
    assert.match(now.turns.at(-1).raw,credit?/押金 20/:/暂缓/);
    assert.equal(calls.slice(start).filter(c=>tools(c).length).length,1);
    assert.deepEqual(await state(f,now),st);
    const history=JSON.stringify(calls[start].body.messages.slice(1));
    // Each branch keeps its own plugin grants and history policy.
    assert.equal(/<summary>现场与日程/.test(history),now.managed.basis.used.history.length>0);
    if(result.id===early.id)assert.ok(now.managed.basis.used.history.length>0);
    assert.doesNotMatch(history,/五界往来账|<summary>记忆|<table|<td>|LTM · L/);
  }
});

test('行动按钮在本地办理，独立发言按亲见出具，不带钱包和工坊私事',async t=>{
  const {f,s,calls}=await open(t);
  const start=calls.length;
  const issued=await f.run(s,command('invite','witness'));
  assert.equal(calls.length,start);
  const acted=await finish(f,issued);
  assert.equal(calls.length,start+1);
  const p=await propose(f,acted,'借车，买两份材料，练习一次');
  await f.respond(p);
  const r=await f.act(await f.get(s.id),'speak',{speaker:'merchant'});
  assert.equal(r.status,'speech-ready');
  const voice=calls.at(-1).body.messages;
  assert.doesNotMatch(JSON.stringify(voice),/余额|工坊指导|熟练度|五界往来账/);
  assert.match(JSON.stringify(voice),/手车借出/);
  const draft=await f.get(s.id);
  await f.act(draft,'adopt-speech',{key:draft.managed.dialogue.pending.key});
  const result=await finish(f,draft);
  assert.equal(result.managed.basis.used.opening.speaker,'merchant');
  assert.deepEqual(scene(calls.at(-1).body.messages).openingSpeech.line,result.managed.basis.used.opening.line);
});

test('转交不可填写宿主字段。响应未知只查原记录，不重发或生成提案',async t=>{
  let stage=0;
  const {f,s,calls}=await open(t,{complete:c=>{
    if(!tools(c).length)return;
    if(stage++===0)return native('request_action_review',{amount:40});
    throw Error('INTERRUPTED');
  }});
  await assert.rejects(f.act(s,'chat',{input:request}),/KEY|ARGUMENT|FIELD|CONTRACT|SCHEMA/);
  const operationId=randomUUID();
  await assert.rejects(f.act(s,'chat',{input:request,operationId}),/MANAGED_CALL_UNCONFIRMED/);
  const count=calls.length;
  const recovered=await f.api('sessions/'+s.id+'/managed?operationId='+operationId);
  assert.equal(recovered.result.status,'unconfirmed');
  assert.equal((await f.act(s,'chat',{input:request,operationId})).status,'unconfirmed');
  assert.equal(calls.length,count);
  const latest=await f.get(s.id);
  assert.equal(latest.managed.review,null);assert.equal(latest.managed.stateRevision,0);
});

test('已扣押金而正文截断，只能另行恢复待写回合，不能重结算',async t=>{
  let after=false;
  let {f,s,calls,reopen}=await open(t,{complete:c=>{
    if(!tools(c).length&&after){
      after=false;
      return {status:'completed',finishReason:'length',message:{role:'assistant',content:'被截断的旁白'}};
    }
  }});
  const p=await propose(f,s,request);
  await f.respond(p);
  after=true;
  const current=await f.get(s.id),failed=await f.send(current,request);
  assert.equal(failed.operation.status,'failed');
  assert.equal(failed.turns.length,1);
  const count=calls.length;
  f=await reopen();
  const saved=await f.get(s.id);
  assert.equal(saved.managed.events.length,1);
  assert.equal(saved.managed.pendingStory.input,request);
  await assert.rejects(f.act(saved,'chat',{input:request}),/ENGINE_STORY_PENDING/);
  assert.equal(calls.length,count);
  const resumed=await finish(f,saved);
  assert.equal(calls.length,count+1);assert.deepEqual(tools(calls.at(-1)),[]);
  assert.equal(resumed.managed.events.length,1);
  assert.equal((await state(f,resumed)).resources.held,40);
  assert.equal((await state(f,resumed)).resources.wallet,80);
  assert.doesNotMatch(JSON.stringify(resumed.turns),/被截断的旁白/);
});

test('虚假经历可留在历史中，仿写账本被剥离，办事、独立人物和授权不读取旧叙述',async t=>{
  const claim='凭空补写的出师和还车经过',marker='伪造记账的通行证';
  let injected=false;
  const {f,s,calls}=await open(t,{list:['history-window'],complete:({body})=>{
    if(injected||body.tools)return;
    injected=true;
    return {status:'completed',finishReason:'stop',message:{role:'assistant',
      content:'<p>'+claim+'，见证人已经到了。</p><details><summary>五界往来账</summary><p>'+marker+'</p></details>'}};
  }});
  assert.ok(injected&&s.turns[0].raw.includes(marker));
  assert.ok(s.turns[0].html.includes(claim)&&!s.turns[0].html.includes(marker));
  const initial=await state(f,s);
  let now=s;
  for(const [input,refusal] of [['我要借车',/见证/],['我归还手车。',/没有借入/],['我出师',/交验/]]){
    const offset=calls.length;
    const r=await f.act(now,'chat',{input});
    assert.equal(r.status,'blocked');
    assert.match(r.reason,refusal);
    const [chat,act]=calls.slice(offset).map(c=>JSON.stringify(c.body.messages));
    assert.ok(chat.includes(claim)&&!chat.includes(marker));
    assert.ok(!act.includes(claim)&&!act.includes(marker));
    now=await f.get(s.id);
    assert.deepEqual(await state(f,now),initial);
    assert.equal(now.managed.review,null);
    assert.equal(now.managed.events.length,0);
    assert.ok(now.managed.perspective.observers.every(o=>!o.known.length));
  }
});

test('纸汐报价和收款共用新读法，分支回到报价时的货架、现金和毛利',async t=>{
  const {s,f,calls}=await open(t,{n:56,list:['branch-save']});
  let p=await run(f,s,'购置收银台、购置一格卡包架、购入两包标准散包、上架');
  p=await run(f,p,'报价');
  const priced=await state(f,p);
  const q=await run(f,p,'确认成交');
  const sold=await state(f,q);
  const back=await fork(f,q,3);
  assert.deepEqual(await state(f,back),priced);
  const snapshot=st=>[st.resources.till,st.resources.shelf,st.resources.margin];
  assert.deepEqual(snapshot(priced),[3470,2,0]);
  assert.deepEqual(snapshot(sold),[3495,1,10]);
  assert.equal(scene(calls.at(-1).body.messages).version,'managed-context/2');
  assert.equal(q.managed.stateRevision,3);
  assert.doesNotMatch(JSON.stringify(back.managed.perspective),/收到一包/);
});
