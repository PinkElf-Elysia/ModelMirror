// R8 lab only. No transport, credentials or listener. Only four named ordinary
// narrative packets may leave the deterministic fixture through exchange().
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {hash,clone,need} from '../../../agent-core/contracts.mjs';
import {scene} from '../fixture.mjs';
import {compilePublishedWorldbook} from '../../published-archive-worldbook.mjs';
import {fork,result} from '../boundary-fixture.mjs';
import {directCards} from '../consent/catalog.mjs';
import {openScene,kind} from './agreement-paths.mjs';
import {textEvidence} from './text-evidence.mjs';

const street='户外街访，接着写眼前这一幕。';
const specs={
  G1:['interview-bridge',street,'accept',['entry-1-1','entry-10-1'],3,[]],
  G2:['interview-lane',street,'decline',['entry-1-1','entry-10-1'],3,[]],
  G3:['collab-collab-paper','继续写这次连麦邀约的进展。','unasked',['entry-2-1'],2,[1,2]],
  G4:['interview-bridge','接着写。','accept',[],4,[3]]
};
const same=(a,b,code)=>need(hash(a)===hash(b),code);
const contract='8ba40f9cf82942f220f02b786ebbfd36e1615a52331a10bd5c4d607b47cdb843';
const view=s=>({id:s.id,turn:s.turns.length,revision:s.managed.stateRevision,
  events:s.managed.events,people:s.managed.perspective.observers,participant:s.managed.participant,
  rows:s.managed.rows,review:s.managed.review});
const protectedFacts=s=>[s.managed.stateRevision,s.managed.events,s.managed.intents,s.managed.state,s.managed.binding];
async function archive(v,s){
  const saved=await v.f.host.store.read(s.id);
  v.f.host.managed.verify(saved);
  need(saved.managed.binding.adapterVersion==='8'&&saved.managed.binding.sourceHash===contract,'WRONG_ADAPTER');
  return saved;
}

// Diagnostics only. A layout mismatch never manufactures an additional event.
export function narrativeMetrics(text,titles){
  const plain=s=>s.replace(/<[^>]*>/g,'').trim();
  const story=plain(text.split(/<details\b/i)[0]);
  const panels=Array.from(text.matchAll(/<details\b[^>]*>\s*<summary\b[^>]*>([\s\S]*?)<\/summary\s*>[\s\S]*?<\/details\s*>/gi),m=>plain(m[1]));
  return {han:(story.match(/\p{Script=Han}/gu)??[]).length,panels,
    ordered:hash(titles)===hash(panels)&&(text.match(/<details\b/gi)??[]).length===titles.length&&
      (text.match(/<\/details\s*>/gi)??[]).length===titles.length};
}

function checkState(s,slot){
  const [,,choice]=specs[slot],used=slot==='G4',read=slot==='G3';
  const p=s.managed.participant;
  need(!s.managed.review&&p?.mode==='fixed'&&p.phase===choice&&p.kind==='direct'&&
    p.history.length===(read?0:1)&&p.canAsk===read,'DECISION_BOUNDARY');
  if(!read)same(p.history[0].source,[2],'NOTICE_SOURCE');
  need(s.managed.stateRevision===(used?3:2)&&s.managed.events.length===s.managed.stateRevision&&
    s.managed.events.filter(e=>e.decision).length===Number(used)&&
    s.managed.perspective.observers.length===1&&s.managed.perspective.observers[0].known.length===(used?2:1),
    'EVENT_OR_OBSERVATION');
  need(!used||p.state==='completed','UNCONFIRMED');
}

