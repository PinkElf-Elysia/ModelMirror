// Offline walkthrough shared by the automated tests and the read-only review.
// Both use the ordinary published dispatcher with a strictly simulated endpoint.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {trial,steps,clockSteps,storeSteps,plugins,fork} from '../boundary-fixture.mjs';
import {command,row,scene} from '../fixture.mjs';
import {purpose} from '../boundary-sample.mjs';
import {witnessInstruction} from '../../../agent-core/managed/speech.mjs';
import {hash} from '../../../agent-core/contracts.mjs';

export const task=c=>c.body.messages[0].content===witnessInstruction?'speaker':purpose(c);
const inputs=c=>c.body.messages;
const speakers=calls=>calls.filter(c=>task(c)==='speaker');
const values=s=>s.managed.rows.filter(r=>r.section==='assets').map(r=>r.value);
const assertStore=(s,sold=false)=>{
  for(const [name,n] of Object.entries(sold?{till:3495,shelf:1,margin:10}:{till:3470,shelf:2,margin:0}))
    assert.equal(row(s,'resource/'+name),n+(name==='shelf'?' 包':' 元'));
  assert.match(row(s,'item/exhibit'),/物主 画师 · 持有 店主/);
};
const safe=calls=>{
  assert.deepEqual(calls.map(task),['action','continued']);
  const [a,b]=calls.map(inputs);
  assert.deepEqual(a,b.slice(0,2));
  assert.equal(b.length,4);
  assert.equal(b[2].tool_calls[0].id,b[3].tool_call_id);
  assert.ok(b[2].tool_calls[0].extra_content.google.thought_signature);
  for(const m of [a,b]){
    assert.doesNotMatch(JSON.stringify(m),/known|disclosures|openingSpeech|lastSpeech|observers|comparison|briefHash|原话的秘密|听你的意思|先看看包装|甲件拿到了，还没签收。/);
    assert.ok(scene(m).revision>0);
  }
};

