import {deliveryStatus} from './delivery-status.mjs';
import {branchOrdinal,importedId,importedIndex,isImportedId} from './imported-turns.mjs';
import {initialSummaryState} from './summary-state.mjs';
import {initialMemoryState} from './memory-state.mjs';
import {initialMemoryTasks} from './memory-task-state.mjs';
import {randomUUID} from 'node:crypto';
import {memoryRuntime} from './memory-runtime.mjs';
import {abandonOperation, cancelledSummaryRetry, hasUnsettledWork, unresolvedOperation} from './story-recovery.mjs';
import {setTimeout as delay} from 'node:timers/promises';
import {mkdir, open, readFile, readdir} from 'node:fs/promises';
import {join} from 'node:path';
import {atomicJson, completeHistory} from './branch-archive.mjs';
import {canonical, sha, fail} from '../plugins/catalog.mjs';
import {initialHistoryState} from './history-state.mjs';
import {dismissRequest} from './turn-failures.mjs';
import {standbyMemoryTasks} from './memory-assembly.mjs';

// Windows readers/antivirus can briefly deny replacing an existing file. Retry
// only the same atomic rename, never the model call or the session operation.
export async function publishVersion(publish,wait=delay){
 for(let attempt=0;;attempt++)try{return await publish();}catch(error){
  if(!['EPERM','EACCES','EBUSY'].includes(error.code)||attempt>=5)throw error;
  await wait(20*2**attempt);
 }
}
const attached=new WeakMap();
const validId=x=>typeof x==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(x);
const uuid=x=>typeof x==='string'&&/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(x);
const seal=body=>({...body,hash:sha(canonical(body))});
const checked=e=>{const {hash,...body}=e;if(hash!==sha(canonical(body)))throw fail('SESSION_VERSION_INVALID');return e;};
const beforeUiServer='a982e9f51f75d50b9e378d6bd74ef77e4a8c17b687f421ec159a17be42cc7c14';

// Reconstruct the selected turn's pre-send configuration. Later memory and
// summaries are never retained after the history which produced them is removed.
export function rewindSnapshot(source,turn) {
 if (typeof turn === 'string') {
  const index=importedIndex(source,turn);
  if(index<0) throw fail('SESSION_TURN_INVALID',400);
  const next=structuredClone(source);
  next.importedTurns=next.importedTurns.slice(0,index);
  next.turns=[]; next.history=[];
  next.retiredOperationIds={...source.retiredOperationIds};
  for(const operations of [source.summaryTasks?.operations,source.memoryTasks?.operations,source.memoryLegacyInputs]){
   for(const key of Object.keys(operations??{}))next.retiredOperationIds[key]=true;
  }

  if(next.outputEdits) next.outputEdits=next.outputEdits.filter(edit=>importedIndex(next,edit.turn)>=0);
  if(next.historyWindow) next.historyWindow=initialHistoryState(next.memoryComposition?{turns:2,includeInitialCharacter:false}:undefined);
  if(next.rollingSummary) next.rollingSummary=initialSummaryState();
  if(next.memoryPalace){next.memoryPalace=initialMemoryState();next.memoryTasks=initialMemoryTasks();}
  delete next.autoSummaryV2; delete next.summaryTasks; delete next.memoryLegacyInputs;
  next.revision++;
  return next;
 }
 const target=source.turns[turn-1];if(!target)throw fail('SESSION_TURN_INVALID',400);
 const next=structuredClone(source);
 next.history=next.history.slice(0,(turn-1)*2);next.turns=next.turns.slice(0,turn-1);
 if(next.outputEdits)next.outputEdits=next.outputEdits.filter(edit=>isImportedId(edit.turn)||edit.turn<turn);
 // Keep terminal request receipts, including removed turns, to prevent old IDs
 // from ever dispatching again. Their complete bodies also live in the version.
 // Keep the current model selection, revision and operation receipts from source.
 // Rewind story context only; regeneration is a new send with the selected model.
 if(source.historyWindow)next.historyWindow=initialHistoryState(target.contextPolicy?.historyConfig??target.historyPolicy.config);
 if(source.rollingSummary)next.rollingSummary=structuredClone(target.contextPolicy.summarySnapshot);
 if(source.memoryPalace){next.memoryPalace=structuredClone(target.memoryPolicy.usedSnapshot.library);next.memoryTasks=standbyMemoryTasks(target.memoryPolicy.usedSnapshot.config);}
 delete next.summaryTasks;delete next.memoryLegacyInputs;
 if(target.contextPolicy?.summaryV2Snapshot)next.autoSummaryV2=structuredClone(target.contextPolicy.summaryV2Snapshot);
 else delete next.autoSummaryV2;
 next.revision=source.revision+1;
 return next;
}