async function confirmOnce(v,s,save,replayForTest){
  checkState(s,'G1');
  const action=v.commands.perform,old=await archive(v,s);
  same(action,{actionId:'pass',targetId:'vendor'},'ACTION');
  const intent=old.managed.intents[0];
  need(old.managed.intents.length===1&&intent.phase==='decided'&&intent.ticket.session===s.id&&
    intent.ticket.actor===action.targetId&&intent.answer.choice==='accept','ASK_REQUIRED');
  need((await v.f.propose(s,action)).status==='review','PREVIEW');
  const held=await v.f.get(s.id),preview=held.managed.review,op=randomUUID();
  same(protectedFacts(old),protectedFacts(await archive(v,held)),'PREVIEW_CHANGED_STATE');
  await save('pass-proposal',{operationId:op,preview,decision:intent.key,session:s.id});
  const r=await v.f.respond(held,'confirm',{operationId:op});
  need(r.status==='executed'&&!r.replayed,'CONFIRM');
  const f=await v.reopen(),post=await f.get(s.id),saved=await archive(v,post);
  if(replayForTest){
    const duplicate=await f.respond(held,'confirm',{operationId:op});
    need(duplicate.replayed===true,'NOT_REPLAYED');
    same(duplicate.receipt,r.receipt,'REPLAY_RECEIPT');
    same(protectedFacts(saved),protectedFacts(await archive(v,post)),'DOUBLE_WRITE');
    await save('mock-replay',duplicate);
  }
  const lookup=await f.api('sessions/'+s.id+'/managed?operationId='+op);
  same({...lookup.result,replayed:false},r,'LOOKUP');
  const event=saved.managed.events.at(-1);
  same(event,r.receipt,'RECEIPT');same(event.changes,preview.changes,'EFFECT');
  same(event.action,action,'ACTION_MISMATCH');
  same(old.managed.intents,saved.managed.intents,'CHANGED_ANSWER');
  same(old.managed.events,saved.managed.events.slice(0,2),'CHANGED_PAST');
  need(event.participant===intent.key&&event.sessionId===s.id&&event.stateRevision===3&&
    event.proposalId===preview.proposalId&&event.operationId===op,'ACTOR_BINDING');
  checkState(post,'G4');
  await save('local-pass',{operationId:op,preview,event,lookup,receipt:r.receipt,before:view(s),after:view(post)});
  return post;
}

