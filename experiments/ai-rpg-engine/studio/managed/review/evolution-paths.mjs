// HTTP-level walkthrough for both assertions and the local review. Never uses
// a provider, a saved credential or a precomputed world-state transition.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash} from '../../../agent-core/contracts.mjs';
import {steps,plugins,clockSteps,storeSteps,adopt,fork} from '../boundary-fixture.mjs';
import {scene,command,row} from '../fixture.mjs';
import {capture} from './evolution-controls.mjs';

const facts=s=>{
  const m=s.managed;
  return {rows:m.rows,events:m.events,spoken:m.dialogue.spoken,people:m.perspective.observers,
    actions:m.actions.map(a=>[a.actionId,a.targetId,a.label,a.reason??null])};
};
const common=s=>{
  const {events,spoken,people}=facts(s);
  return {events,spoken,people,rows:s.managed.rows.filter(r=>!r.key?.startsWith('cutoff/')&&r.key!=='stage/option')};
};
const now=s=>row(s,'clock');
const ms=start=>Math.round((performance.now()-start)*100)/100;
const show=({label,changes})=>({label,changes});
const eligible=(s,action)=>s.managed.actions.find(x=>x.actionId===action)?.changes!==undefined;

function entitled(s,shop,sold=false){
  if(shop){
    for(const [key,v] of Object.entries(sold?{till:3495,shelf:1,margin:10}:{till:3470,shelf:2,margin:0}))
      assert.equal(row(s,'resource/'+key),v+(key==='shelf'?' 包':' 元'));
  }else{
    assert.equal(row(s,'resource/wallet'),'30 珂尔');
    assert.match(row(s,'stage/second'),/留柜/);
    assert.equal(eligible(s,'collect'),false);
  }
}

