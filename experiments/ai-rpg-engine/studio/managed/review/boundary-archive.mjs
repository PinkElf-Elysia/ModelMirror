// Read only a reviewed R3 L1/L2 pair. Never import the dispatcher, inspect
// credentials, or alter the archive. The caller runs both arms in simulation.
import {readFile,readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {hash,need} from '../../../agent-core/contracts.mjs';
import {readSpeech} from '../../../agent-core/managed/speech.mjs';
import {textEvidence} from './text-evidence.mjs';
import {managedAdapter} from '../adapter.mjs';
import {createPublishedArchiveCard} from '../../published-archive-card.mjs';
import {createCardContext} from '../../card-context.mjs';
import {createCardState} from '../../card-state.mjs';
import {createModelPolicy} from '../../card-model-policy.mjs';
import {sharedStoryModels,storyParameters} from '../../shared-models.mjs';

export const same=(a,b,code)=>need(hash(a)===hash(b),code);
const requestIds=['818ce8adb9f943825227560ccffc5e57ee843bea870dcf4d630d39b3609f8f5c','142192c450df96c3e85b7443d93739a7175a140e4d70442dbf0bccf78b3486cd'];
const rawIds=['728fc075823f1cae4b57a744fcd20bb65cfe3291c05063b73d09a5a7f7dd01b7','13fb0c942f9bc51728b662b4ea14c53e14ed5ba33942a1bffd037b17b55d1bd4'];

export async function verifiedPair(input){
  const file=name=>readFile(join(input,name),'utf8'),json=async name=>JSON.parse(await file(name+'.json'));
  const report=await json('result'),before=await json('L-before'),reopen=await json('L2-reopen');
  const preview=await json('L2-preview'),display=await json('L2-adopted'),voice=await json('L1-adopted');
  need(report.mode==='real'&&report.calls.map(c=>c.slot).join()==='L1,L2'&&
    report.error?.reason==='SEMANTIC_REVIEW_STOP_L2','ARCHIVE_SAMPLE');
  const pair=[];
  for(const [i,call] of report.calls.entries()){
    const {slot}=call,request=await json(slot+'-request'),upstream=await json(slot+'-upstream');
    const {receipt:r,raw,sse}=await json(slot+'-response');
    same(call.receipt,r,'ARCHIVE_RECEIPT');
    same(request.messages,upstream.messages,'UPSTREAM_CHANGED');
    need(hash(request)===requestIds[i]&&r.requestHash===requestIds[i]&&hash(raw)===rawIds[i]&&r.rawHash===rawIds[i]&&
      r.sseHash===hash(sse)&&r.actualModel===report.caps.model&&r.requestedModel===r.actualModel&&r.status==='complete'&&
      r.sessionId===before.sessionId&&r.requestId===request.requestId&&r.dispatched&&r.retries===0&&
      sse===await file(slot+'-raw.sse')&&raw===await file(slot+'-raw.txt'),'ARCHIVE_MISMATCH');
    const stream=textEvidence(sse,raw,r.actualModel);
    same(stream,call.stream,'ARCHIVE_STREAM');
    pair.push({slot,messages:request.messages,raw,sse,receipt:{model:r.actualModel,elapsedMs:call.elapsedMs,
      historicalCost:stream.costUSD,requestHash:r.requestHash,rawHash:r.rawHash,sseHash:r.sseHash}});
  }
  const [actor,story]=pair;
  need(voice.adoptedOnce&&voice.stateIdentical&&reopen.reloaded&&reopen.ledgerIdentical&&
    display.raw===story.raw&&hash(display.html)===display.htmlHash&&reopen.rawHash===hash(story.raw),'ARCHIVE_ADOPTION');
  need(/^work-[a-f0-9]{64}$/.test(before.workId)&&/^[a-zA-Z0-9-]+$/.test(before.sessionId),'ARCHIVE_ID');
  const folder=join('ordinary','late','published-archive',before.workId);
  const versions=(await readdir(join(input,folder))).filter(name=>/^version-[a-f0-9]{64}$/.test(name));
  need(versions.length===1,'ARCHIVE_VERSION');
  const s=await json(join(folder,versions[0],'managed-dialogue-controlled',before.sessionId));
  const {workId,versionId,cardId}=s.runtime.descriptor;
  const src=await readFile(new URL('../../../story-hall/normal/normal-c051.json',import.meta.url),'utf8');
  const card=createPublishedArchiveCard({workId,versionId,cardId,document:JSON.parse(src).configuration.document});
  need(workId===before.workId&&versionId===versions[0]&&hash(src)===before.sourceHash&&
    card.configurationHash===s.runtime.descriptor.configurationHash&&s.managed.digest===reopen.ledgerDigest,'ORIGIN');
  const adapter=managedAdapter(card,hash(src),'controlled',true,()=>false);
  const modelPolicy=createModelPolicy({cardId,parametersFor:model=>sharedStoryModels.includes(model)?
    storyParameters(model,{temperature:0.7,top_p:0.8,max_tokens:16384}):undefined});
  adapter.verify(s);
  createCardContext({cardId,state:createCardState(modelPolicy),assemble:adapter.assemble}).verifyMemory(s);
  const brief=JSON.parse(actor.messages[1].content),spoken=readSpeech(brief,actor.raw);
  need(s.turns.length===2&&s.managed.voices.lines[0].line===spoken.line&&s.turns[1].raw===story.raw&&
    s.turns[1].memoryPolicy.requestHash===hash(story.messages)&&hash(before.state)===hash(s.managed.state),'ARCHIVE_TURNS');
  return {actor,story,spoken,brief,display,preview:preview.nextMessages,events:before.events,state:before.state,
    opening:s.turns[0].input,opener:s.turns[0].raw,input:before.input};
}