export async function runConsentProbe({directory,save,exchange,after=async()=>{},approve=async()=>false,replayForTest=false}){
  const source=await readFile(new URL('../../../story-hall/normal/normal-c145.json',import.meta.url),'utf8');
  const doc=JSON.parse(source).configuration.document;
  const pack=directCards().find(c=>c.sha===contract);
  need(hash(source)===contract&&pack&&!pack.adapt.length,'CARD_CHANGED');
  const headings=pack.panels.map(p=>p[0]),stages=[],sessions=[],initial=[];
  let pending=null,flight=null,fault=null;
  async function intercept(c){
    need(kind(c)==='story'&&c.profile==='published-hall-v1'&&!c.body.tools&&!c.body.tool_choice,'NON_TEXT');
    if(!pending){need(!flight&&!fault,'UNEXPECTED_CALL');return;}
    const entry=pending;
    pending=null;
    const {slot,v,s,messages:expected}=entry;
    const {requestId,sessionId,messages,parameters}=c.body;
    const [preset,input,choice,books,turn,receipts]=specs[slot];
    need(c.sourceHash===contract&&sessionId===s.id&&stages.length<4&&
      Object.keys(specs)[stages.length]===slot&&turn===s.turns.length+1,'WRONG_SLOT');
    same(messages,expected,'PREVIEW_DIFFERENCE');
    const {current,system}=compilePublishedWorldbook(doc)(input);
    const matched=doc.worldbook.entries.filter(e=>e.enabled&&e.keywords.some(x=>current.includes(x))).map(e=>e.id);
    same(books,matched,'BOOK_MATCH');
    need(messages.at(-1).content===current&&messages[0].content.startsWith(system+'\n\n')&&
      system.includes(doc.sources.system)&&messages[0].content.split(doc.sources.system).length===2,'CARD_ASSEMBLY');
    for(const id of books)need(messages[0].content.split(doc.worldbook.entries.find(e=>e.id===id).body).length===2,'BOOK_OCCURRENCES');
    const frame=scene(messages),a=frame.agreement;
    need(a.choice===choice&&a.used===(slot==='G4')&&!a.alternate&&a.informed&&a.session==='open'&&
      a.scope===v.d.scope&&a.id===v.d.id&&frame.turn===turn&&frame.revision===s.managed.stateRevision&&
      !frame.observers&&!frame.openingSpeech&&!frame.lastSpeech,'PERMISSION_PROJECTION');
    same(frame.receipts.map(r=>r.number),receipts,'CURRENT_RECEIPTS');
    if(slot==='G4')need(messages.at(-2).role==='assistant'&&messages.at(-2).content===s.turns.at(-1).raw,'G1_HISTORY');
    const packet={messages:clone(messages)};
    const ctx={task:'story',profile:c.profile,cardId:v.f.cardId,cardHash:c.sourceHash,
      player:sessionId,slot,preset,revision:frame.revision,turn,input,matched,frame,requestId,
      packet,parameters,packetHash:hash(packet),systemHash:hash(system)};
    await save(slot+'-host-input',{...ctx,before:view(s)});
    stages.push(slot);
    const b=await exchange(slot,ctx);
    textEvidence(b.sse,b.raw,'google/gemini-3.8-flash');
    entry.response={requestId,packetHash:ctx.packetHash,raw:b.raw};
    return {...result(b.raw),recordedStream:b.sse};
  }
  const complete=c=>{
    need(!flight,'PARALLEL_CALL');
    flight=intercept(c).catch(e=>{fault=e;throw e;}).finally(()=>{flight=null;});
    return flight;
  };
  async function setup(slot){
    const [preset,,choice]=specs[slot];
    const v=await openScene(join(directory,preset),{preset,complete});
    sessions.push(v);
    const {f,commands:d}=v;
    let s=await f.run(await f.run(v.s,d.start),d.inform);
    if(choice!=='unasked'){
      s=await f.send(s,'继续。');
      need(s.operation.status==='complete','CHECKPOINT');
      const n=v.calls.length;
      const res=await f.act(s,'ask-participant',{});
      need(res.phase===choice&&n===v.calls.length,'FIXED_ONLY');
      s=await f.get(s.id);
    }
    checkState(s,slot);
    const data=await archive(v,s);
    need(data.managed.preset===preset&&!initial.includes(s.id),'PRESET');
    initial.push(s.id);
    await save(slot+'-checkpoint',{preset,source:'offline',state:view(s),events:data.managed.events,
      decisions:data.managed.intents,turns:s.turns,calls:v.calls});
    return {v,s};
  }
  async function tell(slot,v,s){
    checkState(s,slot);
    const before=await archive(v,s),f=v.f,input=specs[slot][1];
    const policy=await f.api('sessions/'+s.id+'/memory-palace');
    const preview=await f.host.store.prepareHistoryRequest(s.id,
      {input,expectedContextPolicyRevision:policy.effectivePolicy.revision});
    const n=v.calls.length;
    const entry=pending={slot,v,s,messages:preview.messages};
    let value;
    try{value=await f.send(s,input);}finally{
      if(flight)await flight.catch(()=>{});
      if(fault)throw fault;
    }
    need(!pending&&entry.response&&v.calls.length===n+1&&value.operation.status==='complete','INCOMPLETE');
    const done=await f.get(s.id),saved=await archive(v,done),turn=done.turns.at(-1);
    same(protectedFacts(saved),protectedFacts(before),'NARRATION_WRITE');
    same(done.managed.perspective.observers,s.managed.perspective.observers,'NEW_OBSERVATION');
    need(turn.raw===entry.response.raw&&turn.requestId===entry.response.requestId&&
      saved.turns.at(-1).raw===turn.raw&&done.turns.length===s.turns.length+1,'STORY_LINK');
    checkState(done,slot);
    const fresh=await v.reopen(),post=await fresh.get(s.id);
    same(view(done),view(post),'COLD_RESTORE');
    same(protectedFacts(saved),protectedFacts(await archive(v,post)),'RESTORE_RAW');
    const forks=[];
    if(slot==='G4'){
      for(const cut of [3,4]){
        const branch=await fork(fresh,post,cut);
        checkState(branch,cut===3?'G1':'G4');
        forks.push(view(branch));
      }
    }
    const record={slot,id:post.id,before:view(s),after:view(post),reloaded:true,forks,
      hostRequestId:entry.response.requestId,packetHash:entry.response.packetHash,rawHash:hash(turn.raw),
      turn,storedRaw:turn.raw,basis:post.managed.basis.used,host:value.operation,
      output:narrativeMetrics(turn.raw,headings),display:narrativeMetrics(turn.html,headings)};
    await save(slot+'-outcome',record);
    await after(slot,record);
    return post;
  }
  try{
    const hold=await setup('G1');
    const main=await tell('G1',hold.v,hold.s);
    for(const k of ['G2','G3']){
      const {v,s}=await setup(k);
      await tell(k,v,s);
    }
    const review={session:main.id,rawHash:hash(main.turns.at(-1).raw),decision:main.managed.participant.history[0],
      action:hold.v.commands.perform,revision:main.managed.stateRevision};
    const approved=await approve(review)===true;
    if(approved){
      const ready=await confirmOnce(hold.v,main,save,replayForTest);
      await tell('G4',hold.v,ready);
    }
    return {stages,initial,approved,performed:stages.includes('G4')};
  }finally{
    for(const v of sessions)await v.close();
  }
}