export async function walkthrough(directory,shop,mode){
  const start=performance.now();
  const ctx=await capture(join(directory,(shop?'shop':'tower')+'-'+mode),shop);
  const {calls}=ctx,snapshots=[],pairs=[];
  let f=ctx.f,previous=0;
  const get=s=>f.get(s.id);
  const read=async s=>(await f.host.store.read(s.id)).managed;
  const save=async(s,id,title,note,more={})=>{
    const raw=await f.host.store.read(s.id),m=s.managed;
    const costs=calls.slice(previous);
    const story=costs.findLast(c=>c.task==='story'),actor=costs.findLast(c=>c.task==='speaker');
    assert.equal(raw.managed.binding.adapterVersion,'6');
    assert.equal(m.stateRevision,m.events.length);
    const request=story?scene(story.input.messages):null;
    if(story){
      assert.equal(request.revision,m.stateRevision);
      assert.equal(Object.hasOwn(request,'observers'),false);
      assert.equal(raw.turns.at(-1).raw,story.output);
      if(actor)assert.equal(request.openingSpeech.line,m.dialogue.spoken.at(-1).line);
    }
    const frame={id,title,note,time:now(s),turn:s.turns.length,revision:m.stateRevision,from:previous,to:calls.length,
      ...facts(s),reasons:m.perspective.reasons,review:m.review&&show(m.review),opportunity:m.evolution.opportunity,
      request,story:story?.output,actor:actor&&JSON.parse(actor.input.messages[1].content),...more};
    snapshots.push(frame);
    previous=calls.length;
    return s;
  };
  const send=async(s,withSpeaker=false)=>{
    const count=calls.length;
    const next=await f.send(withSpeaker?await adopt(f,s):s,'按刚才的经过继续。');
    assert.equal(next.operation.status,'complete',next.operation.error);
    assert.deepEqual(calls.slice(count).map(c=>c.task),withSpeaker?['speaker','story']:['story']);
    if(withSpeaker)assert.doesNotMatch(JSON.stringify(calls[count].input),/现金|毛利|3470|3495|余额|乙件|珂尔|今天就想|尽快离开/);
    return get(next);
  };
  async function preview(s,action){
    const p=await f.propose(s,action);
    assert.equal(p.status,'review');
    const draft=await get(s);
    assert.deepEqual(facts(draft),facts(s));
    return draft;
  }
  async function confirm(draft){
    const operation={operationId:randomUUID()},out=await f.respond(draft,'confirm',operation);
    assert.equal(out.status,'executed');
    assert.deepEqual(out.receipt.changes,draft.managed.review.changes);
    assert.equal((await f.respond(draft,'confirm',operation)).replayed,true);
    const after=await get(draft);
    assert.equal(after.managed.stateRevision,draft.managed.stateRevision+1);
    return after;
  }
  const modeIndex=shop?['b','a'].indexOf(mode):['b','c','a'].indexOf(mode);
  const timed=mode!=='a';
  const wait=shop?command('wait','quote'):command('wait','counter');
  const travel=command('travel','meeting'),cross=shop?wait:travel;
  const event=shop?command('exchange','packs'):command('register','trial');
  const end=shop?'09:05':'16:00';
  const late=shop?'09:10':'16:10';
  const intent=shop?'确认当面成交':'登记本场试灯';
  async function ask(s,goal){
    const count=calls.length,managed=await read(s);
    const {rules}=f.host.managed.resolve(managed.preset);
    const op={operationId:randomUUID(),goal};
    const frame=rules.opportunity.freeze({id:s.id,state:managed.state,stateRevision:managed.stateRevision,binding:managed.binding},
      managed.events,s.turns.length+1,op.operationId,goal);
    const started=performance.now();
    const choice=await f.act(s,'explore',op);
    const elapsed=ms(started),draft=await get(s);
    const d=(await read(draft)).decision;
    assert.equal(d.ticket.inputHash,hash(frame.request));
    assert.equal(d.ticket.stamp,frame.ticket.stamp);
    assert.deepEqual(facts(s),facts(draft));
    const c=mode==='c'&&goal!=='skip';
    assert.deepEqual(calls.slice(count).map(x=>x.task),c?['director']:[]);
    if(c)assert.deepEqual(calls.at(-1).input,frame.request);
    const input=JSON.parse(frame.request.messages[1].content);
    assert.doesNotMatch(JSON.stringify(input),/乙件|甲件|画师|现金|签收|寄修|余额|钟楼赴约者/);
    assert.equal(choice.status,d.answer.choice?'review':'none');
    return {draft,source:{input,hash:d.ticket.inputHash,answer:d.answer,ms:elapsed,dispatched:c}};
  }
  try{
    let s=await f.provision(await f.create(),modeIndex);
    assert.equal(s.managed.evolution.mode,mode);
    s=await plugins(f,s,['history-window','branch-save']);
    s=await f.send(s,s.managed.opening);
    assert.equal(s.operation.status,'complete');
    let rejected;
    if(!shop){
      const refused=await f.propose(s,command('collect','second'));
      assert.equal(refused.status,'blocked');
      rejected=refused.reason;
      s=await get(s);
    }
    await save(s,'start','开局',s.managed.evolution.description,{rejected});
    s=await steps(f,s,shop?storeSteps:clockSteps(false).slice(0,3));
    assert.equal(calls.length,1);
    entitled(s,shop);
    s=await send(s);
    await save(s,'checkpoint',shop?'报价，留存档':'签收，留存档',shop?'尚未收款或交货。':'甲件在手，乙件仍由掌柜保管。');
    const check=common(s);
    const checkpoint=s.turns.length;
    s=await f.run(s,wait);
    assert.equal(now(s),end);
    if(shop)assert.ok(eligible(s,'exchange'));
    await save(s,'at','等到截止时刻',shop?'这张报价此刻仍有效。':'还在柜台，登记册尚未关闭。');
    const draft=await preview(s,cross);
    const expiry=draft.managed.review.changes.find(x=>x.expiry);
    assert.equal(!!expiry,timed);
    await save(draft,'preview','先看后果',timed?'预览列出即将失去的资格，尚未生效。':'未设截止，同一动作只推进原有进度。');
    await f.respond(draft,'cancel');
    const backed=await get(s);
    assert.deepEqual(facts(s),facts(backed));
    s=await confirm(await preview(backed,cross));
    assert.equal(now(s),late);
    assert.equal(eligible(s,event.actionId),!timed);
    entitled(s,shop);
    const atLate=facts(s);
    const extra={expiry:expiry?.expiry,receipt:(await read(s)).events.at(-1)};
    await save(s,'late',shop?'再次等候':'抵达钟楼',timed?'取消后重做，时间和截止在同一张回执生效。':'取消后重做，仍可按原规则办理。',extra);
    const attempted=await f.propose(s,intent);
    assert.equal(attempted.status,timed?'blocked':'review');
    s=await get(s);
    const trace={rejected:attempted.reason,intent,trace:attempted.trace};
    await save(s,'attempt',shop?'试着成交':'试着登记本场',timed?'文字提议同样受截止限制。':'提议进入预览，此刻尚未结算。',trace);
    if(!timed){
      s=await confirm(s);
      await save(s,'accepted',shop?'确认成交':'确认登记','无截止对照组允许办理，只记一次。');
    }else if(!shop){
      const {draft,source}=await ask(s,'balance');
      await save(draft,'choice','查看机会','选择前后账目、时间和在场见闻完全相同。',{source});
      s=await confirm(draft);
      assert.equal(now(s),late);
      assert.equal(s.managed.evolution.opportunity.used,false);
      assert.ok(s.managed.perspective.reasons.some(r=>r.comparison?.includes('不可比较')));
      await save(s,'accepted','采纳机会','只开放后续行动，尚未使用。');
      s=await confirm(await preview(s,command('take',source.answer.choice)));
      assert.equal(s.managed.evolution.opportunity.used,true);
      assert.equal(now(s),mode==='b'?'16:15':'16:20');
      await save(s,'done','另行确认办理','完成后仍保留迟到记录，本场依然截止。');
    }
    entitled(s,shop,shop&&!timed);
    s=await send(s,true);
    if(timed&&!shop){
      const report=scene(calls.at(-1).input.messages);
      assert.ok(report.reasons.some(r=>r.comparison?.includes('不可比较')));
      assert.doesNotMatch(JSON.stringify(calls.at(-2).input),/不可比较|若省去/);
    }
    await save(s,'voice','采用原话后续写','只采纳当事人的发言。旁白不增减权益。');
    const count=calls.length;
    f=await ctx.reopen();
    const restored=await get(s);
    assert.deepEqual(facts(restored),facts(s));
    assert.deepEqual(restored.managed.evolution,s.managed.evolution);
    assert.equal(calls.length,count);
    await save(restored,'reload','重开存档','重新启动存储服务，从原事件重建，没有重新发起任务。');
    const branch=async()=>{
      const b=await fork(f,restored,checkpoint);
      assert.deepEqual(common(b),check);
      assert.equal(b.managed.evolution.opportunity,null);
      return b;
    };
    const reset=await branch();
    await save(reset,'fork','回到第二回合','从截止前分支，后来的发言和见闻没有带回来。');
    let early=await f.run(reset,shop?wait:travel);
    assert.equal(now(early),end);
    early=await confirm(await preview(early,event));
    entitled(early,shop,shop);
    assert.equal(now(early),end);
    assert.equal(early.managed.evolution.opportunity,null);
    early=await send(early,true);
    await save(early,'early',shop?'有效期内成交':'直接到场登记','恰好到点仍能办理。原档保留原有结果。');
    assert.deepEqual(facts(await get(s)),facts(restored));
    const mainCount=calls.length,mainMs=ms(start);
    if(timed&&!shop){
      // Each pair has its own descendant of the signed save. No redraws.
      for(const goal of ['desk','slot','any','balance','skip']){
        const from=calls.length;
        const before=await steps(f,await branch(),clockSteps(true).slice(3));
        assert.deepEqual(facts(before),atLate);
        const {draft,source}=await ask(before,goal);
        let opened=null,after=draft;
        if(source.answer.choice){
          const grant=await confirm(draft);
          assert.equal(now(grant),late);
          opened=facts(grant);
          after=await confirm(await preview(grant,command('take',source.answer.choice)));
          assert.equal(after.managed.evolution.opportunity.used,true);
        }
        entitled(after,false);
        pairs.push({goal,from,to:calls.length,...source,opened,after:facts(after),time:now(after)});
      }
    }
    return {shop,mode,check,atLate,snapshots,pairs,calls,mainCount,mainMs,ms:ms(start)};
  }finally{await ctx.close();}
}

