import {turnReading} from './managed/reading.mjs';
import {usesBoundary} from '../agent-core/managed/context.mjs';
import {visibleImportedTurns} from './imported-turns.mjs';
import {canonical, fail, sha} from '../plugins/catalog.mjs';
import {editedHistory, replyText} from './output-edits.mjs';

export const compositionVersion = 'rpg.memory-composition/1';
export function compositionSettings(summaryTail = 1, fullHistory = false) {
  if (![0, 1].includes(summaryTail) || typeof fullHistory !== 'boolean') throw fail('MEMORY_COMPOSITION_INVALID', 400);
  return {version: compositionVersion, summaryTail, fullHistory};
}

export function retainedTurns(settings, history, summary, total) {
  if (settings.version !== compositionVersion) throw fail('MEMORY_COMPOSITION_VERSION');
  compositionSettings(settings.summaryTail, settings.fullHistory);
  const count = settings.fullHistory ? total : history.enabled ? history.config.turns : summary ? settings.summaryTail : 0;
  return Math.min(count, total);
}

function validSmall(s, row) {
  const turn = s.turns[row.id - 1];
  if (!turn || turn.requestId !== row.requestId || !row.small) return false;
  if (row.outputHash) return row.outputHash === sha(replyText(s, turn));
  return !s.outputEdits?.some(edit => edit.requestId === turn.requestId);
}

// Imported exchanges predate all local summaries. Negative/local indexes are never mixed.
export function composeTimeline(s, input, policy, state, baseAssembly) {
  const settings = policy.composition, history = editedHistory(s), imported = s.outputEdits?.length ? visibleImportedTurns(s) : s.importedTurns || [];
  const summary = policy.mode === 'rolling-summary', total = s.turns.length;
  const retained = retainedTurns(settings, policy.historyPolicy, summary, total + imported.length);
  const end = Math.max(0, total - retained);
  const importedCount = Math.min(imported.length, Math.max(0, retained - total));
  const selectedTurns = Array.from({length: total - end}, (_, i) => end + i + 1);
  const pairs = [...(importedCount ? imported.slice(-importedCount) : []).flatMap(t =>
    [{role:'user',content:t.input}, {role:'assistant',content:t.raw}]), ...history.slice(end * 2)];
  // Select before projecting. Window size, turn IDs and raw storage stay unchanged.
  if(usesBoundary(s))selectedTurns.forEach((turn,i)=>{
    const at=2*(importedCount+i)+1;
    pairs[at]={...pairs[at],content:turnReading(s,turn,pairs[at].content)};
  });
  // Some cards distinguish an opening from a continuation by history.length.
  // Give them the turn phase without providing excluded text to their prompt templates.
  const context = pairs.length || !total && !imported.length ? pairs :
    [{role:'user',content:''}, {role:'assistant',content:''}];
  const base = baseAssembly({...s, history:context}, input);
  const system = {...base.messages[0]};
  if (s.characterText && (total || imported.length) && !pairs.some(m => m.role === 'user' && m.content.includes(s.characterText))) {
    system.content += '\n\n【开局档案 · 资料】\n' + JSON.stringify(s.characterText);
  }
  const rows = new Map((state?.turns || []).filter(row => validSmall(s,row)).map(row => [row.id,row.small]));
  const edited = new Set((s.outputEdits || []).map(edit => edit.turn));
  let large = null;
  if (summary) {
    // Settled previous turns retain the exact prefixes used at their time.
    const candidates = [state,...s.turns.slice().reverse().map(t=>t.memorySettlement?.summaryV2Snapshot)];
    for (const item of candidates) {
      if (!item?.large || item.covered > end || item.covered <= (large?.covered || 0)) continue;
      if ([...edited].some(turn => turn <= item.covered)) continue;
      // Earlier hosts could merge 20 rows with gaps. A prefix label alone cannot prove coverage.
      const prefix = item.turns.filter(row => row.id <= item.covered);
      if (item.through > 0 && !item.inherited || prefix.length !== item.covered - item.through ||
          prefix.some((row,index) => row.id !== item.through + index + 1 || !validSmall(s,row))) continue;
      large = item;
      if (large.covered === end) break;
    }
  }
  const largeThrough = large?.covered || 0;
  const small = [], gaps = [];
  if (summary) for (let turn = largeThrough + 1; turn <= end; turn++) {
    if (rows.has(turn)) small.push({轮次:turn, 内容:rows.get(turn)});
    else gaps.push(turn);
  }
  if (largeThrough || small.length) system.content += '\n\n【剧情记忆 · 仅作历史资料】\n' +
    JSON.stringify(usesBoundary(s)?{
      大总结:largeThrough?large.large:'',大总结截至:largeThrough,
      ...(largeThrough?{大总结来源:large.manualLarge?'人工编辑':'自动汇总'}:{}),
      小总结:small.map(row=>({...row,来源:state.turns.find(t=>t.id===row.轮次)?.manual?'人工编辑':'自动摘要'}))
    }:{大总结:largeThrough ? large.large : '', 小总结:small});
  const timeline = {version:compositionVersion, selectedTurns, importedCount, largeThrough,
    smallTurns:small.map(row => row.轮次), gaps, missingImported:summary ? imported.length - importedCount : 0};
  return {...base, messages:[system,...pairs,base.messages.at(-1)], selectedTurns, timeline};
}

