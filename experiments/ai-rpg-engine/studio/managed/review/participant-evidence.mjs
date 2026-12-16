// Run against fresh, local published-archive fixtures. All "requests" below
// are captures at the simulated boundary, including the failed attempts.
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {createHash,randomUUID} from 'node:crypto';
import {join,isAbsolute} from 'node:path';
import {row} from '../fixture.mjs';
import {adopt,fork,result} from '../boundary-fixture.mjs';
import {visit,quote,ask,decisions,phase,typeOf,show,wait,sell,written,totals} from './participant-paths.mjs';
import {historicalExamples,falseRecord} from './participant-controls.mjs';

const [parent,archiveRoot]=process.argv.slice(2);
assert.ok(isAbsolute(parent)&&isAbsolute(archiveRoot));
const root=await mkdtemp(join(parent,'participant-run-'));
console.log('Offline review directory',root);
const fresh=[3470,2,0],paid=[3495,1,10];
const files=[],cases={};
const sha=s=>createHash('sha256').update(s).digest('hex');
const size=value=>{
  const s=typeof value==='string'?value:JSON.stringify(value);
  return {characters:[...s].length,bytes:Buffer.byteLength(s)};
};
async function save(name,value){
  const json=JSON.stringify(value,null,2)+'\n';
  await writeFile(join(root,name),json,{flag:'wx'});
  files.push({name,sha256:sha(json),...size(json)});
}
async function run(id,options,work){
  const v=await visit(join(root,id),{...options,record:true});
  const steps=[],inputs=[],archives=new Map();
  let offset=0;
  try{
    async function mark(s,title,detail=''){
      const m=s.managed,raw=await v.f.host.store.read(s.id);
      v.f.host.managed.verify(raw);
      archives.set(s.id,raw.managed);
      const receipt=m.events.at(-1);
      const actions=m.actions.map(({actionId,targetId,reason,changes})=>({actionId,targetId,reason,changes}));
      const entry={title,detail,time:row(s,'clock'),turn:s.turns.length,revision:m.stateRevision,
        total:options.tower?null:totals(s),decision:m.participant,review:m.review,actions,
        events:m.events,observed:m.perspective.observers,session:s.id,
        requests:[offset,v.calls.length],last:receipt?.number};
      steps.push(entry);
      offset=v.calls.length;
      return s;
    }
    const more=await work(v,mark);
    assert.equal(offset,v.calls.length,'Every simulated request needs a checkpoint');
    for(const [i,c] of v.calls.entries()){
      const p=v.responses.get(c.body.requestId);
      if(!p)assert.equal(id,'unknown');
      else assert.equal(p.receipt.requestId,c.body.requestId);
      const task=typeOf(c);
      if(task==='人物决定'){
        assert.equal(c.body.messages.length,2);
        assert.equal(c.body.tools,undefined);
        assert.doesNotMatch(JSON.stringify(c.body.messages),/3470|3495|毛利|进价|画师|来访|固定回应|借展|店主现金|seal|交接/);
      }
      inputs.push({index:i+1,task,input:size(c.body),messages:size(c.body.messages),
        output:p?size(p.message?.tool_calls?p.message:p.raw):null,request:c,response:p??null});
    }
    const data={id,version:'participant-replay/1',realDispatches:0,steps,inputs,
      ledgers:Object.fromEntries(archives),extra:more};
    await save(id+'.json',data);
    console.log(id,'steps',steps.length,'simulated',inputs.length,'decisions',decisions(v.calls).length);
    cases[id]=data;
    return data;
  }finally{await v.close();}
}

