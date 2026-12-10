import {isImportedId} from './imported-turns.mjs';
import {compositionSettings} from './memory-composition.mjs';
import {SummaryBranchArchive} from './summary-branch-archive.mjs';
import {initialModelState} from './model-runtime.mjs';
import {initialHistoryState} from './history-state.mjs';
import {requireSummaryState} from './summary-state.mjs';
import {requireMemoryEvidence,standbyMemoryTasks,requireMemorySnapshot} from './memory-assembly.mjs';
import {canonical,fail} from '../plugins/catalog.mjs';
export class MemoryBranchArchive extends SummaryBranchArchive{
 constructor(directory,profile=null){super(directory);this.profile=profile;}
 verify(s){return this.profile?this.profile.context.verifyMemory(s):requireMemoryEvidence(s);}
 verifySummary(s){return this.profile?this.profile.state.summary.requireSummaryState(s):requireSummaryState(s);}
 prepare(source,input){
  if(isImportedId(input.turn)&&source.runtime?.format===5){
   this.verify(source);
   const importedSource=input.useComposition?{...source,memoryComposition:source.memoryComposition??compositionSettings()}:source;
   return super.prepare(importedSource,input);
  }
  if(source.runtime?.format!==5)return super.prepare(source,input);
  this.verify(source);const at=source.turns[input.turn-1];if(!at?.memorySettlement)throw fail('BRANCH_MEMORY_NOT_SETTLED');
  const snapshot=requireMemorySnapshot(at.memorySettlement.snapshot,source.turns.slice(0,input.turn),this.profile?.state);
  const projected={...source,modelState:initialModelState(at.model.selection),historyWindow:initialHistoryState(at.contextPolicy.historyConfig),rollingSummary:structuredClone(at.contextPolicy.summarySnapshot),memoryPalace:structuredClone(snapshot.library),memoryTasks:standbyMemoryTasks(snapshot.config)};
  if(input.useComposition||source.memoryComposition){
   projected.memoryComposition=structuredClone(at.contextPolicy.policy.composition||compositionSettings());
  }
  delete projected.summaryTasks;delete projected.memoryLegacyInputs;
  if(at.memorySettlement.summaryV2Snapshot)projected.autoSummaryV2=structuredClone(at.memorySettlement.summaryV2Snapshot);
  else delete projected.autoSummaryV2;
  const envelope=super.prepare(projected,input);this.verifySummary(envelope.session);this.verify(envelope.session);return envelope;
 }
 async read(id){
  const e=await super.read(id);if(e.session.runtime?.format!==5)return e;
  const frozen={...e.snapshot.configuration,...e.snapshot,revision:e.snapshot.source.revision,requests:{}};this.verify(frozen);this.verify(e.session);this.verifySummary(e.session);
  if(isImportedId(e.operation.input.turn))return e;
  const at=e.snapshot.turns.at(-1),config=e.snapshot.configuration,settled=at?.memorySettlement?.snapshot;
  if(canonical(config.autoSummaryV2??null)!==canonical(at?.memorySettlement?.summaryV2Snapshot??null))throw fail('BRANCH_SUMMARY_V2_ORIGIN_MISMATCH');
  if(!settled||'summaryTasks' in config||'memoryLegacyInputs' in config||canonical(config.memoryPalace)!==canonical(settled.library)||canonical(config.memoryTasks)!==canonical(standbyMemoryTasks(settled.config))||canonical(config.rollingSummary)!==canonical(at.contextPolicy.summarySnapshot)||canonical(config.historyWindow)!==canonical(initialHistoryState(at.contextPolicy.historyConfig))||canonical(config.modelState)!==canonical(initialModelState(at.model.selection))||canonical(e.session.modelState?.timeline?.[0]?.choice)!==canonical(at.model.selection))throw fail('BRANCH_MEMORY_ORIGIN_MISMATCH');
  return e;
 }
}