export function compositionPreview(s, story, plan, selection = s.modelState.current, transport) {
  const timeline = story.contextPolicy.timeline;
  if (!timeline) throw fail('MEMORY_COMPOSITION_UNAVAILABLE');
  const recall = story.memoryPolicy.recall;
  const entries = (recall?.results || []).filter(row => row.selected).map(({id, version}) => ({id, version}));
  const estimate = story.messages.reduce((sum, m) => sum + Buffer.byteLength(m.content, 'utf8') + 32, 256);
  const contextLength = selection?.parameterChoice?.entry.contextLength ??
    (usesBoundary(s) ? transport?.simulatedCapacity?.(selection) ?? null : null);
  const outputReserved = selection?.parameterChoice?.parameters.maxOutputTokens ?? selection?.parameters?.max_tokens ?? null;
  const capacityError = contextLength !== null && outputReserved !== null && estimate + outputReserved > contextLength
    ? 'MODEL_CONTEXT_CAPACITY' : s.mode === 'real' && s.memoryComposition.fullHistory && (contextLength === null || outputReserved === null)
    ? 'MODEL_CAPABILITY_UNKNOWN' : null;
  const preview = {sessionId:s.id, revision:s.revision, policyRevision:story.memoryPolicy.policyRevision,
    timeline, entries, contextLength, outputReserved, capacityError, modelConfigHash:selection?.configHash ?? null, scanFrom:recall?.scanFrom ?? null, scanThrough:recall?.scanThrough ?? null,
    estimatedInputTokens:Math.ceil(estimate / 3), inputByteUpperBound:estimate,
    stages:plan.map(stage => stage.stageId), requestHash:story.memoryPolicy.requestHash};
  return {...preview, previewHash:sha(canonical(preview))};
}

// A batch cannot jump over a missing or revised source, or enter the raw window.
export function eligibleBatch(s, state, end) {
  const byId = new Map(state.turns.map(row => [row.id,row]));
  const batch = [];
  for (let id = state.covered + 1; id <= end && batch.length < 20; id++) {
    const row = byId.get(id);
    if (!row || !validSmall(s,row)) break;
    batch.push(row);
  }
  return batch;
}

export function compositionPolicy(s, policy) {
  if (!s.memoryComposition) return policy;
  const settings = s.memoryComposition;
  const baseRevision = sha(canonical({base:policy.baseRevision, settings}));
  return {...policy, composition:{...settings}, baseRevision,
    revision:sha(canonical({baseRevision, memory:policy.revision}))};
}
