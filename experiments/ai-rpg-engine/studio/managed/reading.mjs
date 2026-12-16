import {need} from '../../agent-core/contracts.mjs';
import {directAdapterVersion,engineVersion,usesBoundary,spokenHistory,speechForTurn} from '../../agent-core/managed/context.mjs';
import {packs} from './packs.mjs';
import {withoutLedger} from './panels.mjs';

// Derived task inputs only. Never use these values to reconstruct a receipt,
// to replace stored source text, or to determine the contents of known[].
export function narrativeCopy(s,text) {
  if(!usesBoundary(s)||s.managed.binding.adapterVersion===directAdapterVersion)return text;
  const pack=packs.find(p=>p.sha===s.managed.binding.sourceHash);
  need(pack?.ledger,'MANAGED_PROMPT_MISMATCH');
  const raw=withoutLedger(text,pack.ledger);
  const cleaned=s.managed.binding.adapterVersion===engineVersion?withoutLedger(raw,pack.memory):raw;
  return cleaned.trim()?cleaned:'【本轮无可用旁白】';
}

export function turnReading(s,turn,text) {
  if(!usesBoundary(s))return text;
  return spokenHistory(narrativeCopy(s,text),speechForTurn(s,turn));
}

export function memoryOrigin(entry) {
  const row=entry.revisions.findLast(r=>r.source.kind==='model'||r.source.action!=='protect');
  const {kind,sourceTurns}=row.source;
  return {kind,...(kind==='model'?{sourceTurns:[...sourceTurns]}:{})};
}

// Keep the plugin order and limits. Link recalled text back to the precise
// revision selected from the frozen library, including manual replacements.
export function attributedRecall(entries,recall) {
  const selected=recall.record.results.filter(r=>r.selected);
  return recall.entries.map((text,i)=>{
    const {id,version}=selected[i];
    const entry=entries.find(e=>e.id===id&&e.version===version);
    need(entry&&entry.value.name===text.name&&entry.value.content===text.content,'MANAGED_RECALL_BINDING');
    return {...text,source:memoryOrigin(entry)};
  });
}
