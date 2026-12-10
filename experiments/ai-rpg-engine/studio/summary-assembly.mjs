import {nativeEvidenceContext} from './imported-turns.mjs';
import {importedReplayContext} from './imported-turns.mjs';
import {editedHistory,priorEdits} from './output-edits.mjs';
import {composeTimeline} from './memory-composition.mjs';
import {assembleHistoryRequest,earthAssembly} from './history-assembly.mjs';
import {completeHistory} from './branch-archive.mjs';
import {requireSummaryState,sealSummary,activeSummary,SUMMARY_WRAPPER} from './summary-state.mjs';
import {canonical,sha,fail} from '../plugins/catalog.mjs';
import {summaryV2Story,summaryV2State} from './default-summary-v2.mjs';
export const summarySnapshot=(s,state)=>sealSummary({...((state?.summary.requireSummaryState)||requireSummaryState)(s),pending:null,operations:{}});
// Only host-owned raw history and a frozen authorization-derived policy enter here.
export function assembleSummaryRequest(s,input,policy,baseAssembly,state){
 completeHistory(s);const snapshot=summarySnapshot(s,state);
 if(policy.runtimeHash!==s.runtime.hash||policy.summaryRevision!==s.rollingSummary.revision||policy.modelRevision!==s.modelState.revision||!policy.ready)throw fail('SUMMARY_POLICY_NOT_READY');
 const m2=policy.mode==='rolling-summary';
 const v2=policy.summaryVersion===2;
 if(policy.composition){
  const summary=m2?summaryV2State(s):null;
  const story=composeTimeline(s,input,policy,summary,baseAssembly||earthAssembly);
  const selectedTurns=story.timeline.selectedTurns;
  const context={format:2,...(s.outputEdits?.length?{outputEditCount:s.outputEdits.length}:{}),policy:structuredClone(policy),mode:policy.mode,totalTurns:s.turns.length,selectedTurns,selectedRequestIds:selectedTurns.map(n=>s.turns[n-1].requestId),summaryVersionId:null,coveredThrough:story.timeline.largeThrough,summarySnapshot:snapshot,...(summary?{summaryV2Snapshot:summary}:{}),historyConfig:structuredClone(s.historyWindow.config),timeline:story.timeline,sourceHash:sha(canonical(s.history)),requestHash:sha(canonical(story.messages))};
  return {...story,historyPolicy:{config:context.historyConfig,selectedTurns},contextPolicy:{...context,hash:sha(canonical(context))}};
 }
 const original=assembleHistoryRequest(s,input,v2?{...policy.historyPolicy,enabled:false}:policy.historyPolicy,baseAssembly);
 let messages=original.messages,selectedTurns=original.historyPolicy.selectedTurns;
 const v2Story=v2?summaryV2Story(s,original):null;
 if(v2Story){
  ({messages,selectedTurns}=v2Story);
 }else if(m2){
  const T=s.turns.length,active=activeSummary(snapshot);
  if((active?.coveredThrough||0)!==Math.max(0,T-1))throw fail('SUMMARY_COVERAGE_GAP');
  const system={...original.messages[0]};
  if(active)system.content+=SUMMARY_WRAPPER.replace('{summary}',()=>active.effectiveText);
  // Imported turns are outside the local summary's coverage. Retain the
  // imported prefix selected by the history policy when replacing live history.
  const imported=original.messages.slice(1,original.messages.length-1-selectedTurns.length*2);
  messages=[system,...imported,...structuredClone(editedHistory(s).slice(-2)),{role:'user',content:original.current}];
  selectedTurns=T?[T]:[];
 }
 const context={format:1,...(s.outputEdits?.length?{outputEditCount:s.outputEdits.length}:{}),policy:structuredClone(policy),mode:policy.mode,totalTurns:s.turns.length,selectedTurns,selectedRequestIds:selectedTurns.map(n=>s.turns[n-1].requestId),summaryVersionId:m2&&!v2?snapshot.activeVersionId:null,coveredThrough:v2Story?v2Story.state.covered:m2?(activeSummary(snapshot)?.coveredThrough||0):0,summarySnapshot:snapshot,...(v2Story?{summaryV2Snapshot:v2Story.state}:{}),historyConfig:structuredClone(s.historyWindow.config),sourceHash:sha(canonical(s.history)),requestHash:sha(canonical(messages))};
 return {...original,messages,contextPolicy:{...context,hash:sha(canonical(context))}};
}
// This receipt permits reconstruction without consulting today's grants or summary.
export function requireContextEvidence(s,baseAssembly,state){
 state?.guard(s);
 completeHistory(s);
 const active=s;
 for(let position=0;position<active.turns.length;position++){
  const {session:s,index:i}=nativeEvidenceContext(active,position);
  const t=s.turns[i],c=t.contextPolicy,receipt=s.requests?.[t.requestId]||s.provenance?.requestOrigins?.find(o=>o.requestId===t.requestId)?.record||s.source?.requestOrigins?.find(o=>o.requestId===t.requestId)?.record;
  if(!c||!receipt||receipt.status!=='complete')throw fail('SUMMARY_TURN_BINDING_INVALID');
  const {hash,...body}=c;
  if(hash!==sha(canonical(body))||c.totalTurns!==i||c.sourceHash!==sha(canonical(s.history.slice(0,i*2)))||receipt.assemblyHash!==c.requestHash||canonical(receipt.contextPolicy)!==canonical(c)||canonical(t.historyPolicy?.config)!==canonical(c.historyConfig))throw fail('SUMMARY_TURN_BINDING_INVALID');
  const replay=importedReplayContext(s,t.requestId);
  const prefix={...s,importedTurns:replay.importedTurns,outputEdits:priorEdits(replay,c.outputEditCount),history:s.history.slice(0,i*2),turns:s.turns.slice(0,i),rollingSummary:c.summarySnapshot,autoSummaryV2:c.summaryV2Snapshot,historyWindow:{...s.historyWindow,config:c.historyConfig},modelState:{...s.modelState,revision:c.policy.modelRevision}};
  const rebuilt=assembleSummaryRequest(prefix,t.input,c.policy,baseAssembly,state);
  if(rebuilt.contextPolicy.hash!==c.hash||rebuilt.current!==s.history[i*2].content)throw fail('SUMMARY_TURN_BINDING_INVALID');
 }
 return true;
}
export async function commitSummaryStory(target,task,result,baseAssembly,state){
 const s=structuredClone(target);
 const story=task.story;
 if(s.turns.some(t=>t.requestId===task.requestId))throw fail('SUMMARY_DUPLICATE_STORY');
 if(story.contextPolicy.sourceHash!==sha(canonical(s.history))||story.contextPolicy.summarySnapshot.stateHash!==summarySnapshot(s,state).stateHash||story.contextPolicy.requestHash!==task.messagesHash)throw fail('SUMMARY_STORY_SOURCE_CHANGED');
 const model={selectionRevision:s.modelState.revision,selection:structuredClone(task.selection),requestedModel:task.selection.model,actualModel:result.evidence.record.actualModel??null,evidence:structuredClone(result.evidence),mode:s.mode};
 const at=new Date().toISOString();
 s.requests[task.requestId]={status:'complete',selectionRevision:model.selectionRevision,selection:model.selection,assemblyHash:task.messagesHash,contextPolicy:structuredClone(story.contextPolicy),evidence:structuredClone(result.evidence),at};
 s.history.push({role:'user',content:story.current},{role:'assistant',content:result.raw});
 s.turns.push({requestId:task.requestId,input:story.input,raw:result.raw,rawHash:sha(result.raw),at,model,historyPolicy:{config:structuredClone(story.contextPolicy.historyConfig)},contextPolicy:structuredClone(story.contextPolicy)});s.revision++;
 requireContextEvidence(s,baseAssembly,state);for(const key of ['history','turns','requests','revision'])target[key]=s[key];
}