export async function walkthrough(t,shop,directory){
  const control=await trial(t,shop?56:51,{disclosure:true,directory});
  const {start,calls,reopen}=control;
  let {f}=control;
  const snapshots=[];
  let previous=0;
  const first=await start(['history-window','branch-save']);
  const get=s=>f.get(s.id);
  async function send(s,input){
    const next=await f.send(s,input);
    assert.equal(next.operation.status,'complete',next.operation.error);
    return get(next);
  }
  async function record(s,title,note,variant='主档'){
    const local=await f.host.store.read(s.id);
    assert.equal(local.managed.binding.adapterVersion,'5');
    const turn=s.turns.length,m=s.managed;
    const actor=speakers(calls.slice(previous)).at(-1);
    const story=calls.slice(previous).filter(c=>task(c)==='story').at(-1);
    if(story)assert.equal(Object.hasOwn(scene(inputs(story)),'observers'),false);
    const speaker=story&&m.dialogue.spoken.find(x=>x.turn===turn);
    snapshots.push({title,note,variant,turn,from:previous,to:calls.length,revision:m.stateRevision,
      rows:m.rows,review:m.review,history:m.disclosure.history,events:m.events,observers:m.perspective.observers,
      speaker:speaker??null,actor:actor?JSON.parse(inputs(actor)[1].content):null,
      paragraph:story?local.turns.at(-1).raw:null,request:story?scene(inputs(story)):null,
      source:speaker?local.managed.voices.lines.find(r=>r.turn===turn).links:null});
    previous=calls.length;
    return s;
  }
  async function say(s,id){
    const who=s.managed.dialogue.options.find(o=>o.id===id);
    assert.ok(who,id+' should have a new observation');
    const count=calls.length;
    assert.equal((await f.act(s,'speak',{speaker:id})).status,'speech-ready');
    const draft=await get(s),key=draft.managed.dialogue.pending.key;
    assert.equal(calls.length,count+1);
    assert.equal(task(calls.at(-1)),'speaker');
    assert.equal((await f.act(draft,'adopt-speech',{key})).status,'speech-adopted');
    const accepted=await get(draft);
    assert.deepEqual(accepted.managed.events,s.managed.events);
    const next=await send(accepted,'听对方说完，继续。');
    assert.equal(scene(inputs(calls.at(-1))).openingSpeech.line,accepted.managed.dialogue.pending.line);
    assert.equal(next.managed.dialogue.options.length,0);
    return next;
  }
  async function review(s,input,kind){
    const count=calls.length;
    assert.equal((await f.propose(s,input)).status,'review');
    if(typeof input==='string')safe(calls.slice(count));else assert.equal(calls.length,count);
    const pending=await get(s);
    assert.deepEqual(pending.managed.events,s.managed.events);
    assert.deepEqual(pending.managed.disclosure,s.managed.disclosure);
    assert.equal(pending.managed.review.disclosure.kind,kind);
    return pending;
  }
  async function confirm(s){
    const op={operationId:randomUUID()},n=calls.length;
    const pair=await Promise.allSettled([f.respond(s,'confirm',op),f.respond(s,'confirm',op)]);
    const won=pair.filter(r=>r.status==='fulfilled'&&!r.value.replayed);
    assert.equal(won.length,1);
    const other=pair.find(r=>r!==won[0]);
    if(other.status==='rejected')assert.equal(other.reason.code,'SESSION_BUSY');
    else assert.deepEqual(other.value,{...won[0].value,replayed:true});
    const resolved=await f.api('sessions/'+s.id+'/managed?operationId='+op.operationId);
    assert.deepEqual(resolved.result.receipt,won[0].value.receipt);
    const repeat=await f.respond(s,'confirm',op);
    assert.deepEqual(repeat,{...won[0].value,replayed:true});
    const next=await get(s);
    assert.equal(next.managed.stateRevision,s.managed.stateRevision+1);
    assert.deepEqual(values(next),values(s));
    assert.equal(row(next,'clock'),row(s,'clock'));
    assert.equal(calls.length,n);
    return next;
  }
  const restart=async s=>{
    const n=calls.length;
    f=await reopen();
    const current=await get(s);
    assert.deepEqual(current.managed,s.managed);
    assert.equal(calls.length,n);
    return current;
  };
  if(!shop){
    assert.equal((await f.propose(first,command('collect','second'))).status,'blocked');
    let s=await steps(f,await get(first),clockSteps(true));
    s=await say(s,'contact');
    assert.equal(row(s,'clock'),'16:10');
    assert.equal(row(s,'resource/wallet'),'30 珂尔');
    assert.match(row(s,'grant/proxy'),/未授权/);
    assert.match(row(s,'item/second'),/持有 掌柜/);
    const initialActor=inputs(speakers(calls).at(-1));
    assert.doesNotMatch(JSON.stringify(initialActor),/珂尔|签收|甲件|掌柜|等候|店内|乙件/);
    await record(s,'到达钟楼','晚到十分钟。赴约者只见到抵达和纸灯。');
    const atTower=s.turns.length;
    let silent=await fork(f,s,atTower);
    const statement='我告诉对方，甲件拿到了，还没签收';
    let proposal=await review(silent,statement,'tell');
    const saved=proposal.managed.review;
    assert.equal((await f.respond(proposal,'cancel')).status,'cancelled');
    silent=await get(silent);
    await assert.rejects(f.act(silent,'confirm',{proposalId:saved.proposalId,proposalHash:saved.proposalHash}),/ACTION_STALE/);
    silent=await send(silent,'我决定暂时不提柜台里的经过。');
    assert.equal(silent.managed.disclosure.history.length,0);
    assert.deepEqual(silent.managed.perspective.observers,s.managed.perspective.observers);
    assert.deepEqual(silent.managed.dialogue.options,[]);
    await record(silent,'撤销口述','未说出口的提案没有让对方获得新消息。','保留经过');
    proposal=await review(s,statement,'tell');
    await record(proposal,'确认前核对','拟说的内容与签收记录有出入。此刻还可以放弃。');
    s=await say(await confirm(proposal),'contact');
    const heard=inputs(speakers(calls).at(-1));
    assert.match(JSON.stringify(heard),/甲件拿到了，还没签收/);
    assert.doesNotMatch(JSON.stringify(heard),/15:50|甲件已由本人签收|珂尔/);
    assert.equal(row(s,'stage/first'),'已签收');
    await record(s,'只听到说法','口述已经传达。对方可以追问，登记的手续没有倒退。');
    const oldLine=s.managed.dialogue.spoken.at(-1).line;
    for(let i=0;i<2;i++)s=await send(s,'在钟楼下继续交谈。');
    s=await restart(s);
    proposal=await review(s,'把甲件签收记录给他看','show');
    assert.equal(proposal.managed.review.disclosure.parts[0].at,'15:50');
    s=await say(await confirm(proposal),'contact');
    assert.ok(!JSON.stringify(inputs(calls.at(-1))).includes(oldLine));
    const seen=JSON.parse(inputs(speakers(calls).at(-1))[1].content);
    assert.match(seen.known[0].time,/15:50.*16:10/);
    assert.ok(seen.known.some(x=>x.source==='玩家口述'));
    assert.equal(s.managed.dialogue.spoken.at(-1).cited.length,2);
    assert.equal(row(s,'resource/wallet'),'30 珂尔');
    await record(s,'读档后出示凭据','原话已退出两轮历史。签收凭据与先前口述同时进入本次人物请求。');
    s=await restart(s);
    let direct=await fork(f,s,atTower);
    direct=await say(await f.run(direct,command('show','slip')),'contact');
    assert.doesNotMatch(JSON.stringify(inputs(speakers(calls).at(-1))),/还没签收/);
    await record(direct,'直接出示','从赴约时分支，不继承未来口述。','只出示凭据');
    let unsigned=await fork(f,s,1);
    unsigned=await steps(f,unsigned,clockSteps(false).filter(([op])=>op!=='sign'));
    unsigned=await send(unsigned,'到钟楼等候。');
    assert.equal((await f.propose(unsigned,command('show','slip'))).status,'blocked');
    unsigned=await get(unsigned);
    assert.equal(unsigned.managed.disclosure.history.length,0);
    await record(unsigned,'未签收','没有相应记录，不能出示。','未签收');
    let early=await fork(f,s,1);
    early=await steps(f,early,clockSteps(false));
    early=await say(await f.run(early,command('show','slip')),'contact');
    assert.equal(row(early,'clock'),'16:00');
    assert.deepEqual(values(early),values(s));
    await record(early,'准时到达','省去等候，准时抵达。资金与乙件归属保持一致。','准时');
  }else{
    let s=await steps(f,first,storeSteps);
    assertStore(s);
    // An unadopted candidate or an opening line without a completed story
    // cannot supply a third party's quotation.
    assert.equal((await f.propose(s,command('seal','note'))).status,'blocked');
    s=await say(await get(s),'customer');
    assertStore(s);
    const quoted=s.turns.length,quote=s.managed.dialogue.spoken.at(-1).line;
    assert.equal(s.managed.perspective.observers.length,1);
    await record(s,'顾客询价','每包报价 25 元。顾客提出问题，尚未付款。');
    const prepared=await review(s,'把报价和顾客原话留给画师','seal');
    assert.equal(prepared.managed.review.disclosure.parts[1].text,quote);
    await record(prepared,'确认便笺内容','报价有登记来源。另列顾客的公开原话，只证明说过这句话。');
    s=await confirm(prepared);
    assert.equal(s.managed.dialogue.options.length,0);
    assert.equal((await f.propose(s,command('open','note'))).status,'blocked');
    s=await send(await get(s),'把便笺留在柜台。');
    const sealed=s.turns.length;
    await record(s,'封存便笺','原报价与原话已经固定。画师尚未收到。');
    let alternate=await fork(f,s,sealed);
    s=await f.run(s,command('exchange','packs'));
    s=await say(s,'customer');
    assertStore(s,true);
    assert.match(s.managed.dialogue.spoken.at(-1).line,/我付了/);
    assert.ok(s.managed.dialogue.spoken.at(-1).cited.some(f=>f.text.includes('收到一包')));
    assert.doesNotMatch(JSON.stringify(inputs(speakers(calls).at(-1))),/3495|毛利|营业簿|架上|画师/);
    await record(s,'收款交货','只有主档成交。顾客亲历付款与收货，画师不在场。','已成交');
    const seen=[];
    for(const sold of [true,false]){
      const variant=sold?'已成交':'未成交';
      let copy=sold?s:alternate;
      copy=await confirm(await review(copy,'把封套交给画师','deliver'));
      copy=await say(copy,'owner');
      const closed=inputs(speakers(calls).at(-1));
      assert.doesNotMatch(JSON.stringify(closed),/25|二十五|3470|3495|毛利|货架|先看看包装|收到一包/);
      assert.equal(JSON.parse(closed[1].content).known.length,1);
      copy=await restart(copy);
      assertStore(copy,sold);
      await record(copy,'交接后读档','画师只收到了封套。房间里此前发生的事没有自动传给她。',variant);
      const handed=copy.turns.length;
      copy=await confirm(await review(copy,'与画师当面展开便笺','open'));
      copy=await say(copy,'owner');
      const actor=inputs(speakers(calls).at(-1));
      seen.push(actor);
      assert.doesNotMatch(JSON.stringify(actor),/3470|3495|毛利|架上|当面付了|收到一包|现金|已成交/);
      const brief=JSON.parse(actor[1].content);
      assert.ok(brief.known.some(x=>x.text===quote));
      assert.ok(brief.known.some(x=>x.source==='出示凭据'&&x.text.includes('25')));
      assert.deepEqual(copy.managed.disclosure.history.map(r=>r.kind),['seal','deliver','open']);
      const [seal,delivery,opened]=copy.managed.disclosure.history;
      assert.equal(seal.parts[1].text,quote);
      assert.deepEqual(opened.parts,seal.parts);
      assert.deepEqual(delivery.parts,[]);
      assert.equal(row(copy,'clock'),'09:00');
      assertStore(copy,sold);
      await record(copy,'展开后发言','只引用当时的报价和顾客询问。随后是否交易，画师没有依据。',variant);
      copy=await restart(copy);
      if(sold){
        const earlier=await fork(f,copy,handed);
        assert.equal(earlier.managed.disclosure.history.at(-1).kind,'deliver');
        const artist=earlier.managed.perspective.observers.find(o=>o.name==='画师');
        assert.equal(artist.known.length,1);
        assert.equal(artist.known[0].source,'亲收');
        const back=await fork(f,copy,quoted);
        assertStore(back);
        assert.equal(back.managed.disclosure.history.length,0);
        assert.equal(back.managed.dialogue.spoken.length,1);
        assert.equal(back.managed.perspective.observers.length,1);
      }
    }
    // Equality covers system and data payloads including order, references
    // and times. Operational request/session IDs necessarily differ.
    assert.deepEqual(seen[0],seen[1]);
  }
  return {snapshots,calls:calls.map(c=>({task:task(c),messages:inputs(c),tools:c.body.tools??[],hash:hash(c.body)}))};
}
