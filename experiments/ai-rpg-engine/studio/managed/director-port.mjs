import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {hash,need} from '../../agent-core/contracts.mjs';
import {decodeSSE} from '../../agent-core/actions/transport.mjs';
import {readStructuredObject} from '../../agent-core/managed/structured-output.mjs';
import {beginOpportunity,beginParticipant} from '../../agent-core/managed/ledger.mjs';

// Use the same pinned local text transport as an independent speaker. The
// ticket and opaque request ids stay with the host, outside model messages.
async function ask(transport,s,request,signal,stageId,ticket){
  const {budget}=transport,sessionId=s.id,selection=s.modelState.current;
  const {version,stamp,inputHash}=ticket;
  need(hash(request)===inputHash&&ticket.session===sessionId,'MANAGED_TASK_STALE');
  const groupId=hash([version,sessionId,stamp]);
  const requestId=hash([stageId,groupId,selection,inputHash]);
  const [lease]=await budget.reserve(groupId,sessionId,[{stageId,purpose:'story'}]);
  let out;
  try{
    out=await transport.execute({sessionId,requestId,messages:request.messages,selection,lease,stageId,purpose:'story'},
      signal,action=>action());
  }catch(e){
    if(!await budget.wasDispatched(lease))await budget.release(lease);
    throw e;
  }
  if(!out?.dispatched){await budget.release(lease);return null;}
  const record=out.evidence?.record;
  need(record?.status==='complete'&&record.sessionId===sessionId&&record.requestId===requestId&&
    record.actualModel===selection.model&&record.rawHash===hash(out.raw),'MANAGED_TASK_UNKNOWN');
  const location=await budget.resolve(lease,{sessionId,purpose:'story'});
  const raw=await readFile(join(location,'response.sse'),'utf8');
  try{
    const parsed=decodeSSE(raw,[]);
    if(parsed.finishReason!=='stop'||parsed.message.content!==out.raw||parsed.message.tool_calls?.length)return null;
    return readStructuredObject(out.raw);
  }catch{return null;}
}

export async function chooseOpportunity(store,managed,s,data){
  need(managed.evolution===true&&managed.channel==='simulation','OPPORTUNITY_DISABLED');
  return select(store,managed,s,data,beginOpportunity,'managed-director',m=>m.decision.ticket);
}

export async function chooseParticipant(store,managed,s,data){
  need(managed.participant===true&&managed.channel==='simulation','PARTICIPANT_DISABLED');
  return select(store,managed,s,data,beginParticipant,'managed-participant',m=>m.intents.at(-1).ticket);
}

// The transport, write-ahead checkpoint and late-response fence are shared.
// Decision records, authority and task inputs remain separate.
async function select(store,managed,s,data,begin,stageId,ticket){
  const {rules}=managed.resolve(s.managed.preset);
  const task=begin({ledger:s.managed,rules,sessionId:s.id,turnCount:s.turns.length,data});
  if(!task.request)return task.finish();
  // This is a consumption marker, not a tentative world event. A hard stop
  // after this write leaves a queryable result and cannot issue a new attempt.
  const checkpoint=task.finish(null,true);
  s.managed=checkpoint.ledger;
  s.revision++;
  managed.verify(s);
  await store.write(s);
  const controller=new AbortController();
  let timer,answer;
  try{
    answer=await Promise.race([ask(store.control,s,task.request,controller.signal,stageId,ticket(s.managed)),
      new Promise((_,reject)=>{timer=setTimeout(()=>{controller.abort();reject(Error('timeout'));},25000);})]);
  }catch{
    return {persisted:true,result:checkpoint.result};
  }finally{clearTimeout(timer);}
  const latest=await store.read(s.id);
  if(latest.revision!==s.revision||latest.managed?.digest!==s.managed.digest)
    return {persisted:true,result:checkpoint.result};
  return task.finish(answer);
}
