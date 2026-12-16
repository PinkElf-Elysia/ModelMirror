import {textEvidence} from './text-evidence.mjs';
import {randomUUID} from 'node:crypto';
import {writeFile,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {hash,need} from '../../../agent-core/contracts.mjs';
import {reserve,MODEL} from '../../../agent-core/actions/real/provider.mjs';
import {usageFromSSE,estimateCost} from '../../../harness/measurement.mjs';

const base='http://127.0.0.1:19363/api/rpg/v1/';
const T='core-query-r3', C='published-hall-v1';
const order={'':['A1'],A1:['A2','B1'],A2:['B1'],B1:['B2','C1'],B2:['C1'],C1:[]};
const quote={inputUSD:.00000075,outputUSD:.00000375};
export const read=async path=>JSON.parse(await readFile(path,'utf8'));
export const save=(path,obj)=>writeFile(path,JSON.stringify(obj,null,2),{flag:'wx'});

export async function client({token,dir,cardId,report}){
  need(token.length>=32&&/^hall-[a-f0-9]{48}$/.test(cardId),'LOCAL_BINDING');
  const headers={Authorization:'Bearer '+token,'X-Rpg-Published-Card':cardId};
  const {endpoint}=await read(join(dir,'preflight.json'));
  need(endpoint.tag==='google-ai-studio'&&endpoint.status===0&&endpoint.service_tier===null&&
    +endpoint.pricing.prompt<=quote.inputUSD&&+endpoint.pricing.completion<=quote.outputUSD&&
    +endpoint.pricing.internal_reasoning<=quote.outputUSD,'ENDPOINT_PRICE');
  const selections={};
  for(const profile of [T,C]){
    const response=await fetch(base+'models?profile='+profile,{headers,redirect:'error',signal:AbortSignal.timeout(10000)});
    need(response.ok,'CATALOG_'+response.status);
    const models=(await response.json()).models.filter(m=>m.model===MODEL&&m.available);
    need(models.length===1&&!!models[0].selectionId&&!!models[0].selectionRevision,'SELECTION');
    const s=models[0];
    need(hash(s.parameters)===hash({temperature:.7,top_p:.8,max_tokens:profile===C?16384:8192}),'PARAMETERS');
    selections[profile]=s;
  }
  await save(join(dir,'selections.json'),selections);
  const calls=report.calls;
  return async (slot,request)=>{
    need(order[calls.at(-1)?.slot??''].includes(slot)&&calls.length<5,'NO_RETRY');
    const text=slot==='C1', profile=text?C:T, cap=text ? .10 : .05;
    const {selectionId,selectionRevision,parameters}=selections[profile];
    const payload={sessionId:report.sessionId,requestId:randomUUID(),selectionId,selectionRevision,parameters,...request};
    const {inputBound,reserveMicros}=reserve(payload,quote,{cap,max:parameters.max_tokens});
    need(calls.reduce((n,c)=>n+c.reserveMicros,0)+reserveMicros<=300000,'TOTAL_BUDGET');
    const evidence={slot,requestId:payload.requestId,requestHash:hash(payload),profile,cap,inputBound,reserveMicros,
      start:new Date().toISOString(),maxTokens:parameters.max_tokens,status:'unresolved'};
    calls.push(evidence);
    await save(join(dir,slot+'-request.json'),payload);
    await save(join(dir,slot+'-admission.json'),evidence);
    console.log('Staged '+slot+' / '+reserveMicros+' microUSD limit reserved');
    const t=performance.now();
    const response=await fetch(base+(text?'':'scene/')+'chat/completions?profile='+profile,{
      method:'POST',headers:{...headers,'X-Trial-Slot':slot,'Content-Type':'application/json'},
      body:JSON.stringify(payload),redirect:'error',signal:AbortSignal.timeout(280000)});
    const rawResponse=await response.text();
    evidence.elapsedMs=Math.round(performance.now()-t);
    evidence.http=response.status;
    need(!rawResponse.includes(token)&&Buffer.byteLength(rawResponse)<=32*1024*1024,'UNSAFE_RESPONSE');
    await writeFile(join(dir,slot+'-response.json'),rawResponse,{flag:'wx'});
    const b=JSON.parse(rawResponse);
    const r=b.receipt;
    if(r){
      evidence.receipt=r;
      evidence.status=r.status;
      await save(join(dir,slot+'-receipt.json'),r);
    }
    if(typeof b.raw==='string')await writeFile(join(dir,slot+'-raw.txt'),b.raw,{flag:'wx'});
    if(b.sse){
      await writeFile(join(dir,slot+'-raw.sse'),b.sse,{flag:'wx'});
      const u=usageFromSSE(b.sse);
      evidence.usage=u;
      evidence.estimateMicros=estimateCost(u,{currency:'USD',inputPerMillion:.75,outputPerMillion:3.75});
    }
    need(response.ok&&r?.status==='complete'&&r.dispatched===true&&!r.error,
      'STOP_'+String(r?.error||b.error||b.detail||response.status).replace(/[^a-zA-Z0-9_-]/g,'').slice(0,90));
    need(r.gateway==='rpg_scoped'&&r.retries===0&&r.requestId===payload.requestId&&r.sessionId===payload.sessionId&&
      r.selectionId===selectionId&&r.selectionRevision===selectionRevision&&r.requestedModel===MODEL&&r.actualModel===MODEL&&
      r.requestHash===hash(payload)&&r.rawHash===hash(b.raw)&&r.sseHash===hash(b.sse)&&
      hash(r.parameters)===hash(parameters)&&r.httpStatus===200,'RECEIPT_MISMATCH');
    const u=evidence.usage;
    need(u?.streamComplete&&u.model===MODEL&&u.inputTokens!==null&&u.inputTokens<=inputBound&&
      u.outputTokens!==null&&u.outputTokens<=parameters.max_tokens&&u.issues.length===0&&
      (u.reportedCostMicros??evidence.estimateMicros??Infinity)<=Math.round(cap*1e6),'USAGE_UNVERIFIED');
    if(text){
      need(b.raw.trim()&&!b.message?.tool_calls,'TEXT_REQUIRED');
      evidence.stream=textEvidence(b.sse,b.raw,MODEL);
      evidence.finishReason='stop';
    }else{
      need(r.messageHash===hash(b.message)&&['tool_calls','stop'].includes(b.finishReason),'NATIVE_RECEIPT');
      evidence.finishReason=b.finishReason;
      evidence.toolCalls=(b.message.tool_calls??[]).map(({id,function:fn})=>({id,...fn}));
    }
    const sent=await read(join(dir,slot+'-upstream.json'));
    need(hash(sent.messages)===hash(payload.messages)&&sent.model===MODEL&&
      hash(sent.tools??[])===hash(payload.tools??[])&&!sent.provider.allow_fallbacks,'UPSTREAM_MISMATCH');
    await save(join(dir,slot+'-verified.json'),evidence);
    console.log([slot,'verified',u.totalTokens,'tokens',u.reportedCostMicros,'microUSD',
      ...(evidence.toolCalls??[]).map(c=>c.name)].join(' '));
    return text?b.raw:{status:'completed',finishReason:b.finishReason,message:b.message};
  };
}
