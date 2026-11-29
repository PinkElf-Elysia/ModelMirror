import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {canonical,sha} from '../plugins/catalog.mjs';
import {createControlledProvider} from './controlled-provider.mjs';
import {createMemoryBudget} from './memory-budget.mjs';
import {fail} from '../plugins/catalog.mjs';
function safetyStoppedStory(sse, raw, model) {
  if (!raw.trim() || !sse.endsWith('\n\n') && !sse.endsWith('\r\n\r\n')) return false;
  let stopped = false, done = false;
  const parts = [];
  for (const frame of sse.split(/\r?\n\r?\n/)) {
    const data = [];
    for (const line of frame.split(/\r?\n/)) {
      if (!line || line.startsWith(':')) continue;
      if (!line.startsWith('data:')) return false;
      data.push(line.slice(5).trimStart());
    }
    if (!data.length) continue;
    if (done) return false;
    const payload = data.join('\n');
    if (payload === '[DONE]') {
      if (!stopped) return false;
      done = true;
      continue;
    }
    let event;
    try { event = JSON.parse(payload); } catch { return false; }
    if (event?.model !== model || event.error || !Array.isArray(event.choices) || event.choices.length !== 1) return false;
    const choice = event.choices[0];
    if (choice?.index !== 0 || choice.error || !choice.delta || typeof choice.delta !== 'object') return false;
    const content = choice.delta.content;
    if (content != null && typeof content !== 'string') return false;
    if (stopped && (content || choice.finish_reason !== 'error')) return false;
    if (choice.finish_reason != null || choice.native_finish_reason != null) {
      if (choice.finish_reason !== 'error' || choice.native_finish_reason !== 'SAFETY') return false;
      stopped = true;
    }
    if (content) parts.push(content);
  }
  return stopped && done && parts.join('') === raw;
}

function confirmedContentFilter(task, saved, result, sse) {
  const receipt = saved.receipt;
  const small = task.stageId === 'round-summary-small' && task.purpose === 'summary' && result.raw === '' && receipt?.error === 'rpg_provider_error';
  const story = task.stageId === 'story' && task.purpose === 'story' && receipt?.error === 'rpg_incomplete_output' &&
    receipt.actualModel === task.selection.model && task.selection.model.startsWith('google/gemini-');
  if ((!small && !story) || saved.status !== 'failed_or_unknown' ||
      saved.error !== 'CONTROL_FAILED_OR_UNKNOWN' || saved.httpStatus !== 502 ||
      receipt.gateway !== 'rpg_scoped' || receipt.status !== 'failed_or_unknown' ||
      receipt.dispatched !== true || receipt.retries !== 0 ||
      receipt.httpStatus !== 200 || receipt.requestedModel !== task.selection.model ||
      (receipt.actualModel !== null && receipt.actualModel !== task.selection.model)) return false;

  const wire = {sessionId:task.sessionId, requestId:task.requestId, selectionId:task.selection.selectionId,
    selectionRevision:task.selection.selectionRevision, messages:task.messages, parameters:task.selection.parameters};
  if (saved.sessionId !== wire.sessionId || saved.requestId !== wire.requestId || saved.purpose !== task.purpose ||
      saved.requestHash !== sha(JSON.stringify(wire)) || saved.controlRequestHash !== sha(canonical(wire)) ||
      receipt.requestHash !== saved.controlRequestHash || receipt.selectionId !== wire.selectionId ||
      receipt.selectionRevision !== wire.selectionRevision || canonical(receipt.parameters) !== canonical(wire.parameters) ||
      saved.requestedModel !== receipt.requestedModel || saved.selectionId !== wire.selectionId ||
      saved.selectionRevision !== wire.selectionRevision || canonical(saved.parameters) !== canonical(wire.parameters) ||
      receipt.rawHash !== sha(result.raw) || saved.rawHash !== receipt.rawHash || receipt.sseHash !== sha(sse) ||
      saved.sseHash !== receipt.sseHash || (task.output?.evidence && (task.output.evidence.ref !== result.evidence.ref ||
      task.output.evidence.sha256 !== result.evidence.sha256))) return false;

  if (story) return safetyStoppedStory(sse, result.raw, receipt.requestedModel);

  // A single complete provider denial can be terminal without a trailing [DONE].
  // Partial content, mixed events and unrecognized error envelopes remain unresolved.
  const match = /^data: ([^\r\n]+)\r?\n\r?\n$/.exec(sse);
  if (!match || match[0].length !== sse.length) return false;
  let event;
  try { event = JSON.parse(match[1]); } catch { return false; }
  return event?.model === receipt.requestedModel && Array.isArray(event.choices) && event.choices.length === 0 &&
    event.error?.code === 403 && event.error.metadata?.error_type === 'content_policy_violation' &&
    event.error.metadata?.provider_code === 'PROHIBITED_CONTENT';
}

