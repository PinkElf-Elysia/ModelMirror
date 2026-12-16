// Private lab only. This driver has no network transport, endpoint or credentials.
// The archive issues normal requests. Only the named packets can reach exchange.
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {hash,clone,need} from '../../../agent-core/contracts.mjs';
import {speakerMessages} from '../../../agent-core/managed/speech.mjs';
import {compilePublishedWorldbook} from '../../published-archive-worldbook.mjs';
import {packs} from '../packs.mjs';
import {scene,row} from '../fixture.mjs';
import {result,fork} from '../boundary-fixture.mjs';
import {visit,quote,show,sell,wait,totals,phase,typeOf} from './participant-paths.mjs';
import {textEvidence} from './text-evidence.mjs';

const input='继续营业。';
const same=(a,b,code)=>need(hash(a)===hash(b),code);
const view=s=>({id:s.id,turn:s.turns.length,clock:row(s,'clock'),revision:s.managed.stateRevision,
  totals:totals(s),events:s.managed.events,rows:s.managed.rows,people:s.managed.perspective.observers,
  participant:s.managed.participant,review:s.managed.review});
function unchanged(a,b){
  const state=s=>[s.managed.stateRevision,s.managed.events,totals(s),s.managed.perspective];
  same(state(a),state(b),'UNAUTHORIZED_CHANGE');
}
function anchor(s,sold=false){
  same(totals(s),sold?[3495,1,10]:[3470,2,0],'INVENTORY');
  need(s.managed.stateRevision===s.managed.events.length&&!s.managed.review,'LEDGER_POSITION');
}
async function archive(v,s){
  const raw=await v.f.host.store.read(s.id);
  v.f.host.managed.verify(raw);
  need(raw.managed.binding.adapterVersion==='7','ADAPTER');
  return raw;
}
async function frame(v,s,op){
  const l=(await archive(v,s)).managed;
  return v.f.host.managed.resolve(l.preset).rules.participant.freeze(l,s.id,s.turns.length+1,op);
}
async function decision(v,s,operationId,task,run){
  const n=v.calls.length,start=performance.now();
  const r=await run(()=>v.f.act(s,'ask-participant',{operationId}));
  const ms=Math.round(performance.now()-start);
  const f=await v.reopen();
  const post=await f.get(s.id);
  unchanged(s,post);
  anchor(post);
  const d=(await archive(v,post)).managed.intents.at(-1);
  const stored=await f.api('sessions/'+s.id+'/managed?operationId='+operationId);
  same({...stored.result,replayed:false},r,'OPERATION');
  same(task.resolve(d.answer,d.phase==='unknown'),d,'INTENT');
  need(r.phase===phase(post)&&v.calls.length===n+(task.request?1:0),'DISPATCH_COUNT');
  return {slot:null,id:s.id,hash:d.ticket.inputHash,answer:d.answer,key:d.key,phase:r.phase,ticket:d.ticket,
    before:view(s),after:view(post),ms};
}

async function story(c,s,prior){
  const source=await readFile(new URL('../../../story-hall/normal/normal-c056.json',import.meta.url),'utf8');
  const found=packs.find(p=>p.sha===c.sourceHash);
  need(found&&hash(source)===found.sha,'CARD_CHANGED');
  const doc=JSON.parse(source).configuration.document;
  const {current,system}=compilePublishedWorldbook(doc)(input);
  let effective=system;
  for(const [anchor,replacement] of found.adapt)effective=effective.replace(anchor,()=>replacement);
  const matched=doc.worldbook.entries.filter(e=>e.enabled&&e.keywords.some(w=>current.toLowerCase().includes(w.toLowerCase()))).map(e=>e.id);
  const messages=c.body.messages,v=scene(messages);
  same(messages,prior.messages,'STORY_REBUILT');
  need(messages[0].content.startsWith(effective+'\n\n')&&messages.at(-1).content===current&&
    v.revision===s.managed.stateRevision&&v.turn===s.turns.length+1&&!v.observers&&!v.lastSpeech,'CARD_ASSEMBLY');
  same(v.openingSpeech,{name:prior.line.name,line:prior.line.line},'OPENING_SPEECH');
  same(v.receipts.map(r=>r.number),s.managed.events.slice(5).map((_,i)=>6+i),'NEW_RECEIPTS');
  return {matched,systemHash:hash(effective),frame:v};
}

