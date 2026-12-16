// Local review only. The host stays in simulation mode. A one-shot test
// driver may supply authenticated responses for the six named text packets.
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {hash,clone,need} from '../../../agent-core/contracts.mjs';
import {directorInstruction} from '../../../agent-core/managed/opportunity.mjs';
import {readStructuredObject} from '../../../agent-core/managed/structured-output.mjs';
import {speakerMessages,witnessInstruction} from '../../../agent-core/managed/speech.mjs';
import {compilePublishedWorldbook} from '../../published-archive-worldbook.mjs';
import {packs} from '../packs.mjs';
import {command,scene,row} from '../fixture.mjs';
import {steps,clockSteps,result,fork,plugins} from '../boundary-fixture.mjs';
import {textEvidence} from './text-evidence.mjs';
import {capture} from './evolution-controls.mjs';

const goals=['desk','slot','any','balance'];
const input='按刚才的经过继续。';
const same=(a,b,code)=>need(hash(a)===hash(b),code);
const world=s=>({revision:s.managed.stateRevision,events:s.managed.events,rows:s.managed.rows,
  people:s.managed.perspective.observers,disclosure:s.managed.disclosure.history});
const view=s=>({id:s.id,turn:s.turns.length,...world(s),opportunity:s.managed.evolution.opportunity,
  spoken:s.managed.dialogue.spoken,review:s.managed.review});
const stable=(s,t)=>same(world(s),world(t),'WORLD_CHANGE');
function anchor(s,clock,revision){
  same(['resource/wallet','stage/first','stage/second','clock'].map(k=>row(s,k)),
    ['30 珂尔','已签收','留柜保管',clock],'ARCHIVE_FACT');
  need(s.managed.stateRevision===revision&&s.managed.events.length===revision&&
    /未授权/.test(row(s,'grant/proxy'))&&/已截止/.test(row(s,'stage/trial')),'WORLD_REVISION');
}

// A valid abstention is different from an unusable response. An invalid
// conflicting-goal reply never becomes permission to pick another branch.
export function continuation(records){
  const [first,second,,conflict]=records;
  if(conflict.phase==='review')return conflict;
  if(conflict.phase!=='none')return null;
  if(second.phase==='review'&&second.answer.choice==='slot')return second;
  if(first.phase==='review'&&first.answer.choice==='desk')return first;
  return null;
}

async function narrative(c,prior,choice){
  const source=await readFile(new URL('../../../story-hall/normal/normal-c051.json',import.meta.url),'utf8');
  const found=packs.find(p=>p.sha===c.sourceHash);
  need(found&&hash(source)===found.sha,'CARD_CHANGED');
  const doc=JSON.parse(source).configuration.document;
  const {current,system}=compilePublishedWorldbook(doc)(input);
  let effective=system;
  for(const [anchor,replacement] of found.adapt)effective=effective.replace(anchor,()=>replacement);
  const matched=doc.worldbook.entries.filter(e=>e.enabled&&e.keywords.some(w=>current.toLowerCase().includes(w.toLowerCase()))).map(e=>e.id);
  const messages=c.body.messages,v=scene(messages);
  same(messages,prior.messages,'PREVIEW_CHANGED');
  need(messages.length===6&&messages[0].content.startsWith(effective+'\n\n')&&messages.at(-1).content===current&&
    current===input&&v.revision===7&&v.turn===3&&!v.observers&&!v.lastSpeech,'CARD_ASSEMBLY');
  same(v.openingSpeech,{name:prior.line.name,line:prior.line.line},'OPENING_SPEECH');
  same(v.receipts.map(r=>r.number),[4,5,6,7],'FOUR_RECEIPTS');
  return {matched,systemHash:hash(effective),choice,frame:v};
}

export const runEvolutionProbe=options=>probe(options,null);

// Only for a separately selected sample in an isolated copy. Never insert a
// recovered choice into the ordered comparison or dispatch its director again.
export function resumeEvolutionProbe(options,checkpoint){
  need(checkpoint?.picked?.phase==='review','NO_PENDING_PROPOSAL');
  return probe(options,clone(checkpoint));
}