export function compare(paths){
  const [a,b,c,open,limit]=paths;
  assert.deepEqual(a.check,b.check);
  assert.deepEqual(open.check,limit.check);
  assert.deepEqual(b.check,c.check);
  assert.deepEqual(b.atLate,c.atLate);
  for(const x of paths){
    const main=x.calls.slice(0,x.mainCount);
    assert.equal(main.filter(k=>k.task==='director').length,Number(x.mode==='c'));
    assert.equal(main.filter(k=>k.task==='story').length,4);
    assert.equal(main.filter(k=>k.task==='speaker').length,2);
    assert.ok(x.calls.every(k=>k.receipt.retries===0));
  }
  assert.equal(b.pairs.length,5);
  const pairs=b.pairs.map((fixed,i)=>{
    const trial=c.pairs[i];
    assert.equal(fixed.goal,trial.goal);
    assert.deepEqual(fixed.input,trial.input);
    assert.equal(fixed.hash,trial.hash);
    const tie=fixed.answer.choice===trial.answer.choice;
    if(tie){
      assert.deepEqual(fixed.opened,trial.opened);
      assert.deepEqual(fixed.after,trial.after);
    }
    assert.ok(!fixed.dispatched&&trial.dispatched===(fixed.goal!=='skip'));
    return {goal:fixed.goal,tie};
  });
  assert.deepEqual(pairs.filter(p=>p.tie).map(p=>p.goal),['desk','slot','skip']);
  return pairs;
}

export async function study(directory){
  const paths=[];
  for(const mode of ['a','b','c'])paths.push(await walkthrough(directory,false,mode));
  for(const mode of ['a','b'])paths.push(await walkthrough(directory,true,mode));
  return {paths,pairs:compare(paths)};
}
