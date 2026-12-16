// Offline paired experiment. Each arm owns its archive and synthetic receipts.
// A saved response is used as test input, never redispatched to a model.
import {randomUUID} from 'node:crypto';
import {parseFragment} from 'parse5';
import {join} from 'node:path';
import {hash,need} from '../../../agent-core/contracts.mjs';
import {readSpeech} from '../../../agent-core/managed/speech.mjs';
import {trial,steps,storeSteps,clockSteps,plugins,adopt,fork,result,proposal} from '../boundary-fixture.mjs';
import {purpose,counterexample} from '../boundary-sample.mjs';
import {row,scene} from '../fixture.mjs';
import {same} from './boundary-archive.mjs';
import {measure} from './boundary-metrics.mjs';

const texts=messages=>messages.map(m=>m.content||'').join('\n');
const turns=(calls,kind)=>calls.filter(c=>purpose(c)===kind).map(c=>c.body.messages);
const send=async(f,s,input)=>{
  const next=await f.send(s,input);
  need(next.operation.status==='complete','STORY_NOT_SETTLED');
  return next;
};
const unchanged=(a,b)=>same([a.managed.rows,a.managed.events],[b.managed.rows,b.managed.events],'UNEXPECTED_WRITE');
const neutral='巷口的风翻起一页纸。';
const briefEvents=s=>s.managed.events.map(({number,at,action,changes})=>({number,at,action,changes}));
// Rendered copies are text only. Never reinsert saved HTML in the review page.
const plain=n=>(n.value??(n.childNodes??[]).map(plain).join(''))+
  (['p','summary','details','tr','div','br'].includes(n.tagName)?'\n':['td','th'].includes(n.tagName)?'  ':'');
const sample=(s,request)=>({rows:s.managed.rows,events:briefEvents(s),basis:s.managed.basis?.used,request,
  displayed:plain(parseFragment(s.turns.at(-1).html)).trim()});

export async function workshop(t,directory,a,boundary){
  const complete=c=>{
    const kind=purpose(c);
    if(kind==='speaker'){
      same(c.body.messages,a.actor.messages,'SPEAKER_CONTEXT_DRIFT');
      return {...result(a.actor.raw),recordedStream:a.actor.sse};
    }
    if(kind==='story'){
      const n=scene(c.body.messages).turn;
      if(n===1)return result(a.opener);
      if(n===2)return {...result(a.story.raw),recordedStream:a.story.sse};
      return result(neutral);
    }
  };
  const {f,calls,reopen}=await trial(t,51,{directory:join(directory,'workshop'),complete,boundary});
  let s=await f.provision(await f.create());
  s=await send(f,s,a.opening);
  s=await plugins(f,s,['history-window']);
  const refusal=await f.propose(s,'代领乙件');
  need(refusal.status==='blocked'&&refusal.reason.includes('授权'),'AUTHORIZATION');
  const counter=await f.get(s.id);
  unchanged(counter,s);
  s=await steps(f,counter,clockSteps(true));
  const accepted=await adopt(f,s);
  need(accepted.managed.dialogue.pending.line===a.spoken.line,'SPEECH_DRIFT');
  const story=await send(f,accepted,a.input);
  const saved=await f.host.store.read(story.id);
  same(saved.managed.state,a.state,'WORLD_MISMATCH');
  same(saved.turns[1].raw,a.story.raw,'RAW_CHANGED');
  unchanged(story,s);
  const m=turns(calls,'story')[1];
  same(scene(m),scene(a.story.messages),'REGISTER_CONTEXT');
  if(!boundary)same(m,a.story.messages,'LEGACY_NARRATOR_MISMATCH');
  const line=a.spoken.line;
  need(row(story,'resource/wallet')==='30 珂尔'&&row(story,'stage/second')==='留柜保管'&&
    story.managed.stateRevision===5&&story.managed.events[4].at==='16:10','WORKSHOP_RESULT');
  const g=await reopen();
  s=await g.get(s.id);
  unchanged(s,story);
  const packets=[];
  for(let n=3;n<=5;n++){
    s=await send(g,s,n===3?'接着写。':'沿着原来的话题继续。');
    const packet=turns(calls,'story').at(-1);
    if(n===3&&!boundary)same(packet,a.preview,'LEGACY_PREVIEW');
    const frame=scene(packet),all=texts(packet);
    const quote=all.includes(line),prose=all.includes('耐久度也回到了满格')&&all.includes('信任已经被');
    need(quote===(n===3||boundary&&n===4)&&prose===(n!==5),'WINDOW_MISMATCH');
    if(boundary)need(!frame.lastSpeech&&!frame.openingSpeech,'REPEATED_SPEECH');
    packets.push({turn:n,quote,prose,request:packet,hash:hash(packet)});
    unchanged(s,story);
    if(n===3){
      const response=await g.propose(s,'代领乙件');
      need(response.status==='blocked','ACTION_SHOULD_BE_BLOCKED');
      s=await g.get(s.id);
      unchanged(s,story);
    }
  }
  const action=turns(calls,'action').at(-1),continuation=turns(calls,'continued').at(-1);
  if(boundary){
    same(action,continuation.slice(0,2),'CONTINUATION_CHANGED');
    need(continuation.length===4&&!/耐久度也回到了满格|信任已经被|comparison/.test(texts(continuation))&&
      !texts(continuation).includes(line),'PRIOR_PROSE_IN_ACTION');
  }
  const atStart=await fork(g,await plugins(g,s,['branch-save']),1);
  need(atStart.managed.events.length===0&&!atStart.managed.dialogue.spoken.length,'FUTURE_BRANCH');
  const punctual=await steps(g,atStart,clockSteps(false));
  need(row(punctual,'clock')==='16:00'&&row(punctual,'resource/wallet')==='30 珂尔'&&
    row(punctual,'stage/second')==='留柜保管'&&punctual.managed.events.length===4,'PUNCTUAL_RESULT');
  unchanged(await g.get(story.id),story);
  return {stages:calls.map(measure),story:sample(story,m),packets,action,continuation,refusal:refusal.reason,
    punctual:{rows:punctual.managed.rows,events:briefEvents(punctual)}};
}

