// A read-only view for the ordinary player. Only the last assembled request
// and its verified snapshots are used. No re-run of book matching or plugins.
import {need} from '../../agent-core/contracts.mjs';
import {contextVersion,engineVersion,sceneVersion,speechForTurn} from '../../agent-core/managed/context.mjs';
import {memoryOrigin} from './reading.mjs';

function summaries(s,policy){
  const {largeThrough,smallTurns}=policy.timeline;
  const snap=policy.summaryV2Snapshot;
  if(!snap)return null;
  const rows=[];
  if(largeThrough){
    // Full history settings may have changed after an older large summary.
    const candidates=[snap,...s.turns.slice(0,-1).reverse().map(t=>t.memorySettlement?.summaryV2Snapshot)];
    const found=candidates.find(i=>i?.covered===largeThrough&&i.large);
    need(found,'MANAGED_SUMMARY_ORIGIN');
    rows.push({from:1,to:largeThrough,manual:!!found.manualLarge,text:found.large});
  }
  for(const turn of smallTurns){
    const row=snap.turns.find(t=>t.id===turn);
    need(row,'MANAGED_SUMMARY_ORIGIN');
    rows.push({from:turn,to:turn,manual:!!row.manual,text:row.small});
  }
  return rows;
}

function recalled(policy){
  if(!policy.enabled)return null;
  return policy.recall.results.filter(r=>r.selected).map(({id,version})=>{
    const entry=policy.usedSnapshot.library.entries.find(e=>e.id===id&&e.version===version);
    need(entry,'MANAGED_RECALL_BINDING');
    return {id,version,name:entry.value.name,text:entry.value.content,...memoryOrigin(entry)};
  });
}

export function readingBasis(s,frame,voices,action) {
  const version=s.managed.binding.adapterVersion===engineVersion?sceneVersion:contextVersion;
  const next={revision:action.revision,unread:action.receipts.map(e=>e.number),prior:action.prior.map(e=>e.number)};
  const turn=s.turns.length;
  if(!turn)return {version,next,used:null};
  const {contextPolicy:p,memoryPolicy:m}=s.turns.at(-1);
  const opening=speechForTurn(s,turn);
  const known=opening?voices.briefAt(s,turn,opening.speaker).known:[];
  const history=p.timeline.selectedTurns.map(n=>({turn:n,speech:speechForTurn(s,n)}));
  const used={...frame(s,turn),opening,known,history,summary:summaries(s,p),gaps:p.timeline.gaps,
    memory:recalled(m),requestHash:m.requestHash};
  return {version,next,used};
}
