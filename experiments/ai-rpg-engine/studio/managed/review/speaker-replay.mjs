// Read an operator-provided R2 archive, never its credentials or live runner.
// Only the old text came from a provider. Every R3 request ends at simulatedControl.
import {mkdtemp,readFile,realpath,writeFile} from 'node:fs/promises';
import {isAbsolute,join,relative} from 'node:path';
import {hash,need} from '../../../agent-core/contracts.mjs';
import {speakerBrief,speakerMessages,speakerInstruction} from '../../../agent-core/managed/speech.mjs';
import {openFixture,scene} from '../fixture.mjs';
import {simulatedControl} from '../simulation.mjs';
import {packs} from '../packs.mjs';
import {textEvidence} from './text-evidence.mjs';

const [src,dest]=process.argv.slice(2);
need(src&&dest&&isAbsolute(src)&&isAbsolute(dest),'REPLAY_PATHS');
const input=await realpath(src),output=await realpath(dest);
const distance=relative(input,output);
need(isAbsolute(distance)||distance==='..'||/^\.\.[/\\]/.test(distance),'SEPARATE_REPLAY_OUTPUT');
const read=file=>readFile(join(input,file),'utf8');
const json=async name=>JSON.parse(await read(name+'.json'));
const equal=(a,b,code)=>need(hash(a)===hash(b),code);
const size=messages=>Buffer.byteLength(JSON.stringify(messages));
const report=await json('result');
need(report.mode==='real'&&report.calls.map(c=>c.slot).join()==='T,L,Q,S','REPLAY_SAMPLE');
const samples=[];
for(const call of report.calls){
  const {slot}=call;
  const request=await json(slot+'-request'),upstream=await json(slot+'-upstream');
  const before=await json(slot+'-before'),adopted=await json(slot+'-adopted'),after=await json(slot+'-reopen');
  const {sse,raw,receipt:r}=await json(slot+'-response');
  equal(r,call.receipt,'RECEIPT_CHANGED');
  need(r.status==='complete'&&r.dispatched===true&&r.retries===0&&r.sessionId===before.sessionId&&
    r.requestId===request.requestId&&hash(request)===r.requestHash&&hash(raw)===r.rawHash&&hash(sse)===r.sseHash&&
    r.actualModel===report.caps.model&&r.requestedModel===r.actualModel,'REPLAY_BINDING');
  need(raw===await read(slot+'-raw.txt')&&sse===await read(slot+'-raw.sse'),'REPLAY_FILES');
  const st=textEvidence(sse,raw,r.actualModel);
  need(st.costUSD===call.stream.costUSD&&adopted.raw===raw&&hash(adopted.html)===adopted.htmlHash&&
    after.reloaded&&after.ledgerIdentical&&after.ledgerDigest===before.digest&&after.rawHash===r.rawHash&&
    after.remaining===0&&before.events.at(-1).afterHash===hash(before.state),'ARCHIVE_INTEGRITY');
  equal(request.messages,upstream.messages,'UPSTREAM_MISMATCH');
  equal(before.frame,scene(request.messages),'REPLAY_FRAME');
  need(before.assembly.messageHash===hash(request.messages)&&before.input===request.messages.at(-1).content&&
    request.messages.length===2+before.priorTurns*2&&!request.tools,'REPLAY_PROMPT');
  const pack=packs.find(p=>p.sha===before.sourceHash);
  need(pack&&before.frame.observers.length===1,'REPLAY_CARD');
  const observer=before.frame.observers[0];
  const style=pack.speakers.find(s=>s.name===observer.name);
  const brief=speakerBrief(style,observer);
  samples.push({slot,request,before,expected:speakerMessages(brief),style,raw,receipt:r});
}

