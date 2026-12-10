import {canonical,sha} from '../plugins/catalog.mjs';

const keyPattern = /^txt-([1-9]\d{0,2})-([a-f0-9]{64})$/;
export const isImportedId = key => typeof key === 'string' && keyPattern.test(key);
export function importedId(session,index) {
  const row = session.importedTurns?.[index];
  if (!row || !Number.isSafeInteger(index) || index < 0) return null;
  const originalIndex = row.originalIndex ?? index;
  const digest = sha(canonical([session.transcriptDigest ?? null,originalIndex,row.input,row.raw]));
  return 'txt-' + (originalIndex+1) + '-' + digest;
}
export function importedIndex(session,key) {
  if (!isImportedId(key)) return -1;
  const originalIndex = Number(keyPattern.exec(key)[1])-1;
  const index = session.importedTurns?.findIndex((row,i)=>(row.originalIndex ?? i)===originalIndex) ?? -1;
  return importedId(session,index) === key ? index : -1;
}
export function visibleImportedTurns(session,render) {
  return (session.importedTurns ?? []).map((row,index) => {
    const requestId = importedId(session,index);
    const edit = session.outputEdits?.findLast(e => e.requestId === requestId);
    const raw = edit?.text ?? row.raw;
    return {...row,raw,requestId,...(edit ? {outputEdited:true} : {}),...(render ? {html:render(raw)} : {})};
  });
}

export function branchOrdinal(session) {
  const origin=session.provenance;
  return origin.importedTurn ? origin.turn : origin.turn+(session.importedTurns?.length??0);
}

export function importedReplayContext(session,requestId){
  const context=session.importedReplayContexts?.find(entry=>entry.requests.includes(requestId));
  return context ? {...session,importedTurns:context.importedTurns,outputEdits:context.outputEdits} : session;
}

// A retained provider receipt binds the history that actually preceded its send.
export function nativeEvidenceContext(active,index){
  const turn=active.turns[index];
  const matches=(active.nativeReplayContexts??[]).filter(entry=>entry.requests.includes(turn.requestId));
  if(!matches.length)return {session:active,index};
  if(matches.length!==1)throw Error('NATIVE_TURN_EVIDENCE_INVALID');
  const [saved]=matches;
  const original=saved.turns.findIndex(row=>row.requestId===turn.requestId);
  if(original<0||saved.turns.filter(row=>row.requestId===turn.requestId).length!==1||
    canonical(saved.turns[original])!==canonical(turn)||
    canonical(saved.history.slice(original*2,original*2+2))!==canonical(active.history.slice(index*2,index*2+2)))
    throw Error('NATIVE_TURN_EVIDENCE_INVALID');
  const session={...active,turns:saved.turns,history:saved.history,
    importedTurns:saved.importedTurns,outputEdits:saved.outputEdits};
  return {session,index:original};
}
