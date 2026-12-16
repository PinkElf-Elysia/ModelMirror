import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {hash,need} from '../../agent-core/contracts.mjs';
import {recordOperation} from '../../agent-core/managed/ledger.mjs';
import {speakerMessages,speechRecord,speechVersion} from '../../agent-core/managed/speech.mjs';
import {decodeSSE} from '../../agent-core/actions/transport.mjs';
import {fail} from '../../plugins/catalog.mjs';

export const speechCommands=['speak','adopt-speech','discard-speech'];
const group=(sessionId,op)=>hash([speechVersion,sessionId,op]);
const stageId='managed-speaker';
const unresolved=()=>({status:'unconfirmed',reason:'尚未核实人物请求，未采用发言，也没有重发。'});

export async function speechPending(host,id,op){
  if(!host.managed?.voices)return null;
  const g=await host.store.control.budget.recover(group(id,op));
  return g&&!g.released?.includes(0)?unresolved():null;
}

// Runs inside the ordinary session lock. One independent text request, no
// new gateway, no action port, no tools, no public endpoint for raw messages.
async function ask(transport,s,option,data){
  const {budget}=transport,sessionId=s.id,selection=s.modelState.current;
  const groupId=group(sessionId,data.operationId);
  const messages=speakerMessages(option.brief);
  const requestId=hash([groupId,s.managed.digest,s.revision,s.turns.length,option.id,messages]);
  const [lease]=await budget.reserve(groupId,sessionId,[{stageId,purpose:'story'}]);
  let out;
  try {
    out=await transport.execute({sessionId,requestId,messages,selection,lease,stageId,purpose:'story'},
      new AbortController().signal,action=>action());
  } catch {
    if(await budget.wasDispatched(lease))return unresolved();
    await budget.release(lease);
    throw fail('SPEECH_UNAVAILABLE');
  }
  if(!out.dispatched){
    await budget.release(lease);
    throw fail('SPEECH_UNAVAILABLE');
  }
  const record=out.evidence?.record;
  if(record?.status!=='complete'||record.requestId!==requestId||record.sessionId!==sessionId||
    record.actualModel!==selection.model||record.rawHash!==hash(out.raw))return unresolved();
  const slot=await budget.resolve(lease,{sessionId,purpose:'story'});
  try{
    const sse=await readFile(join(slot,'response.sse'),'utf8');
    const parsed=decodeSSE(sse,[]);
    need(parsed.finishReason==='stop'&&parsed.message.content===out.raw,'SPEECH_RESPONSE');
    const draft=speechRecord({session:sessionId,turn:s.turns.length+1,revision:s.managed.stateRevision,requestId},
      option,out.raw);
    return {status:'speech-ready',draft};
  }catch{
    return {status:'blocked',reason:'这句回复或所引见闻无法核实，未进入剧情。'};
  }
}

export async function changeSpeech(store,adapter,s,kind,data,requestHash){
  const api=adapter.voices;
  if(!api||!['simulation','controlled'].includes(adapter.channel)||!s.managed)throw fail('SPEECH_DISABLED',404);
  if(s.managed.review)throw fail('ACTION_REVIEW_PENDING');
  const voices=structuredClone(s.managed.voices),pending=api.pending(s);
  let result;
  if(kind==='speak'){
    if(pending)throw fail('SPEECH_PENDING');
    const option=api.choose(s,data.speaker);
    if(!option)throw fail('SPEECH_NO_SOURCE');
    const {draft,...reply}=await ask(store.control,s,option,data);
    if(draft)voices.draft=draft;
    result=draft?{...reply,key:draft.key}:reply;
  }else{
    if(!pending||pending.key!==data.key||pending.session!==s.id)throw fail('SPEECH_STALE');
    if(kind==='adopt-speech'){
      if(!voices.draft)throw fail('SPEECH_STALE');
      voices.lines.push(voices.draft);
      result={status:'speech-adopted'};
    }else{
      need(kind==='discard-speech','SPEECH_INVALID');
      if(!voices.draft)voices.lines.pop();
      result={status:'speech-discarded'};
    }
    voices.draft=null;
  }
  s.managed=recordOperation({...s.managed,voices},data.operationId,requestHash,result);
  return result;
}