async function compareVisit(key,mode){
  const id=key+'-'+mode;
  return run(id,{preset:id,branch:true},async(v,mark)=>{
    let {f}=v;
    let s=await mark(await quote(v),'报价完成','店主说出价格，顾客尚未作决定。');
    const wants={one:'inspect',two:'accept',three:'decline',four:'inspect'}[key];
    s=await mark(await ask(f,s,wants),'第一次询问','顾客给出公开态度，世界版本不变。');
    s=await mark(await f.send(s,'先听听对方的意思。'),'留下检查点','续写保留当前决定，不走游戏时间。');
    assert.equal(s.turns.length,3);
    const earlier=await fork(f,s,2);
    assert.equal(phase(earlier),'unasked');
    const alternative=await fork(f,s,3);
    assert.deepEqual(alternative.managed.participant.history,s.managed.participant.history);
    const close=async state=>assert.rejects(v.f.act(state,'ask-participant',{}),/PARTICIPANT_UNAVAILABLE/);
    await close(alternative);
    if(wants==='inspect'){
      assert.equal((await f.propose(s,show)).status,'review');
      let draft=await mark(await f.get(s.id),'预览展示','显示用时和结束时刻，此时还可以取消。');
      assert.equal(draft.managed.review.changes.at(-1).to,'09:05');
      await f.respond(draft,'cancel');
      s=await mark(await f.get(s.id),'取消展示','没有新见闻，不消耗时间，也不能重抽。');
      assert.equal(row(s,'clock'),'09:00');
      s=await mark(await f.run(s,show),'当场展示','刚好赶上最后一分钟，外包装保持密封。');
      assert.equal(phase(s),'ready');
      assert.equal(row(s,'clock'),'09:05');
      s=await mark(await ask(f,s,key==='four'&&mode==='fixed'?'decline':'accept'),'第二次询问',
        '依据包括原报价和刚刚亲见的展示，不再提供重复展示选项。');
    }
    await close(s);
    assert.deepEqual(totals(s),fresh);
    const sharedEnd=await mark(await f.send(s,'我会自己决定下一步。'),'继续交谈','谈话没有自动收款。');
    s=sharedEnd;
    let confirmation=null;
    if(phase(s)==='accept'){
      assert.equal((await f.propose(s,sell)).status,'review');
      const button=await mark(await f.get(s.id),'按钮报价核对','待审不扣款。');
      await f.respond(button,'cancel');
      s=await f.get(s.id);
      await close(s);
      assert.equal((await f.propose(s,written)).status,'review');
      const draft=await mark(await f.get(s.id),'改用自然语言提议',written+'。与按钮的变更逐项一致。');
      assert.deepEqual(draft.managed.review.changes,button.managed.review.changes);
      assert.deepEqual(totals(draft),fresh);
      const op={operationId:randomUUID()};
      const first=await f.respond(draft,'confirm',op);
      f=await v.reopen();
      const second=await f.respond(draft,'confirm',op);
      assert.equal(second.replayed,true);
      assert.deepEqual(second.receipt,first.receipt);
      confirmation={first,second};
      s=await mark(await f.get(s.id),'确认后重开核对','同一编号再次确认，返回原回执。');
      assert.equal(s.managed.stateRevision,sharedEnd.managed.stateRevision+1);
      assert.equal(s.managed.events.at(-1).decision,s.managed.participant.history.length);
      assert.deepEqual(totals(s),paid);
      s=await mark(await f.send(await adopt(f,s),'请继续营业。'),'交易后续谈','采用顾客原话，后续叙事仍使用已办理的记录。');
      assert.match(JSON.stringify(s.managed.perspective.observers),/当面付了/);
      assert.deepEqual(totals(await fork(f,s,4)),fresh);
      assert.deepEqual(totals(await fork(f,s,5)),paid);
    }else{
      assert.equal(phase(s),'decline');
      for(const x of [sell,written]){
        assert.equal((await f.propose(s,x)).status,'blocked');
        s=await f.get(s.id);
      }
      s=await mark(await f.send(s,'那就不卖，继续看店。'),'放弃本单','按钮和自然语言均无法收款，仍能聊天。');
      assert.equal(s.managed.review,null);
      assert.deepEqual(totals(s),fresh);
    }
    const split=s.id;
    if(key==='one'||key==='two'){
      s=await mark(alternative,'回到第 3 回合','分支沿用第一次决定，不沿用以后发生的事。');
      s=await mark(await f.run(s,wait),'先等五分钟','仍在报价有效期内，原决定保留。');
      assert.equal(row(s,'clock'),'09:05');
      const delay=key==='one'?show:wait;
      await f.propose(s,delay);
      const draft=await mark(await f.get(s.id),'过期预告','尚未提交，预览中能看到失效后果。');
      assert.ok(draft.managed.review.changes.some(c=>c.expiry));
      await f.respond(draft,'cancel');
      s=await mark(await f.get(s.id),'撤回预览','报价还有效，顾客未获得任何新见闻。');
      assert.equal(row(s,'clock'),'09:05');
      s=await mark(await f.run(s,delay),key==='one'?'迟到的展示':'再次等候','原条件已过期，没有出售资格。');
      assert.equal(row(s,'clock'),'09:10');
      assert.equal(s.managed.participant.state,'expired');
      await close(s);
      assert.equal((await f.propose(s,sell)).status,'blocked');
      s=await mark(await f.send(await f.get(s.id),'现在继续看店。'),'不成交也能续写','旧决定只作历史保留。');
      assert.deepEqual(totals(s),fresh);
    }
    assert.equal(decisions(v.calls).length,mode==='fixed'?0:wants==='inspect'?2:1);
    return {main:split,confirmation};
  });
}

