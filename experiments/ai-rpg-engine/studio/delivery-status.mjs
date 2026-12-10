import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {sha} from '../plugins/catalog.mjs';

// Only disclose the numeric upstream status of the exact receipt already bound to this task.
export async function deliveryStatus(store,id,operationId){
 const session=await store.read(id);
 const op=session.summaryTasks?.operations?.[operationId]??session.memoryTasks?.operations?.[operationId];
 if(op?.status!=='unknown')return {upstreamStatus:null};
 const task=op.tasks?.findLast(t=>t.status==='unknown'&&t.purpose==='story');
 const evidence=task?.output?.evidence;
 if(!evidence||!/^([a-z0-9-]+)\/slot-[0-9]+\/result\.json$/.test(evidence.ref)||!/^[a-f0-9]{64}$/.test(evidence.sha256))return {upstreamStatus:null};
 const roots=[join(store.directory,'real-dispatches'),join(store.directory,'dispatches')];
 for(const root of roots){
  let bytes;
  try{bytes=await readFile(join(root,evidence.ref));}catch(error){if(error.code==='ENOENT')continue;throw error;}
  if(sha(bytes)!==evidence.sha256)continue;
  const result=JSON.parse(bytes),r=result.receipt;
  if(result.sessionId===id&&result.requestId===task.requestId&&r?.dispatched===true&&
     r.requestHash===result.controlRequestHash&&r.runId===evidence.record?.runId&&r.attemptId===evidence.record?.attemptId&&
     r.error==='rpg_upstream_http'&&Number.isInteger(r.httpStatus)&&r.httpStatus>=400&&r.httpStatus<=599)
    return {upstreamStatus:r.httpStatus};
 }
 return {upstreamStatus:null};
}