export async function createMemoryTransport(options){
 const cardId=options.cardId||'earth';if(!['earth','god','ancient','xingjian','cultivation','lord-of-mysteries','douluo','dragon-raja','elderland'].includes(cardId))throw fail('CONTROL_CARD_INCOMPATIBLE');
 const budget=await createMemoryBudget(options);
 const control=await createControlledProvider({...options,reserveSlot:(lease,binding)=>budget.resolve(lease,binding)});
 async function recovered(task){
  const result=await control.recoveredOutput(task.sessionId,task.requestId),dispatched=await budget.wasDispatched(task.lease);
  let cancelledKnown=false;
  // Only inspect a slot already bound by the budget and controlled evidence.
  // This distinguishes a validated complete receipt discarded after cancel from
  // a dropped connection. It grants no right to publish that output.
  if(result?.evidence&&result.evidence.ref.startsWith(cardId+'/')&&/^(earth|god|ancient|xingjian|cultivation|lord-of-mysteries|douluo|dragon-raja|elderland)\/slot-\d+\/result\.json$/.test(result.evidence.ref)){
   const saved=JSON.parse(await readFile(join(options.directory,...result.evidence.ref.split('/')),'utf8')),r=saved.receipt;
   const checkFilter = task.stageId === 'round-summary-small' && r?.error === 'rpg_provider_error' ||
     task.stageId === 'story' && r?.error === 'rpg_incomplete_output';
   if (dispatched && checkFilter && result.evidence.ref === cardId+'/'+task.lease.slot+'/result.json') {
    const sse=await readFile(join(options.directory,cardId,result.evidence.ref.split('/')[1],'response.sse'),'utf8');
    if (confirmedContentFilter(task,saved,result,sse)) return {...result,dispatched,cancelledKnown:false,failureKnown:true,failureCode:'PROVIDER_CONTENT_FILTERED'};
   }
   cancelledKnown=saved.error==='CANCELLED'&&saved.sessionId===task.sessionId&&saved.requestId===task.requestId&&r?.status==='complete'&&r.dispatched===true&&r.requestedModel===task.selection.model&&(r.actualModel===null||r.actualModel===task.selection.model)&&r.selectionId===task.selection.selectionId&&r.selectionRevision===task.selection.selectionRevision&&canonical(r.parameters)===canonical(task.selection.parameters)&&r.requestHash===saved.controlRequestHash&&r.rawHash===sha(result.raw)&&r.sseHash===saved.sseHash&&r.retries===0;
  }
  return {...result,dispatched,cancelledKnown};
 }
 return {budget,catalog:control.catalog,status:async()=>({...await budget.status(),enabled:(await control.status()).enabled}),
  async execute(task,signal,guard){
   let failure=null;
   try{await control.generate(cardId,{messages:task.messages,params:task.selection.parameters,signal,sessionId:task.sessionId,requestId:task.requestId,selection:task.selection,purpose:task.purpose,lease:task.lease,
    beforeDispatch:async(start,requestHash)=>guard(async()=>{
     if(signal.aborted)throw fail('CANCELLED_BEFORE_DISPATCH');await budget.dispatched(task.lease,task.requestId,requestHash);
     if(signal.aborted)throw fail('CANCELLED_BEFORE_DISPATCH');return {response:start()};
    })});}catch(e){failure=e.code||'CONTROL_RESULT_UNKNOWN';}
   return {...await recovered(task),failure};
  },
  async recover(task){return recovered(task);}
 };
}