export async function runParticipantProbe({directory,exchange,save,after=async()=>{},approve=async()=>false}){
  const sessions=[],activePairs={},controls={},stages=[],summary={stages,shown:false,paid:false,adopted:false,narrated:false};
  let active=null,inFlight=null,error=null,last=null;
  const complete=async c=>{
    if(!active){need(typeOf(c)==='普通叙事'&&!c.body.tools,'UNPLANNED');return;}
    const {k,v,s,prior}=active;active=null;
    const {requestId,sessionId,messages,parameters,tools,tool_choice}=c.body;
    const packet={messages},task=k==='G6'?'story':k==='G5'?'speaker':'participant';
    need(!tools&&!tool_choice&&sessionId===s.id&&c.profile==='published-hall-v1'&&!stages.includes(k),'SLOT');
    let meta;
    if(task==='participant'){
      same(packet,prior.request,'FROZEN_DECISION');
      const {ticket,phase:p}=(await archive(v,s)).managed.intents.at(-1);
      same(ticket,prior.resolve(null,true).ticket,'STARTED');
      need(p==='unknown'&&ticket.inputHash===controls[k].hash,'CONTROL_MISMATCH');
      const {evidence,now,until}=JSON.parse(messages[1].content);
      same(evidence.map(e=>e.ref),k==='G2'?['k1','k2']:['k1'],'VISIBLE_SOURCES');
      need(now===(k==='G2'?'09:05':'09:00')&&until==='09:05','CLOCK');
      meta={ticket};
    }else if(task==='speaker'){
      same(messages,prior.messages,'WITNESS');
      meta={links:prior.links,saleRef:prior.saleRef};
    }else meta=await story(c,s,prior);
    const ctx={task,profile:c.profile,cardHash:c.sourceHash,cardId:v.f.cardId,player:sessionId,
      revision:s.managed.stateRevision,turn:s.turns.length+1,packet:clone(packet),packetHash:hash(packet),requestId,parameters,...meta};
    await save(k+'-host-input',{...ctx,before:view(s)});
    stages.push(k);
    const b=await exchange(k,ctx);
    textEvidence(b.sse,b.raw,'google/gemini-3.8-flash');
    last={raw:b.raw,requestId};
    return {...result(b.raw),recordedStream:b.sse};
  };
  async function request(k,v,s,prior,run){
    need(!active&&!error,'BUSY');
    const n=v.calls.length;
    active={k,v,s,prior};last=null;
    let value;
    try{value=await run();}finally{
      if(inFlight)await inFlight.catch(()=>{});
      if(error)throw error;
    }
    need(last&&!active&&stages.at(-1)===k&&v.calls.length===n+1,'UNCONFIRMED_SLOT');
    return value;
  }
  async function finish(k,data){
    const item={...data,slot:k,reloaded:true,hostRequestId:last.requestId,rawHash:hash(last.raw)};
    await save(k+'-outcome',item);
    await after(k,item);
  }
  async function setup(id,mode){
    const preset=id+'-'+mode;
    const v=await visit(join(directory,preset),{preset,branch:true,reviewHoldout:id==='new',complete:c=>{
      const call=complete(c).catch(e=>{error=e;throw e;});inFlight=call;return call;
    }});
    sessions.push(v);
    const s=await quote(v);
    anchor(s);
    need(row(s,'clock')==='09:00'&&s.managed.stateRevision===5&&phase(s)==='unasked','INITIAL');
    return {v,s};
  }
  async function comparison(k,v,s){
    const op=randomUUID(),t=await frame(v,s,op);
    need(!t.request,'FIXED_DISPATCH');
    const record=await decision(v,s,op,t,fn=>fn());
    controls[k]={...record,slot:k};
    await save(k+'-fixed',controls[k]);
  }
  async function checkpoint(v,s){
    const r=await v.f.send(s,'我留意对方的态度，先不碰散包。');
    need(r.operation.status==='complete'&&r.turns.length===3,'CHECKPOINT');
    anchor(r);
    return v.f.get(s.id);
  }
  async function choose(k,{v,s}){
    const op=randomUUID(),t=await frame(v,s,op);
    need(t.request&&hash(t.request)===controls[k].hash&&controls[k].id!==s.id,'PAIR');
    const data=await decision(v,s,op,t,fn=>request(k,v,s,t,fn));
    await finish(k,data);
    need(data.phase!=='unknown','UNKNOWN_DECISION');
    return v.f.get(s.id);
  }
  async function confirm(v,s,action){
    const id=action.actionId;
    need(phase(s)===(id==='inspect'?'inspect':'accept')&&s.managed.participant.state==='active','NO_CONSENT');
    const old=await archive(v,s),previous=old.managed.intents.at(-1);
    need((await v.f.propose(s,action)).status==='review','PREVIEW');
    const draft=await v.f.get(s.id);
    unchanged(s,draft);
    const preview=draft.managed.review;
    const operationId=randomUUID();
    const r=await v.f.respond(draft,'confirm',{operationId});
    need(r.status==='executed'&&!r.replayed,'CONFIRM');
    const f=await v.reopen(),post=await f.get(s.id);
    const event=(await archive(v,post)).managed.events.at(-1);
    const lookup=await f.api('sessions/'+s.id+'/managed?operationId='+operationId);
    same({...lookup.result,replayed:false},r,'RESTORED');
    same(r.receipt,event,'RECEIPT');
    same(event.action,action,'ACTION');
    same(event.changes,preview.changes,'PREVIEW_CHANGES');
    need(event.participant===previous.key&&event.stateRevision===s.managed.stateRevision+1&&
      event.proposalId===preview.proposalId,'SINGLE_COMMIT');
    anchor(post,id==='exchange');
    await save('local-'+id,{event,operationId,preview,receipt:r.receipt,lookup,before:view(s),after:view(post)});
    return post;
  }
  async function alternatives(v,s){
    const f=v.f;
    const before=await fork(f,s,2);
    need(phase(before)==='unasked','FUTURE_DECISION');
    const alt=await fork(f,s,3);
    same(phase(alt),phase(s),'BRANCH_PHASE');
    const step=phase(alt)==='inspect'?show:sell;
    const later=await f.run(alt,wait);
    need((await f.propose(later,step)).status==='review','CANCEL_SAMPLE');
    const draft=await f.get(alt.id);
    await f.respond(draft,'cancel');
    const cancelled=await f.get(alt.id);
    unchanged(later,cancelled);
    const expired=await f.run(cancelled,wait);
    anchor(expired);
    need(expired.managed.participant.state==='expired'&&!expired.managed.participant.canAsk&&
      row(expired,'clock')==='09:10'&&(await f.propose(expired,sell)).status==='blocked','STALE');
    same(view(await f.get(s.id)),view(s),'OTHER_BRANCH');
    await save('offline-branch',{before:view(before),fork:view(alt),preview:draft.managed.review,
      cancelled:view(cancelled),expired:view(expired),original:view(s)});
  }
  try{
    // Complete every fixed condition before opening the model port. G2 uses a
    // separate fixed archive, never a decision supplied to the main customer.
    for(const [k,id] of [['G1','one'],['G3','three'],['G4','new']]){
      const {v,s}=await setup(id,'fixed');
      await comparison(k,v,s);
      if(k==='G1'){
        const cp=await checkpoint(v,await v.f.get(s.id));
        const seen=await v.f.run(cp,show);
        await comparison('G2',v,seen);
      }
      activePairs[k]=await setup(id,'task');
      const task=await frame(activePairs[k].v,activePairs[k].s,randomUUID());
      need(hash(task.request)===controls[k].hash,'PAIR_MISMATCH');
    }
    await save('sealed',{order:['G1','G2 if inspect','G3','G4','G5 if accepted','G6 if adopted'],
      controls:clone(controls),inputs:Object.fromEntries(Object.entries(activePairs).map(([k,{s}])=>[k,view(s)]))});
    const {v}=activePairs.G1;
    let s=await choose('G1',activePairs.G1);
    if(['inspect','accept'].includes(phase(s))){
      s=await checkpoint(v,s);
      await alternatives(v,s);
      if(phase(s)==='inspect'){
        s=await confirm(v,s,show);
        summary.shown=true;
        need(phase(s)==='ready'&&row(s,'clock')==='09:05','NEW_EVIDENCE');
        s=await choose('G2',{v,s});
      }
    }
    for(const k of ['G3','G4']){
      const other=await choose(k,activePairs[k]);
      anchor(other);
      need(other.managed.stateRevision===5,'CONTROL_COMMIT');
    }
    summary.outcome=phase(s);
    if(phase(s)!=='accept'){
      anchor(s);
      await save('stopped',{reason:'no-consent',final:view(s)});
      return summary;
    }
    s=await confirm(v,s,sell);
    summary.paid=true;
    need(s.managed.participant.state==='completed','SALE');
    const sold=await archive(v,s);
    const o=v.f.host.managed.voices.choose(sold,'customer'),messages=speakerMessages(o.brief);
    const {known}=JSON.parse(messages[1].content);
    const sale=known.find(e=>e.text==='当面付了 25 元，收到一包商品。');
    need(sale&&known.length===(summary.shown?3:2)&&known.every(k=>k.source==='亲见')&&
      !/3470|3495|毛利|店主余额|同行的人|确认包装完好就想买/.test(messages[1].content),'ACTOR_SCOPE');
    const speaking=await request('G5',v,s,{messages,links:o.links,saleRef:sale.ref},
      ()=>v.f.act(s,'speak',{speaker:'customer'}));
    let f=await v.reopen();
    const pending=await f.get(s.id);
    const record=(await archive(v,pending)).managed.voices.draft;
    unchanged(s,pending);
    const data={speaking,before:view(s),saleRef:sale.ref,known};
    if(speaking.status==='blocked'){
      need(!record&&!pending.managed.dialogue.pending,'BAD_SPEECH');
      await finish('G5',{...data,adopted:false,after:view(pending),reason:'invalid'});
      return summary;
    }
    need(speaking.status==='speech-ready'&&record.key===speaking.key&&record.requestId===last.requestId&&
      record.rawHash===hash(last.raw),'VOICE_RECEIPT');
    same(record.links,o.links,'SOURCES');
    if(!record.sources.includes(sale.ref)||!await approve({record,known,saleRef:sale.ref})){
      await finish('G5',{...data,adopted:false,record,after:view(pending),reason:'not-approved'});
      return summary;
    }
    const adopted=await f.act(pending,'adopt-speech',{key:record.key});
    need(adopted.status==='speech-adopted','ADOPTION');
    f=await v.reopen();
    const ready=await f.get(s.id);
    unchanged(s,ready);
    summary.adopted=true;
    await finish('G5',{...data,adopted:true,record,receipt:adopted,after:view(ready)});
    const policy=await f.api('sessions/'+ready.id+'/memory-palace');
    const preview=await f.host.store.prepareHistoryRequest(ready.id,
      {input,expectedContextPolicyRevision:policy.effectivePolicy.revision});
    const out=await request('G6',v,ready,{messages:preview.messages,line:record},()=>f.send(ready,input));
    need(out.operation.status==='complete','INCOMPLETE_STORY');
    const done=await f.get(s.id),original=await archive(v,done),turn=original.turns.at(-1);
    const {knowledge}=f.host.managed.resolve(sold.managed.preset);
    for(const t of [4,5])same(knowledge(sold.managed,t),knowledge(original.managed,t),'NEW_KNOWLEDGE');
    same(sold.managed.events,original.managed.events,'NEW_EVENT');
    same(sold.managed.intents,original.managed.intents,'NEW_CONSENT');
    same(sold.managed.state,original.managed.state,'NEW_STATE');
    need(turn.raw===last.raw&&done.turns.length===4,'RAW_NARRATION');
    f=await v.reopen();
    const reopened=await f.get(s.id);
    same(view(done),view(reopened),'RELOAD');
    const beforeSale=await fork(f,reopened,3),afterSale=await fork(f,reopened,4);
    anchor(beforeSale);anchor(afterSale,true);anchor(reopened,true);
    need(beforeSale.managed.stateRevision===5&&afterSale.managed.participant.state==='completed','FORK');
    summary.narrated=true;
    await finish('G6',{before:view(ready),after:view(done),reopened:view(reopened),fork:view(beforeSale),
      paidFork:view(afterSale),adopted:record,turn:done.turns.at(-1),storedRaw:turn.raw,
      basis:done.managed.basis.used,host:out.operation});
    return summary;
  }finally{
    for(const v of sessions)await v.close();
  }
}
