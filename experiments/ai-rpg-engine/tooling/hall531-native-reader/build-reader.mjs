import {createHash} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
const path='/app/studio/memory-assembly.mjs';
const digest=text=>createHash('sha256').update(text).digest('hex');
const baseline=readFileSync(path,'utf8');
if(digest(baseline)!=='567e835aa24a408a143a60e61914efe65c26da5590735d81e321bb7f94f3ca90')throw Error('Unexpected hall531 reader');
const reader=baseline.replace('export function requireMemoryEvidence',`// Replay a retained turn against its generation-time prefix. Receipts, runtime,
 // model configuration and settlement evidence still come from the live session.
function retainedTurnEvidence(active,position){
 const turn=active.turns[position];
 const matches=(active.nativeReplayContexts??[]).filter(context=>context.requests.includes(turn.requestId));
 if(!matches.length)return {session:active,index:position};
 if(matches.length!==1)throw fail('MEMORY_TURN_BINDING_INVALID');
 const [context]=matches;
 const index=context.turns.findIndex(row=>row.requestId===turn.requestId);
 if(index<0||context.turns.filter(row=>row.requestId===turn.requestId).length!==1||
    canonical(context.turns[index])!==canonical(turn)||
    canonical(context.history.slice(index*2,index*2+2))!==canonical(active.history.slice(position*2,position*2+2)))
  throw fail('MEMORY_TURN_BINDING_INVALID');
 const session={...active,turns:context.turns,history:context.history,importedTurns:context.importedTurns,outputEdits:context.outputEdits};
 completeHistory(session);
 return {session,index};
}

export function requireMemoryEvidence`).replace(' for(let i=0;i<s.turns.length;i++){',` const active=s;
 for(let position=0;position<active.turns.length;position++){
  const {session:s,index:i}=retainedTurnEvidence(active,position);`);
if(digest(reader)!=='d150fed509d6b348564388f42cf2f22c6fbefdd9ec16e013fcd896247d1bc3d1')throw Error('Reader differs from the accepted artifact');
writeFileSync(path,reader);
