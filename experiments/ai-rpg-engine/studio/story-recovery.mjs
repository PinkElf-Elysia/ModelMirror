import {canonical, sha, fail} from '../plugins/catalog.mjs';
import {settleMemoryStory} from './memory-assembly.mjs';
import {reservationId} from './memory-budget.mjs';

const unsettled = status => status === 'pending' || status === 'unknown';

export function hasUnsettledWork(s) {
 return Object.values(s.requests || {}).some(r => unsettled(r.status)) ||
  !!(s.historyWindow?.pending || s.memoryPalace?.pending || s.rollingSummary?.pending || s.memoryTasks?.pendingSettings) ||
  ['memoryTasks', 'summaryTasks'].some(name => Object.values(s[name]?.operations || {}).some(o => unsettled(o.status))) ||
  Object.entries(s.memoryLegacyInputs || {}).some(([key, o]) => o.status === 'prepared' && !s.summaryTasks?.operations?.[key]);
}

export async function cancelledSummaryRetry(s, store) {
 const key = s.memoryTasks?.blocked;
 const op = s.memoryTasks?.operations?.[key];
 const turn = s.turns.at(-1);
 if (!op || !turn || hasUnsettledWork(s) || store.running.has(s.id) || s.summaryTasks?.blocked ||
     op.kind !== 'send' || op.comparison || op.status !== 'cancelled' || !op.cancelRequested ||
     op.error !== 'CANCELLED_BEFORE_DISPATCH' || op.blockedPurpose !== 'summary' ||
     op.input.operationId !== key || op.plan[0]?.stageId !== 'story' ||
     op.plan[1]?.stageId !== 'round-summary-small' || op.tasks.length !== 1 || op.releaseErrors?.length ||
     op.skipped?.length || !store.control?.budget?.wasDispatched) return null;
 const [story] = op.tasks, lease = op.leases[1], output = story.output, receipt = output?.evidence?.record;
 if (story.stageId !== 'story' || story.status !== 'complete' || story.requestId !== turn.requestId ||
     output?.finishReason !== 'stop' || receipt?.status !== 'complete' || receipt.sessionId !== s.id ||
     receipt.requestId !== turn.requestId || receipt.rawHash !== sha(turn.raw) || output.raw !== turn.raw ||
     s.requests[turn.requestId]?.status !== 'complete' || !lease || lease.sessionId !== s.id ||
     lease.stageId !== 'round-summary-small' || lease.purpose !== 'summary' || lease.index !== 1 ||
     lease.groupId !== reservationId(s.id, key)) return null;
 try { if (await store.control.budget.wasDispatched(lease) !== false) return null; }
 catch { return null; }
 return {operationId:key, turn:s.turns.length, requestId:turn.requestId};
}

export function unresolvedOperation(s, key) {
 for (const name of ['memoryTasks','summaryTasks']) {
  const op = s[name]?.operations?.[key];
  if (op && unsettled(op.status) && !op.comparison &&
      op.tasks.some(t => unsettled(t.status) && ['story','summary','compression'].includes(t.purpose))) return op;
 }
 return null;
}

// The archived pre-change version keeps original status and output, including leases and receipts.
// Only local adoption is cancelled. Never release budget or mark a missing provider receipt failed.
export function abandonOperation(s, key, cardState) {
 for (const name of ['memoryTasks','summaryTasks']) {
  const state = s[name], op = state?.operations?.[key];
  if (!op || !unsettled(op.status)) continue;
  if (op.comparison) throw fail('COMPARISON_RECOVERY_REQUIRED');
  op.status = 'cancelled'; op.cancelRequested = true; op.error = 'USER_ABANDONED_UNKNOWN';
  for (const t of op.tasks) if (unsettled(t.status)) t.status = 'cancelled';
  // Keep a missing v2 row addressable by the existing explicit regenerate action.
  if (state.blocked === key && !op.tasks.some(t => t.stageId === 'round-summary-small' && t.status === 'cancelled')) state.blocked = null;
  const {hash, ...body} = state;
  state.hash = sha(canonical(body));
  if (s.runtime?.format === 5) settleMemoryStory(s, op, cardState);
 }
 // These IDs are not reusable even on a rewind to before the abandoned operation.
 // A summary failure may belong to a send whose story was already published.
 if (!s.turns.some(t => t.requestId === key) &&
     ![s.memoryTasks,s.summaryTasks].some(q => q?.operations?.[key]?.tasks.some(t => t.purpose === 'story' && t.status === 'complete'))) {
  s.dismissedRequests = {...s.dismissedRequests,[key]:true};
  if (s.requests[key] && unsettled(s.requests[key].status)) s.requests[key].status = 'cancelled';
 }
 s.abandonedUnknownRequests = {...s.abandonedUnknownRequests,[key]:true};
}