async function probe({directory,exchange,save,after=async()=>{}},checkpoint){
  const first=checkpoint?5:1;
  const next=k=>k==='G'+(stages.length+first)&&stages.length+first<=6;
  const stages=[],decisions=[],sessions=[],account=[];
  let f,active=null,problem=null,inFlight=null,initial=0,picked=null,lastReply;
  async function accept(c){
    try{
      if(!active){
        need(!checkpoint&&!c.body.tools&&initial<4&&c.body.messages.at(-1).role==='user'&&
          c.body.messages[0].content.includes('【宿主已核准的本轮资料】'),'UNPLANNED_REQUEST');
        initial++;
        return;
      }
      const {k,s,prior}=active;
      active=null;
      const {requestId,sessionId,messages,parameters,tools,tool_choice}=c.body;
      const packet={messages};
      need(!tools&&!tool_choice&&sessionId===s.id&&c.profile==='published-hall-v1'&&
        next(k)&&s.turns.length===2,'SLOT_SCOPE');
      const task=k==='G6'?'story':k==='G5'?'speaker':'director';
      let meta;
      if(task==='director'){
        need(messages[0].content===directorInstruction,'DIRECTOR_ROLE');
        same(packet,prior.request,'DIRECTOR_SCOPE');
        meta={ticket:prior.ticket};
      }else if(task==='speaker'){
        need(messages[0].content===witnessInstruction,'ACTOR_ROLE');
        same(messages,prior.messages,'ACTOR_SCOPE');
        meta={choice:picked.answer.choice,links:prior.links};
      }else meta=await narrative(c,prior,picked.answer.choice);
      const ctx={task,profile:c.profile,cardHash:c.sourceHash,cardId:f.cardId,player:sessionId,
        revision:s.managed.stateRevision,turn:3,packet:clone(packet),packetHash:hash(packet),requestId,parameters,...meta};
      stages.push(k);
      await save(k+'-host-input',{...ctx,before:view(s)});
      const b=await exchange(k,ctx);
      textEvidence(b.sse,b.raw,'google/gemini-3.8-flash');
      lastReply={raw:b.raw,requestId};
      return {...result(b.raw),recordedStream:b.sse};
    }catch(e){problem=e;throw e;}
  }
  const ctx=await capture(directory,false,c=>{
    const p=accept(c);inFlight=p;
    return p;
  });
  f=ctx.f;
  const get=s=>f.get(s.id);
  async function read(s){
    const raw=await f.host.store.read(s.id);
    f.host.managed.verify(raw);
    need(raw.managed.binding.adapterVersion==='6','ADAPTER_DRIFT');
    return raw;
  }
  async function request(k,s,prior,run){
    const n=ctx.calls.length;
    need(!active&&!problem&&next(k),'SEQUENCE');
    active={k,s,prior};
    lastReply=null;
    let value;
    try{value=await run();}finally{
      // The director can time out before the private bridge has finished.
      // Collect that receipt, but never adopt a late reply or reissue it.
      if(inFlight)await inFlight.catch(()=>{});
      if(problem)throw problem;
    }
    need(!active&&lastReply&&stages.at(-1)===k&&ctx.calls.length===n+1,'UNCONFIRMED_SLOT');
    return value;
  }
  async function complete(k,data){
    const entry={...data,reloaded:true,hostRequestId:lastReply.requestId,rawHash:hash(lastReply.raw)};
    await save(k+'-outcome',entry);
    await after(k,entry);
  }
  async function setup(index){
    let s=await plugins(f,await f.provision(await f.create(),index),['history-window','branch-save']);
    need(s.managed.evolution.mode===(index?'c':'b'),'MODE');
    for(const text of [s.managed.opening,input]){
      const sent=await f.send(s,text);
      if(problem)throw problem;
      need(sent.operation.status==='complete','LOCAL_HISTORY');
      s=await get(s);
      if(s.turns.length===1)s=await steps(f,s,clockSteps(true).slice(0,3));
    }
    need(s.turns.length===2&&row(s,'clock')==='15:50'&&s.managed.stateRevision===3,'CHECKPOINT');
    return s;
  }
  async function atTower(base){
    // Branches keep the past but start without plugin permissions.
    // Re-enable the same history window and branch tool as on the parent.
    const copy=await plugins(f,await fork(f,await get(base),2),['history-window','branch-save']);
    const late=await steps(f,copy,clockSteps(true).slice(3));
    anchor(late,'16:10',5);
    need(!late.managed.review&&!late.managed.dialogue.pending&&late.managed.evolution.opportunity.phase==='available','MISSING_OFFER');
    return late;
  }
  async function compare(s,goal,k){
    const raw=await read(s),ledger=raw.managed;
    const operationId=randomUUID(),{rules}=f.host.managed.resolve(ledger.preset);
    const frame=rules.opportunity.freeze({id:s.id,state:ledger.state,stateRevision:5,binding:ledger.binding},
      ledger.events,3,operationId,goal);
    const doc=JSON.parse(frame.request.messages[1].content);
    const before=ctx.calls.length,start=performance.now();
    const run=()=>f.act(s,'explore',{operationId,goal});
    need(frame.dispatch===!!k,'SLOT_POLICY');
    const res=k?await request(k,s,frame,run):await run();
    const ms=Math.round((performance.now()-start)*100)/100;
    const out=await get(s),saved=await read(out),d=saved.managed.decision;
    stable(s,out);
    same(raw.managed.state,saved.managed.state,'SELECTOR_WROTE_STATE');
    same(frame.ticket,d.ticket,'TICKET');
    need(ctx.calls.length===before+Number(!!k)&&['review','none','invalid'].includes(d.phase)&&res.status===d.phase,'CHOICE_RESULT');
    if(d.phase==='review')need(out.managed.review?.proposalId===operationId,'DRAFT_BINDING');
    else need(!out.managed.review,'UNEXPECTED_OFFER');
    if(k){
      let parsed;
      try{parsed=rules.opportunity.validateChoice(frame,readStructuredObject(lastReply.raw));}
      catch{need(d.phase==='invalid','INVALID_REPLY_ACCEPTED');}
      if(parsed)need(d.phase!=='invalid'&&hash(d.answer)===hash(parsed),'ANSWER_CHANGED');
    }else same(d.answer,frame.fixed,'PROGRAM_DRIFT');
    return {slot:k,goal,id:s.id,phase:d.phase,answer:d.answer,ms,hash:d.ticket.inputHash,input:doc,
      ticket:d.ticket,review:out.managed.review,result:res,before:view(s),after:view(out)};
  }
  async function grant(s,id,action){
    const prior=await read(s),preview=s.managed.review;
    const r=await f.respond(s);
    need(r.status==='executed'&&!r.replayed&&preview,'CONFIRM');
    const post=await get(s),e=(await read(post)).managed.events.at(-1);
    same(e.action,command(action,id),'ACTION');
    same(e.changes,preview.changes,'PREVIEW');
    same(r.receipt.changes,e.changes,'RECEIPT');
    need(prior.managed.events.length+1===e.stateRevision&&e.proposalId===preview.proposalId,'REPEAT');
    const record={preview,receipt:r.receipt,event:e,before:view(s),after:view(post)};
    account.push(record);
    await save('local-'+action,record);
    return post;
  }
  async function comparison(){
    const b=await setup(0),c=await setup(1);
    need(initial===4&&ctx.calls.length===4,'LOCAL_ONLY');
    const bases=[b,c].map(view);
    const decline=[];
    for(const base of [b,c]){
      const d=await compare(await atTower(base),'skip',null);
      need(d.phase==='none','DECLINE');
      decline.push(d);
    }
    await save('local-setup',{bases,decline,simulated:ctx.calls.slice(0,4)});
    for(const [i,goal] of goals.entries()){
      const k='G'+(i+1);
      const fixed=await compare(await atTower(b),goal,null);
      const s=await atTower(c);
      same(fixed.before.rows,s.managed.rows,'PAIR_STATE');
      same(fixed.before.events,s.managed.events,'PAIR_EVENTS');
      same(fixed.before.people,s.managed.perspective.observers,'PAIR_WITNESS');
      same(fixed.before.spoken,s.managed.dialogue.spoken,'PAIR_SPEECH');
      await save(k+'-fixed',fixed);
      const selected=await compare(s,goal,k);
      need(fixed.hash===selected.hash&&selected.id!==fixed.id&&!sessions.includes(selected.id),'PAIR_BINDING');
      sessions.push(selected.id);
      decisions.push(selected);
      await complete(k,{...selected,fixed});
    }
    picked=continuation(decisions);
    return c;
  }

  async function restore({base,picked:prior,host,raw,sse}){
    need(prior.answer?.choice&&goals.indexOf(prior.goal)>=0&&
      prior.slot==='G'+(goals.indexOf(prior.goal)+1)&&prior.reloaded,'RESUME_SAMPLE');
    const parent=await get(base),s=await get(prior);
    const saved=await read(s),ledger=saved.managed;
    need(saved.provenance?.parentId===parent.id&&saved.provenance.turn===2&&
      parent.turns.length===2&&s.turns.length===2&&s.managed.evolution.mode==='c'&&
      ledger.decision?.phase==='review'&&s.managed.review&&!s.managed.dialogue.pending,'RESUME_STATE');
    // A branch file alone does not contain the plugin grants. Reject an
    // incomplete copy before either local confirmation can change its world.
    const policy=await f.host.store.memoryAuthorizations(s.id);
    need(policy.history.enabled&&!policy.summary.enabled&&!policy.memory.enabled,'RESUME_CONTEXT');
    same(view(parent),base,'RESUME_PARENT');
    same(view(s),prior.after,'RESUME_CHECKPOINT');
    anchor(s,'16:10',5);
    const {rules}=f.host.managed.resolve(ledger.preset);
    const frame=rules.opportunity.freeze({id:s.id,state:ledger.state,stateRevision:ledger.stateRevision,
      binding:ledger.binding},ledger.events,3,prior.ticket.operationId,prior.goal);
    need(frame.dispatch&&host.task==='director'&&host.player===s.id&&host.cardId===f.cardId&&
      host.turn===3&&host.revision===5&&host.requestId===prior.hostRequestId&&
      host.packetHash===prior.hash&&prior.hash===frame.ticket.inputHash&&hash(raw)===prior.rawHash,'RESUME_BINDING');
    same(host.before,prior.before,'RESUME_BEFORE');
    same(host.packet,frame.request,'RESUME_PACKET');
    same(host.ticket,frame.ticket,'RESUME_TICKET');
    same(prior.ticket,frame.ticket,'RESUME_TICKET');
    same(ledger.decision.ticket,frame.ticket,'RESUME_TICKET');
    textEvidence(sse,raw,'google/gemini-3.8-flash');
    const parsed=rules.opportunity.validateChoice(frame,readStructuredObject(raw));
    same(parsed,prior.answer,'RESUME_ANSWER');
    same(parsed,ledger.decision.answer,'RESUME_ANSWER');
    same(s.managed.review,prior.review,'RESUME_PROPOSAL');
    need(ctx.calls.length===0,'RESUME_DISPATCH');
    decisions.push(prior);
    picked=prior;
    return parent;
  }

  try{
    const c=checkpoint?await restore(checkpoint):await comparison();
    const summary={stages,choice:picked?.answer.choice??null,slot:picked?.slot??null,
      player:picked?.id??null,localConfirmations:0,adopted:false,narrated:false};
    await save('selection',{...summary,stages:[...stages],goals:checkpoint?[picked.goal]:goals,
      ...(checkpoint?{source:'isolated-pending-copy'}:{}),
      decisions:decisions.map(({slot,id,answer,phase,hash})=>({slot,id,answer,phase,hash}))});
    if(!picked)return summary;
    const id=summary.choice;
    let s=await get(picked);
    same(view(s),picked.after,'UNTOUCHED_PROPOSAL');
    const prior=(await read(s)).managed;
    same(prior.decision.ticket,picked.ticket,'STALE_TICKET');
    same(prior.review.proposal.action,command('open',id),'NOT_RESERVED');
    s=await grant(s,id,'open');
    anchor(s,'16:10',6);
    need(s.managed.evolution.opportunity.used===false,'OPENED_ONLY');
    need((await f.propose(s,command('take',id))).status==='review','FOLLOW_PREVIEW');
    const draft=await get(s);
    stable(s,draft);
    s=await grant(draft,id,'take');
    anchor(s,id==='slot'?'16:20':'16:15',7);
    need(s.managed.evolution.opportunity.used===true&&ctx.calls.length===(checkpoint?0:8),'LOCAL_ONLY_EXECUTION');
    summary.localConfirmations=account.length;
    for(const item of decisions)if(item!==picked)same(view(await get(item)),item.after,'OTHER_BRANCH');
    const saved=await read(s);
    const o=f.host.managed.voices.choose(saved,'contact');
    const messages=speakerMessages(o.brief);
    const {known}=JSON.parse(messages[1].content);
    need(known.length===4&&known.every(k=>k.source==='亲见')&&
      !/余额|珂尔|签收|乙件|掌柜|柜台|尽快离开|不可比较/.test(messages[1].content),'PRIVATE_INFORMATION');
    const speaking=await request('G5',s,{messages,links:o.links},()=>f.act(s,'speak',{speaker:'contact'}));
    const pending=await get(s);
    const record=(await read(pending)).managed.voices.draft;
    stable(s,pending);
    if(speaking.status==='blocked'){
      need(!record&&!pending.managed.dialogue.pending,'INVALID_SPEECH');
      await complete('G5',{speaking,before:view(s),after:view(pending),adopted:false});
      return summary;
    }
    need(speaking.status==='speech-ready'&&record.key===speaking.key&&record.requestId===lastReply.requestId&&
      record.rawHash===hash(lastReply.raw),'ACTOR_RECEIPT');
    same(record.links,o.links,'CITATIONS');
    const adopted=await f.act(pending,'adopt-speech',{key:speaking.key});
    need(adopted.status==='speech-adopted','ADOPTION');
    const ready=await get(s);
    stable(s,ready);
    summary.adopted=true;
    await complete('G5',{speaking,adopted:true,record,receipt:adopted,before:view(s),after:view(ready)});
    const policy=await f.api('sessions/'+ready.id+'/memory-palace');
    const prepared=await f.host.store.prepareHistoryRequest(ready.id,
      {input,expectedContextPolicyRevision:policy.effectivePolicy.revision});
    const sent=await request('G6',ready,{messages:prepared.messages,line:record},()=>f.send(ready,input));
    need(sent.operation.status==='complete','NARRATIVE_NOT_COMPLETED');
    const done=await get(s),original=await read(done);
    const turn=original.turns.at(-1);
    // At the turn boundary the current observations become recalled
    // observations. Check both ordered views at identical cuts on both ledgers.
    const {knowledge}=f.host.managed.resolve(saved.managed.preset);
    for(const t of [3,4])same(knowledge(saved.managed,t),knowledge(original.managed,t),'CHANGED_KNOWLEDGE');
    same(knowledge(original.managed,3).observers,world(ready).people,'ACTOR_T3');
    same(knowledge(original.managed,4).observers,world(done).people,'ACTOR_T4');
    same(saved.managed.events,original.managed.events,'ADDED_EVENT');
    same(saved.managed.state,original.managed.state,'STORY_ACTION');
    same({...world(ready),people:knowledge(saved.managed,4).observers},world(done),'PERSISTENT_WORLD');
    need(turn.raw===lastReply.raw&&turn.memoryPolicy.requestHash===hash(prepared.messages)&&
      done.managed.basis.used.requestHash===turn.memoryPolicy.requestHash&&done.turns.length===3,'NARRATIVE_REPLAY');
    same(original.managed.voices.lines.at(-1),record,'ADOPTED_LINE');
    const count=ctx.calls.length;
    f=await ctx.reopen();
    const reopened=await get(done),persisted=await read(reopened);
    same(view(done),view(reopened),'REOPEN_VIEW');
    same(original.managed,persisted.managed,'REOPEN_WORLD');
    same(turn.raw,persisted.turns.at(-1).raw,'REOPEN_NARRATION');
    const nextPolicy=await f.api('sessions/'+s.id+'/memory-palace');
    const next=await f.host.store.prepareHistoryRequest(s.id,
      {input,expectedContextPolicyRevision:nextPolicy.effectivePolicy.revision});
    const frame=scene(next.messages);
    need(frame.turn===4&&frame.revision===7&&!frame.receipts.length&&!frame.openingSpeech,'NEXT_TURN');
    const alternate=await fork(f,reopened,2);
    same(world(alternate),world(c),'EARLIER_BRANCH');
    need(!alternate.managed.evolution.opportunity&&!alternate.managed.dialogue.spoken.length,'FUTURE_LEAK');
    for(const item of decisions)if(item!==picked)same(view(await get(item)),item.after,'OTHER_BRANCH');
    need(count===(checkpoint?2:10)&&ctx.calls.length===count,'EXTRA_REQUEST');
    summary.narrated=true;
    await save('next-not-dispatched',{input:next.messages,hash:hash(next.messages),frame});
    await complete('G6',{before:view(ready),after:view(done),reopened:view(reopened),fork:view(alternate),
      adopted:record,turn:done.turns.at(-1),basis:done.managed.basis.used,storedRaw:turn.raw,host:sent.operation});
    return summary;
  }finally{
    try{if(inFlight)await inFlight.catch(()=>{});}finally{await ctx.close();}
  }
}