// Exact excerpts from the two archived counterexamples. Never passed to the
// role as an instruction or used in the adapter, policy, or speech validator.
const unsupported={
  T:'我记得昨天在灰陶巷柜台上摆着的，可不止这一件样式。',
  L:'下一次街口巡查过来，少说也得再等上一刻钟。'
};
const dir=await mkdtemp(join(output,'speaker-replay-'));
const records=[];
for(const {slot,request,before,expected,style,raw,receipt} of samples){
  const calls=[],messages=request.messages,excerpt=unsupported[slot];
  let offer=excerpt;
  if(excerpt)need(raw.includes(excerpt),'QUOTE_NOT_IN_SOURCE');
  const simulation=simulatedControl({dialogue:true,observe:c=>calls.push(c),complete:c=>{
    const deliver=content=>({status:'completed',finishReason:'stop',message:{role:'assistant',content}});
    if(c.body.messages[0].content===speakerInstruction){
      equal(c.body.messages,expected,'ACTOR_LEAK');
      need(!c.body.tools&&!c.body.tool_choice,'ACTOR_TOOLS');
      if(offer)return deliver(JSON.stringify({line:offer,sources:['k1']}));
      return;
    }
    // Use the previously saved opener and, only for S, the previous Q reply.
    const index=calls.length;
    if(index<=before.priorTurns)return deliver(messages[2*index].content);
  }});
  const f=await openFixture(join(dir,slot),['T','L'].includes(slot)?51:56,false,undefined,simulation);
  try{
    let s=await f.provision(await f.create());
    s=await f.send(s,messages[1].content);
    need(s.operation.status==='complete','REPLAY_OPEN');
    await f.enablePlugin(s,'rpg.history-window');
    s=await f.get(s.id);
    for(let turn=2;turn<=before.frame.turn;turn++){
      for(const e of before.events.filter(e=>e.forTurn===turn))s=await f.run(s,e.action);
      if(turn<before.frame.turn)s=await f.send(s,messages[turn*2-1].content);
    }
    equal((await f.host.store.read(s.id)).managed.state,before.state,'REPLAY_STATE');
    const events=s.managed.events;
    const ask=async()=>{
      const result=await f.act(s,'speak',{speaker:style.id});
      s=await f.get(s.id);
      const p=s.managed.dialogue.pending;
      need(result.status==='speech-ready'&&p.key===result.key&&!p.accepted,'REPLAY_CANDIDATE');
      equal(s.managed.events,events,'SPEAKER_MUTATED_WORLD');
      return p;
    };
    if(offer){
      // Deliberately relabel an old unsupported sentence with a valid local
      // source. Structural checks cannot judge what that sentence implies.
      const p=await ask();
      need(p.line===offer&&s.managed.dialogue.spoken.length===0,'EARLY_ADOPTION');
      await f.act(s,'discard-speech',{key:p.key});
      s=await f.get(s.id);
      need(!s.managed.dialogue.pending&&!s.managed.dialogue.spoken.length,'REPLAY_DISCARD');
      offer=null;
    }
    const accepted=await ask();
    await f.act(s,'adopt-speech',{key:accepted.key});
    s=await f.send(await f.get(s.id),before.input);
    need(s.operation.status==='complete'&&s.managed.dialogue.spoken[0].line===accepted.line&&
      !s.managed.dialogue.pending&&s.managed.unread===0,'REPLAY_STORY');
    equal(s.managed.events,events,'NARRATOR_MUTATED_WORLD');
    const narrative=calls.at(-1).body.messages;
    equal(narrative.slice(1),messages.slice(1),'HISTORY_DRIFT');
    const {observers,...facts}=before.frame;
    const {openingSpeech,...next}=scene(narrative);
    equal(next,facts,'NARRATIVE_CONTEXT_DRIFT');
    equal(openingSpeech,{name:style.name,line:accepted.line},'REPLAY_LINE');
    if(excerpt)need(!JSON.stringify(narrative).includes(excerpt),'DISCARD_LEAK');
    need(narrative[0].content.startsWith(messages[0].content.split('【宿主已核准的本轮资料】')[0].trimEnd()),
      'CARD_OR_BOOK_DRIFT');
    records.push({slot,providerCalls:0,archivedRequestHash:receipt.requestHash,archivedRawHash:receipt.rawHash,
      oldMessagesBytes:size(messages),actorMessagesBytes:size(expected),narrativeMessagesBytes:size(narrative),
      actorMessages:expected,actorRequests:calls.filter(c=>c.body.messages[0].content===speakerInstruction).length,
      unsupportedTest:excerpt?{excerpt,validRef:'k1',autoAdopted:false,discarded:true}:null,
      simulatedAdoption:openingSpeech,receipts:next.receipts.length,worldUnchangedBySpeech:true,
      samePriorChat:true,sameCardAndBookPrefix:true});
  }finally{await f.close();}
}
const out=join(dir,'verified.json');
await writeFile(out,JSON.stringify({mode:'offline-r3',realCalls:0,records},null,2),{flag:'wx'});
console.log(out);
for(const r of records)console.log(r.slot,r.oldMessagesBytes,r.actorMessagesBytes,r.narrativeMessagesBytes,r.receipts);