// Older readers derive imported edit targets from the current row position.
function legacyEditBindings(session,encode){
 const rows=session.importedTurns;
 if(!rows?.some((row,i)=>row.originalIndex!==undefined && row.originalIndex!==i)||!session.outputEdits?.length)return session;
 const legacy={...session,importedTurns:rows.map(({originalIndex,...row})=>row)};
 const from=encode?session:legacy,to=encode?legacy:session;
 const edits=session.outputEdits.map(edit=>{
  if(!isImportedId(edit.turn))return edit;
  const i=importedIndex(from,edit.turn);
  if(i<0||edit.requestId!==edit.turn||edit.hash!==sha(canonical({operationId:edit.operationId,revision:edit.revision,turn:edit.turn,text:edit.text})))throw fail('OUTPUT_EDIT_STATE_INVALID');
  const turn=importedId(to,i);
  return {...edit,turn,requestId:turn,hash:sha(canonical({operationId:edit.operationId,revision:edit.revision,turn,text:edit.text}))};
 });
 return {...session,outputEdits:edits};
}

// Lazy, separate envelopes preserve original root/branch files byte-for-byte.
// A complete envelope atomically publishes the active version and its receipt.
export function attachSessionLifecycle(store) {
 if(attached.has(store))return attached.get(store);
 const directory=join(store.directory,'session-versions'),baseRead=store.read.bind(store),baseWrite=store.write.bind(store);
 const path=id=>{if(!validId(id))throw fail('SESSION_ID_INVALID',400);return join(directory,id+'.json');};
 const load=async (id,file)=>{
  let e;try{e=checked(JSON.parse(file?await file.readFile('utf8'):await readFile(path(id),'utf8')));}catch(error){if(error.code==='ENOENT')return null;throw error;}
  if(e.format!==1||e.id!==id||e.session.id!==id||!Array.isArray(e.versions)||!e.operations)throw fail('SESSION_VERSION_INVALID');
  completeHistory(e.session);
  for(const v of e.versions){checked(v);if(v.session.id!==id)throw fail('SESSION_VERSION_INVALID');completeHistory(v.session);}
  if(e.positionalImportEdits)e.session=legacyEditBindings(e.session,false);
  return e;
 };
 // Keep only the current session from the last large, fully verified envelope.
 // Reads sharing the same open-file identity share validation; mutations always load fresh versions.
 let current=null;
 const readCurrent=async id=>{
  let file;
  try{file=await open(path(id),'r');}catch(error){if(error.code==='ENOENT')return null;throw error;}
  try{
   const stat=await file.stat({bigint:true});
   const key=[id,stat.dev,stat.ino,stat.size,stat.mtimeNs,stat.ctimeNs].join('/');
   if(current?.key===key)return await current.value;
   const value=load(id,file).then(e=>({session:e.session,deleted:e.deleted}));
   if(stat.size>=1048576n)current={key,value};
   try{return await value;}catch(error){if(current?.value===value)current=null;throw error;}
  }finally{await file.close();}
 };
 const save=async e=>{const {hash,...body}=e;await mkdir(directory,{recursive:true});await atomicJson(path(e.id),seal({...body,positionalImportEdits:true,session:legacyEditBindings(body.session,true)}),publishVersion);};
 // Only the old God v1 descriptor includes the UI server file. Admit precisely
 // the reviewed server change; prompt, setup and all other hashes still validate.
 const status=store.status.bind(store);
 store.status=s=>{
  const result=status(s),d=s.runtime?.descriptor;
  if(!result.compatible&&d?.format===5&&d.hostArtifacts&&s.runtime.hash===sha(canonical(d))){
   const frozen=(store.archive?.profile?.runtime||memoryRuntime).descriptor.hostArtifacts;
   const assembly='studio/memory-assembly.mjs',compat='studio/memory-composition-compat.mjs';
   if(frozen?.[assembly]==='5e325b657ae62337a4dd00351bb1636f77b7f64ec63231fefe9a47036babac76'&&frozen[compat]==='a924278d6ebdb1ddf99fec90ea1144a96eb9a941fce5abc98e5dcdf58aa0c469'&&
      ((d.hostArtifacts[assembly]==='b280154433d457c202b12b4accd7403d1045f1355b545eab65e1b894c3dfda2c'&&d.hostArtifacts[compat]==='5e2ce4035e9aad5c5085fda6d8838ea4da030220b4574c49701de3fc1c0545dc')||
       (d.hostArtifacts[assembly]==='77bebf174063dbc13e23e41e897f0a6e3e4b826fc9598dcb268377def250638e'&&d.hostArtifacts[compat]==='bb0350fde96c3a43d28504c59ebdfa622f97890bf93ba49924b9d626837e4e52')||
       (d.hostArtifacts[assembly]==='20a51d212ce0a18bae2146c0844d19a28c9cf27a178860012c6c1ef2240ad599'&&d.hostArtifacts[compat]==='70961b45126917335e102c5c98e18d70429e17ca139fe448081a0ac825db07e0'))){
    const descriptor={...d,hostArtifacts:{...d.hostArtifacts,[assembly]:frozen[assembly],[compat]:frozen[compat]}};
    const checked=status({...s,runtime:{...s.runtime,descriptor,hash:sha(canonical(descriptor))}});
    if(checked.compatible)return {...checked,hash:s.runtime.hash};
   }
  }
  if(result.compatible||s.runtime?.format!==1||d?.cardId!=='god'||d.artifacts?.['studio/server.mjs']!==beforeUiServer||s.runtime.hash!==sha(canonical(d)))return result;
  const current=store.runtime?.descriptor?.artifacts?.['studio/server.mjs'];if(!current)return result;
  const descriptor={...d,artifacts:{...d.artifacts,'studio/server.mjs':current}};
  const admitted=status({...s,runtime:{...s.runtime,descriptor,hash:sha(canonical(descriptor))}});
  return admitted.compatible?{...admitted,hash:s.runtime.hash}:result;
 };
 store.read=async id=>{const e=await readCurrent(id);if(!e)return baseRead(id);if(e.deleted)throw fail('SESSION_IN_TRASH',410);return structuredClone(e.session);};
 store.write=async s=>{const e=await load(s.id);if(!e)return baseWrite(s);if(e.deleted)throw fail('SESSION_IN_TRASH',410);e.session=structuredClone(s);await save(e);};
 const all=async()=>{
  const names=(await readdir(store.directory)).filter(n=>/^[a-zA-Z0-9-]+\.json$/.test(n)).map(n=>n.slice(0,-5));
  for(const e of await store.archive.list())names.push(e.session.id);
  const result=[];
  for(const id of new Set(names)){const e=await readCurrent(id),s=e?.session||await baseRead(id);result.push({id:s.id,name:s.name,created:s.created,turns:s.turns.length+(s.importedTurns?.length??0),mode:s.mode,revision:s.revision,deletedAt:e?.deleted||null,...(s.provenance?{parentId:s.provenance.parentId,branchTurn:branchOrdinal(s)}:{})});}
  return result.sort((a,b)=>b.created.localeCompare(a.created));
 };
 store.list=async()=> (await all()).filter(s=>!s.deletedAt);
 const requireIdle=async s=>{
  if(hasUnsettledWork(s)||store.running.has(s.id))throw fail('SESSION_OPERATION_UNCONFIRMED');
 };
 const secret=randomUUID();
 const verification=(s,key,op)=>sha(canonical({secret,id:s.id,key,revision:s.revision,op}));
 const api={
  async trash(){return (await all()).filter(s=>s.deletedAt);},
  async checkUnknown(id,key){
   if(!validId(key))throw fail('SESSION_OPERATION_INVALID',400);
   const before=await store.read(id),original=unresolvedOperation(before,key);
   if(store.running.has(id)||!original)throw fail('SESSION_OPERATION_UNCONFIRMED');
   await store.requireRuntime(before);
   // Most unresolved M3 attempts already have a persisted result. A lookup that
   // adds no terminal evidence must not replace its original error or partial text.
   const outstanding=original.tasks.filter(t=>['pending','unknown'].includes(t.status));
   if(before.memoryTasks?.operations?.[key]===original && original.status==='unknown' &&
      outstanding.length===1 && store.control?.recover){
    const result=await store.control.recover(outstanding[0]);
    if(result?.dispatched===true&&!result.cancelledKnown&&!result.failureKnown&&result.evidence?.record?.status!=='complete'){
     const latest=await store.read(id),op=unresolvedOperation(latest,key);
     if(!op || verification(latest,key,op)!==verification(before,key,original))throw fail('SESSION_REVISION_CHANGED');
     return {status:'unknown',revision:latest.revision,verification:verification(latest,key,op)};
    }
   }
   const result=before.runtime.format===5?await store.recoverMemoryOperation(id,key):await store.summaryTasks.recover(id,key);
   const s=await store.read(id),op=unresolvedOperation(s,key);
   if(result.status!=='unknown'||op?.status!=='unknown')return {status:result.status};
   return {status:'unknown',revision:s.revision,verification:verification(s,key,op)};
  },
  async inspect(id){const e=await load(id),s=e?.session||await baseRead(id);return {id,cancelledSummaryRetry:await cancelledSummaryRetry(s,store),revision:s.revision,...(s.importedTurns?{importedTurnIds:s.importedTurns.map((_,i)=>importedId(s,i))}:{}),turnIds:s.turns.map(t=>t.requestId),deletedAt:e?.deleted||null,versions:(e?.versions||[]).map(v=>({id:v.id,reason:v.reason,at:v.at,turns:v.session.turns.length+(v.session.importedTurns?.length??0),name:v.session.name}))};},
  async change(id,input){
   const actions=['abandon-unknown','rewind','delete-turn','dismiss-request','restore-version','delete','restore-trash'];
   const keys=input&&Object.keys(input).sort().join(',');
   const expected=input?.action==='abandon-unknown'?'action,expectedRevision,operationId,requestId,verification':input?.action==='rewind'&&input.cancelledSummaryId?'action,cancelledSummaryId,expectedRevision,operationId,turn':['rewind','delete-turn'].includes(input?.action)?'action,expectedRevision,operationId,turn':input?.action==='dismiss-request'?'action,expectedRevision,operationId,requestId':input?.action==='restore-version'?'action,expectedRevision,operationId,versionId':'action,expectedRevision,operationId';
   if(!input||keys!==expected||!actions.includes(input.action)||!uuid(input.operationId)||!Number.isSafeInteger(input.expectedRevision)||input.expectedRevision<0||['rewind','delete-turn'].includes(input.action)&&!isImportedId(input.turn)&&(!Number.isSafeInteger(input.turn)||input.turn<1)||input.action==='dismiss-request'&&(typeof input.requestId!=='string'||! /^[a-zA-Z0-9_-]{1,128}$/.test(input.requestId))||input.action==='restore-version'&&!uuid(input.versionId))throw fail('SESSION_OPERATION_INVALID',400);
   return store.exclusive(id,async()=>{
    let e=await load(id);const s=e?.session||await baseRead(id),operationHash=sha(canonical(input));
    const prior=e?.operations[input.operationId];if(prior){if(prior.hash!==operationHash)throw fail('SESSION_OPERATION_COLLISION');return {...prior.result,replayed:true};}
    if(s.revision!==input.expectedRevision)throw fail('SESSION_REVISION_CHANGED');
    if(e?.deleted&&input.action!=='restore-trash')throw fail('SESSION_IN_TRASH',410);
    if(!e?.deleted&&input.action==='restore-trash')throw fail('SESSION_NOT_IN_TRASH');
    if(input.action==='abandon-unknown'){
     const op=unresolvedOperation(s,input.requestId);
     if(store.running.has(id)||!op||op.status!=='unknown'||verification(s,input.requestId,op)!==input.verification)throw fail('VERIFY_ORIGINAL_REQUEST_FIRST');
    }else if(input.action==='dismiss-request'){if([s.memoryTasks,s.summaryTasks].some(q=>['unknown','pending'].includes(q?.operations?.[input.requestId]?.status)))throw fail('VERIFY_ORIGINAL_REQUEST_FIRST');if(store.running.has(id))throw fail('SESSION_OPERATION_UNCONFIRMED');}
    else await requireIdle(s);
    completeHistory(s);
    // Trash does not execute history. Incompatible old saves remain removable.
    if(['rewind','delete-turn','abandon-unknown','dismiss-request','restore-version'].includes(input.action))await store.requireRuntime(s);
    e??={format:1,id,session:structuredClone(s),deleted:null,versions:[],operations:{}};
    let next=structuredClone(s);
    if(['rewind','delete-turn'].includes(input.action)){
     if(input.cancelledSummaryId || s.memoryTasks?.blocked && (await store.plugins?.summaryAuthorization(id))?.enabled && s.memoryTasks.operations[s.memoryTasks.blocked]?.blockedPurpose==='summary'){
      const cap=await cancelledSummaryRetry(s,store);
      if(input.action!=='rewind'||!cap||cap.operationId!==input.cancelledSummaryId||cap.turn!==input.turn)throw fail('SUMMARY_RETRY_UNAVAILABLE');
     }
     if(input.action==='delete-turn' && isImportedId(input.turn)){
      const index=importedIndex(s,input.turn);
      if(index<0)throw fail('SESSION_TURN_INVALID',400);
      // Preserve the identities of later imported rows, including their edits and media.
      next.importedTurns.forEach((row,i)=>{if(i>index)row.originalIndex??=i;});
      // Earlier successful sends must still replay against their actual input.
      const frozen=new Set((next.importedReplayContexts??[]).flatMap(context=>context.requests));
      const requests=next.turns.map(row=>row.requestId).filter(id=>!frozen.has(id));
      if(requests.length)(next.importedReplayContexts??=[]).push({requests,importedTurns:s.importedTurns,outputEdits:s.outputEdits??[]});
      next.importedTurns.splice(index,1);
      if(next.outputEdits)next.outputEdits=next.outputEdits.filter(edit=>edit.requestId!==input.turn);
      next.revision++;
     }else if(input.action==='delete-turn'){
      const index=input.turn-1,target=s.turns[index];
      if(!target)throw fail('SESSION_TURN_INVALID',400);
      next=rewindSnapshot(s,input.turn);
      next.turns.push(...s.turns.slice(index+1));
      next.history.push(...s.history.slice(index*2+2));
      const frozen=new Set((s.nativeReplayContexts??[]).flatMap(entry=>entry.requests));
      const requests=s.turns.slice(index+1).map(row=>row.requestId).filter(id=>!frozen.has(id));
      if(requests.length)(next.nativeReplayContexts??=[]).push({requests,turns:s.turns,history:s.history,importedTurns:s.importedTurns??[],outputEdits:s.outputEdits??[]});
      if(s.outputEdits)next.outputEdits=s.outputEdits.filter(edit=>edit.requestId!==target.requestId).map(edit=>{
       if(typeof edit.turn!=='number'||edit.turn<input.turn)return edit;
       const turn=edit.turn-1;
       return {...edit,turn,hash:sha(canonical({operationId:edit.operationId,revision:edit.revision,turn,text:edit.text}))};
      });
     }else next=rewindSnapshot(s,input.turn);
    }
    if(input.action==='abandon-unknown'){abandonOperation(next,input.requestId,store.cardState);next.revision++;}
    if(input.action==='rewind'||input.action==='delete-turn')for(const key of Object.keys(s.abandonedUnknownRequests||{}))abandonOperation(next,key,store.cardState);
    if(input.action==='dismiss-request')next=dismissRequest(s,input.requestId);
    if(input.action==='restore-version'){
     const v=e.versions.find(v=>v.id===input.versionId);if(!v)throw fail('SESSION_VERSION_NOT_FOUND',404);
     next=structuredClone(v.session);
     next.requests={...next.requests,...structuredClone(s.requests)};
     if(s.retiredOperationIds)next.retiredOperationIds={...s.retiredOperationIds,...next.retiredOperationIds};
     for(const key of Object.keys(s.dismissedRequests||{}))if(!s.abandonedUnknownRequests?.[key]&&!next.turns.some(t=>t.requestId===key))next=dismissRequest(next,key);
     for(const key of Object.keys(s.abandonedUnknownRequests||{}))abandonOperation(next,key,store.cardState);
     next.revision=s.revision+1;
    }
    if(['rewind','delete-turn','abandon-unknown','dismiss-request','restore-version'].includes(input.action)){
     await store.requireRuntime(next);
     e.versions.push(seal({id:input.operationId,reason:input.action,at:new Date().toISOString(),session:structuredClone(s)}));
    }else{next.revision=s.revision+1;e.deleted=input.action==='delete'?new Date().toISOString():null;}
    e.session=next;
    const result={id,revision:next.revision,action:input.action,...(input.action==='rewind'?{input:(typeof input.turn==='string'?s.importedTurns[importedIndex(s,input.turn)]:s.turns[input.turn-1]).input}:{}),replayed:false};
    e.operations[input.operationId]={hash:operationHash,result};await save(e);return result;
   });
  }
 };
 attached.set(store,api);return api;
}

export async function sessionLifecycleHttp({route,method,data,store,send}) {
 const receipt=route.match(/^api\/sessions\/([a-zA-Z0-9-]{1,80})\/delivery-status\/([a-zA-Z0-9-]{1,80})$/);
 if(receipt&&method==='GET'){send(200,await deliveryStatus(store,receipt[1],receipt[2]));return true;}
 const api=attachSessionLifecycle(store);
 if(route==='api/session-trash'&&method==='GET'){send(200,await api.trash());return true;}
 const m=route.match(/^api\/sessions\/([a-zA-Z0-9-]{1,80})\/lifecycle$/);
 if(!m)return false;
 if(method==='GET')send(200,await api.inspect(m[1]));
 else if(method==='POST'&&data?.action==='check-unknown'&&Object.keys(data).sort().join(',')==='action,requestId')send(200,await api.checkUnknown(m[1],data.requestId));
 else if(method==='POST')send(200,await api.change(m[1],data));
 else send(405,{error:'METHOD_NOT_ALLOWED'});
 return true;
}