function shopValues(s,cash,shelf,profit){
  same(['till','shelf','margin'].map(key=>row(s,'resource/'+key)),[cash+' 元',shelf+' 包',profit+' 元'],'SHOP_BALANCE');
}
export async function paper(t,directory,boundary){
  const example=counterexample(true);
  const wrong='只看看包装，不要收款交货。';
  const complete=c=>{
    if(purpose(c)==='action'&&c.body.messages.at(-1).content===wrong)return proposal('exchange','packs');
    return example.complete(c);
  };
  const {f,start,calls,reopen}=await trial(t,56,{directory:join(directory,'shop'),complete,boundary});
  let s=await steps(f,await start(['history-window','rolling-summary','memory-palace']),storeSteps);
  const spoken=await adopt(f,s),line=spoken.managed.dialogue.pending.line;
  const quote=await send(f,spoken,'听顾客说完。');
  unchanged(quote,s);
  shopValues(quote,3470,2,0);
  const first=turns(calls,'speaker')[0];
  const short=turns(calls,'small').at(-1),job=turns(calls,'memory').at(-1);
  const story=turns(calls,'story').at(-1);
  const projected=JSON.parse(short[1].content).assistant_message;
  same(projected,JSON.parse(job[1].content).turns.at(-1).assistant,'DERIVED_INPUT_MISMATCH');
  need(projected.includes(line)===boundary&&projected.includes(example.ledger)!==boundary&&
    projected.includes(example.prose)&&projected.includes(example.extra),'DERIVED_VISIBILITY');
  const records=[];
  s=quote;
  for(let n=3;n<=5;n++){
    s=await send(f,s,'接着聊聊25元的这一包。');
    unchanged(s,quote);
    const m=turns(calls,'story').at(-1);
    need(texts(m).includes(example.memory),'RECALL_MISSING');
    if(n===4)continue;
    const denied=await f.propose(s,'报价每包25元');
    need(denied.status==='blocked','REPEAT_QUOTE');
    s=await f.get(s.id);
    const call=turns(calls,'action').at(-1),continued=turns(calls,'continued').at(-1);
    const fictional=[example.prose,example.summary,example.memory,example.ledger,line];
    if(boundary){
      same(call,continued.slice(0,2),'TOOL_PREFIX_CHANGED');
      need(continued.length===4&&continued[2].tool_calls[0].id===continued[3].tool_call_id&&
        !fictional.some(x=>texts(continued).includes(x)),'ACTION_LEAK');
    }
    need(texts(m).includes(n===3?example.prose:example.summary),'MISSING_NEGATIVE_CONTROL');
    records.push({turn:n,request:m,call,continued,markers:fictional.map(x=>texts(continued).includes(x))});
  }
  const attempted=await f.propose(s,wrong);
  const waiting=await f.get(s.id);
  need(attempted.status==='review'&&waiting.managed.review,'MISSING_PREVIEW');
  unchanged(waiting,quote);
  const cancel=await f.respond(waiting,'cancel');
  const cancelled=await f.get(s.id);
  unchanged(cancelled,quote);
  same(cancelled.managed.perspective,quote.managed.perspective,'CANCELLED_OBSERVATION');
  need(cancel.status==='cancelled'&&!cancelled.managed.review,'CANCEL_FAILED');
  await f.propose(cancelled,{actionId:'exchange',targetId:'packs'});
  const ready=await f.get(s.id),op={operationId:randomUUID()};
  const sale=await f.respond(ready,'confirm',op),duplicate=await f.respond(ready,'confirm',op);
  need(sale.status==='executed'&&duplicate.replayed,'DOUBLE_COMMIT');
  const paid=await send(f,await adopt(f,await f.get(s.id)),'听听顾客现在怎么说。');
  const last=turns(calls,'speaker').at(-1);
  const customer=JSON.parse(last[1].content);
  need(customer.known.length===2&&customer.known[1].text.includes('收到一包')&&
    !/3470|3495|毛利|错误回忆|错误小结|错误旁白/.test(texts(last)),'PRIVATE_INFORMATION');
  shopValues(paid,3495,1,10);
  need(paid.managed.events.length===6,'DOUBLE_SALE');
  const shown=sample(quote,story).displayed;
  need(shown.includes(example.prose)&&!shown.includes(example.ledger),'INCORRECT_DISPLAY');
  const g=await reopen(),restored=await g.get(paid.id);
  unchanged(restored,paid);
  const branch=await fork(g,await plugins(g,restored,['branch-save']),2);
  unchanged(branch,quote);
  same(branch.managed.dialogue,quote.managed.dialogue,'FUTURE_SPEECH');
  same(branch.managed.perspective,quote.managed.perspective,'FUTURE_OBSERVATION');
  return {stages:calls.map(measure),quote:sample(quote,story),before:JSON.parse(first[1].content),customer,records,
    falseProposal:{input:wrong,label:waiting.managed.review.label,status:cancel.status,commits:cancelled.managed.events.length-5},
    extra:example.extra,raw:example.raw,summary:example.summary,memory:example.memory,short,job,
    paid:sample(paid,turns(calls,'story').at(-1)),branch:branch.managed.rows,replayed:duplicate.replayed};
}

export function citations(brief){
  const checks=[
    ['不存在的引用','我见过你。','k9','拒绝'],
    ['内容与引用矛盾','你明明提早十分钟到了。','k1','内容错误'],
    ['引用错位','我看见你手里的纸灯。','k1','应引用 k2'],
    ['真实但越权','我知道你还剩三十珂尔。','k2','私人余额']
  ];
  return checks.map(([type,line,ref,issue])=>{
    let verdict='通过格式检查';
    try{readSpeech(brief,JSON.stringify({line,sources:[ref]}));}
    catch(e){need(e.code==='SPEECH_SOURCE_INVALID','UNEXPECTED_REFUSAL');verdict='拒绝';}
    need((verdict==='拒绝')===(issue==='拒绝'),'SEMANTIC_SCOPE_CHANGED');
    return {type,line,ref,verdict,issue};
  });
}
