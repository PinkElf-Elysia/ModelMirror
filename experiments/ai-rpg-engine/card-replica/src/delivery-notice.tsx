import {useEffect,useState} from 'react';
import {api} from './session-client';

export function endedDelivery(error?:string){
 return error==='SUMMARY_TASK_RESULT_UNKNOWN'||error==='MEMORY_TASK_RESULT_UNKNOWN';
}

export function DeliveryNotice({sessionId,operationId}:{sessionId:string;operationId:string}){
 const key=sessionId+'/'+operationId;
 const [result,setResult]=useState<{key:string;code:number}|null>(null);
 useEffect(()=>{
  let active=true;
  api('sessions/'+sessionId+'/delivery-status/'+encodeURIComponent(operationId)).then(({upstreamStatus})=>{
   if(active&&Number.isInteger(upstreamStatus)&&upstreamStatus>=400&&upstreamStatus<=599)setResult({key,code:upstreamStatus});
  }).catch(()=>{});
  return ()=>{active=false;};
 },[sessionId,operationId,key]);
 const code=result?.key===key?result.code:null;
 return <span data-delivery-ended>{code?'上游服务返回 HTTP '+code+(code===503?'（服务暂不可用）。':'。'):'未收到完整的网关回复。'}页面已停止等待，本轮未入档。供应商是否执行、是否计费仍待确认。</span>;
}
