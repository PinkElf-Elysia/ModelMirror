import {join} from 'node:path';
import {writeFile} from 'node:fs/promises';
import {hash,need} from '../../agent-core/contracts.mjs';
import {decodeSSE} from '../../agent-core/actions/transport.mjs';
import {fail} from '../../plugins/catalog.mjs';
import {receiptMs} from '../generation-http.mjs';

const native='core-query-r3',story='published-hall-v1';
const same=(a,b)=>a!==undefined&&b!==undefined&&hash(a)===hash(b);
const valid=id=>typeof id==='string'&&/^[A-Za-z0-9_-]{1,128}$/.test(id);
const matches=(s,pin)=>s?.model===pin.model&&s.selectionId===pin.selectionId&&
  s.selectionRevision===pin.selectionRevision&&same(s.parameters,pin.parameters);
const group=(cardId,id,op,stage)=>hash(['managed-interpreter/2',cardId,id,op,stage]);
const save=(dir,file,data)=>writeFile(join(dir,file),JSON.stringify(data),{flag:'wx',mode:0o600});

async function readBody(response) {
  need(response.ok&&response.headers.get('content-type')?.includes('application/json'),'MANAGED_BRIDGE_FAILED');
  const chunks=[];
  let bytes=0;
  for await(const c of response.body) {
    bytes+=c.length;
    need(bytes<=4*1024*1024,'MANAGED_BRIDGE_CAPACITY');
    chunks.push(c);
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
}

// No environment switch, browser URL, card data or default fetch can create a
// dispatch path. A trial owner must supply both reviewed profile pins and the
// same private gateway for text and tools. The regular story transport keeps
// its own durable requests, reservation policy and recovery.
export function trialTransport(control,adapter,cardId) {
  const trial=control?.managedTrial;
  if(!trial||!adapter?.channel||trial.channel!==adapter.channel||
    !['simulation','controlled'].includes(trial.channel)||control.enabled!==true||
    typeof control.fetcher!=='function'||typeof control.serviceToken!=='string'||
    control.serviceToken.length<32||!Array.isArray(trial.sources)||!trial.sources.includes(adapter.sourceHash))
    throw fail('MANAGED_TRIAL_DISABLED');
  const {serviceToken}=control;
  const fetcher=(target,options)=>control.fetcher(target,options,adapter.sourceHash);
  const endpoint=new URL(control.baseURL);
  const simulation=trial.channel==='simulation';
  need(endpoint.origin+'/'===endpoint.href && endpoint.protocol==='http:'&&endpoint.hostname==='127.0.0.1'&&
    (simulation?endpoint.port==='1':!!endpoint.port&&typeof trial.authorize==='function'),'MANAGED_TRIAL_ENDPOINT');
  const pins=structuredClone({[native]:trial.native,[story]:trial.story});
  for(const p of Object.values(pins))need(valid(p?.selectionId)&&valid(p.selectionRevision)&&
    typeof p.model==='string'&&Number.isSafeInteger(p.parameters?.max_tokens)&&p.parameters.max_tokens>0,'MANAGED_TRIAL_PIN');
  need(pins[native].model===pins[story].model&&pins[native].selectionId!==pins[story].selectionId,'MANAGED_TRIAL_PIN');
  const {authorize,authorizeSpeech}=trial;
  const headers={Authorization:'Bearer '+serviceToken,'X-Rpg-Published-Card':cardId};
  const api='/api/rpg/v1/';
  const url=(path,profile)=>new URL(api+path+'?profile='+profile,endpoint);
  async function catalogue(profile,options) {
    const result=await readBody(await fetcher(url('models',profile),options));
    const found=result.models?.filter(s=>matches(s,pins[profile])&&s.available===true);
    if(found?.length!==1)throw fail('MANAGED_SELECTION_CHANGED');
    return found[0];
  }
  async function admit(profile,wire,purpose,stageId) {
    const p=pins[profile];
    need(wire.selectionId===p.selectionId&&wire.selectionRevision===p.selectionRevision&&
      same(wire.parameters,p.parameters),'MANAGED_SELECTION_CHANGED');
    if(stageId==='managed-participant')need(simulation&&adapter.participant===true&&trial.participant===true&&
      profile===story&&purpose==='story','MANAGED_APPROVAL_REQUIRED');
    if(stageId==='managed-director')need(simulation&&!adapter.participant&&adapter.evolution===true&&trial.evolution===true&&
      profile===story&&purpose==='story','MANAGED_APPROVAL_REQUIRED');
    if(simulation)return;
    const scope=Object.freeze({profile,purpose,stageId,cardId,requestId:wire.requestId,sessionId:wire.sessionId,
      model:p.model,bytes:Buffer.byteLength(JSON.stringify(wire)),outputLimit:p.parameters.max_tokens,
      requestHash:hash(wire)});
    // A story grant alone cannot start an independent participant request.
    if(stageId==='managed-speaker')need(adapter.voices&&trial.dialogue===true&&profile===story&&
      purpose==='story'&&typeof authorizeSpeech==='function'&&await authorizeSpeech(scope)===true,
      'MANAGED_APPROVAL_REQUIRED');
    need(await authorize(scope)===true,'MANAGED_APPROVAL_REQUIRED');
  }
  // Gate the frozen task before the shared transport marks its slot as sent.
  // A grant is in memory only, and valid once for this exact body. The stock
  // recovery path still owns anything already dispatched.
  const cleared=new Set();
  function stories(transport) {
    return {...transport,...(simulation&&adapter.boundary?{
      // The local published-card selection stores the fixed parameters but
      // omits the catalog capacity. Use only the matched, offline story pin.
      simulatedCapacity(selection){
        const pin=pins[story];
        return matches(selection,pin)&&Number.isSafeInteger(pin.contextLength)&&pin.contextLength>0?pin.contextLength:null;
      }
    }:{}),async execute(task,signal,guard) {
      const {sessionId,requestId,selection,messages}=task;
      const {selectionId,selectionRevision,parameters}=selection;
      const wire={sessionId,requestId,selectionId,selectionRevision,messages,parameters};
      const key=hash(wire);
      if(signal?.aborted)return {dispatched:false,cancelledKnown:true};
      try {
        need(matches(selection,pins[story]),'MANAGED_SELECTION_CHANGED');
        await admit(story,wire,task.purpose,task.stageId);
      } catch(error) {
        return {dispatched:false,failureKnown:true,failureCode:
          error?.code==='MANAGED_SELECTION_CHANGED'?'MANAGED_SELECTION_CHANGED':'MANAGED_APPROVAL_REQUIRED'};
      }
      need(!cleared.has(key),'MANAGED_REQUEST_BUSY');
      cleared.add(key);
      try {return await transport.execute(task,signal,guard);}
      finally {cleared.delete(key);}
    }};
  }
  const scoped={...control,async fetcher(target,options){
    if(options.method==='GET'&&target.href===url('models',story).href)
      return Response.json({models:[await catalogue(story,options)]});
    need(target.href===url('chat/completions',story).href&&options.method==='POST','MANAGED_TRIAL_ROUTE');
    need(cleared.delete(hash(JSON.parse(options.body))),'MANAGED_APPROVAL_REQUIRED');
    return fetcher(target,options);
  }};
  function actions(budget){
    async function pending(id,op) {
      const g=await budget.recover(group(cardId,id,op,0));
      return !!g&&!g.released?.includes(0);
    }
    async function dispatch(s,op,request,stage) {
      need([0,1].includes(stage)&&matches(s.modelState.current,pins[story]),'MANAGED_SELECTION_CHANGED');
      const sessionId=s.id,groupId=group(cardId,sessionId,op,stage);
      const pin=await catalogue(native,{method:'GET',redirect:'error',headers,signal:AbortSignal.timeout(10000)});
      const {selectionId,selectionRevision,parameters}=pin;
      const requestId=hash([groupId,s.revision,s.managed.digest]);
      const wire={sessionId,requestId,selectionId,selectionRevision,parameters,...request};
      const body=JSON.stringify(wire);
      need(Buffer.byteLength(body)<=2*1024*1024&&!body.includes(serviceToken),'MANAGED_ACTION_CAPACITY');
      if(pin.contextLength)need(Buffer.byteLength(body)+parameters.max_tokens+256<=pin.contextLength,'MANAGED_ACTION_CAPACITY');
      const [lease]=await budget.reserve(groupId,sessionId,[{purpose:'story',stageId:stage?'managed-proposal':'managed-interpret'}]);
      let claimed=false;
      try {
        const dir=await budget.resolve(lease,{sessionId,purpose:'story'});
        await save(dir,'managed-request.json',wire);
        await admit(native,wire,'action',lease.stageId);
        await budget.dispatched(lease,requestId,hash(body));
        claimed=true;
        const response=await fetcher(url('scene/chat/completions',native),{method:'POST',redirect:'error',
          headers:{...headers,'Content-Type':'application/json'},body,signal:AbortSignal.timeout(receiptMs)});
        const value=await readBody(response);
        need(!JSON.stringify(value).includes(serviceToken),'CREDENTIAL_ECHO_BLOCKED');
        const {receipt:r,raw,sse,message,finishReason}=value;
        need(r?.gateway==='rpg_scoped'&&r.status==='complete'&&r.dispatched===true&&r.httpStatus===200&&
          r.retries===0&&!r.error&&r.requestId===requestId&&r.sessionId===sessionId&&r.selectionId===selectionId&&
          r.selectionRevision===selectionRevision&&r.requestedModel===pin.model&&r.actualModel===pin.model&&
          same(r.parameters,parameters)&&r.requestHash===hash(wire)&&r.rawHash===hash(raw)&&
          r.messageHash===hash(message)&&r.sseHash===hash(sse),'MANAGED_RECEIPT_INVALID');
        const result=decodeSSE(sse,request.tools);
        need(same(result.message,message)&&result.finishReason===finishReason&&raw===(message.content??''),'MANAGED_STREAM_INVALID');
        await save(dir,'managed-result.json',{raw,sse,message,finishReason,receipt:r});
        return result;
      } catch(error) {
        if(!claimed)await budget.release(lease);
        else throw fail('MANAGED_CALL_UNCONFIRMED',503);
        throw error;
      }
    }
    return {pending,dispatch};
  }
  return {control:scoped,actions,stories};
}