function footprint(step){
  const {time,total,revision,actions,events,observed,decision}=step;
  return {time,total,revision,actions,events,observed,decision:{...decision,mode:undefined}};
}
for(const key of ['one','two','three','four']){
  const a=await compareVisit(key,'fixed'),b=await compareVisit(key,'task');
  const profiles=c=>c.ledgers[c.extra.main].intents.map(x=>x.ticket.inputHash);
  assert.deepEqual(profiles(a),profiles(b));
  const upto=key==='four'?a.steps.findIndex(t=>t.title==='第二次询问'):a.steps.length;
  if(key!=='four')assert.equal(a.steps.length,b.steps.length);
  for(let i=0;i<upto;i++)assert.deepEqual(footprint(a.steps[i]),footprint(b.steps[i]));
}
await run('legacy',{legacy:true},async(v,mark)=>{
  const q=await mark(await quote(v),'旧版报价');
  const paidState=await mark(await v.f.run(q,sell),'旧版确认','第六版无需人物决定。');
  assert.deepEqual(totals(paidState),paid);
  assert.equal(paidState.managed.participant,undefined);
  assert.equal(decisions(v.calls).length,0);
});
for(const id of ['missing','future','truncated','unknown']){
  await run(id,{complete:c=>{
    if(typeOf(c)!=='人物决定')return;
    if(id==='unknown')throw Error('scripted connection loss');
    if(id==='missing')return result('{"choice":"accept"}');
    if(id==='future')return result('{"choice":"accept","basis":["k2"]}');
    return {...result('{"choice":"accept","basis":["k1"]}'),finishReason:'length'};
  }},async(v,mark)=>{
    const q=await quote(v);
    const op={operationId:randomUUID()};
    const after=await ask(v.f,q,id==='unknown'?'unknown':'invalid',op);
    const f=await v.reopen();
    const check=await f.act(q,'ask-participant',op);
    assert.equal(check.replayed,true);
    const s=await f.get(after.id);
    assert.equal((await f.propose(s,sell)).status,'blocked');
    assert.equal(decisions(v.calls).length,1);
    assert.deepEqual(totals(s),fresh);
    await mark(await f.get(s.id),'重新核对','重开后保持原结果，不重试。');
    return {check};
  });
}
await falseRecord(run);
await historicalExamples(run,archiveRoot);
const catalog={schema:'participant-evidence/1',cases:Object.keys(cases),files};
await writeFile(join(root,'index.json'),JSON.stringify(catalog,null,2)+'\n',{flag:'wx'});
console.log('Complete',catalog.cases.length,sha(JSON.stringify(catalog)));
