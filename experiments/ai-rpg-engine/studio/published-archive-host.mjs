import {readFile} from 'node:fs/promises';
import {isAbsolute, join} from 'node:path';
import {canonical, sha, fail, loadReviewedPlugins, loadReviewedCatalog, TRANSCRIPT_ID, ILLUSTRATIONS_ID} from '../plugins/catalog.mjs';
import {createPluginService} from '../plugins/host.mjs';
import {createCardContext} from './card-context.mjs';
import {createCardState} from './card-state.mjs';
import {createModelPolicy} from './card-model-policy.mjs';
import {createMemoryTransport} from './published-memory-transport.mjs';
import {withManagedStore} from './managed/host.mjs';
import {trialTransport} from './managed/trial-transport.mjs';
import {publishedDescriptorMatches} from './managed/compat.mjs';
import {createMemoryStoreClass} from './memory-session-store.mjs';
import {setupHash} from './runtime-binding.mjs';
import {createCardHttp} from '../god-card/lib/http.mjs';
import {safeHtml} from '../card-replica/lib/render.mjs';
import {preferredStoryModel, sharedStoryModels, storyParameters} from './shared-models.mjs';
import {createMemoryBudget} from './published-memory-budget.mjs';
import {createControlledProvider} from './published-controlled-provider.mjs';
import {models as builtInModels} from './provider.mjs';
import {SUMMARY_INSTRUCTION} from './summary-state.mjs';
import {COMPRESSION_INSTRUCTION} from './summary-compression.mjs';
import {MEMORY_INSTRUCTION} from './memory-task-state.mjs';

const parameters = Object.freeze({temperature:0.7,top_p:0.8,max_tokens:16384});
function dispatchDirectory(control) {
  if (!control || typeof control.publishedDispatchDirectory !== 'string' || !isAbsolute(control.publishedDispatchDirectory)) throw fail('PUBLISHED_BUDGET_DIRECTORY_REQUIRED');
  return control.publishedDispatchDirectory;
}
function offlineReply(instruction) {
  if (instruction === MEMORY_INSTRUCTION) return '{"operations":[]}';
  if (instruction === SUMMARY_INSTRUCTION) return '离线摘要样例。';
  if (instruction === COMPRESSION_INSTRUCTION) return '离线压缩样例。';
  return '离线演示：开局档案与当前输入已送达本地会话。';
}
function localControl(directory, models, managedReply) {
  return {publishedDispatchDirectory:join(directory,'offline-plugin-dispatches'), baseURL:'http://127.0.0.1:1/', enabled:true,limit:100,
    serviceToken:'offline-fixture-not-a-credential-published-archive',
    async fetcher(_url, options) {
      if(options.method==='GET')return Response.json({models});
      const body=JSON.parse(options.body), model=models.find(m=>m.selectionId===body.selectionId)?.model;
      if(!model)throw fail('MODEL_SELECTION_UNAVAILABLE');
      const raw=await managedReply?.(body)??offlineReply(body.messages[0].content);
      const sse='data: '+JSON.stringify({choices:[{delta:{content:raw},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n';
      return Response.json({raw,sse,receipt:{gateway:'rpg_scoped',sessionId:body.sessionId,requestId:body.requestId,selectionId:body.selectionId,selectionRevision:body.selectionRevision,requestedModel:model,actualModel:model,parameters:body.parameters,status:'complete',error:null,dispatched:true,retries:0,requestHash:sha(canonical(body)),rawHash:sha(raw),sseHash:sha(sse)}});
    }
  };
}

export async function createPublishedArchiveHost(directory, control, {card, autoSummaryV2=false, pluginFeatures={}, managed=null}) {
  if(managed && control && !managed.channel)throw fail('MANAGED_OFFLINE_ONLY');
  const trial=managed?.channel||control?.managedTrial?trialTransport(control,managed,card.cardId):null;
  if(trial)control=trial.control;
  const {cardId,name,workId,versionId,configurationHash}=card;
  if(cardId!=='hall-'+sha(workId+'/'+versionId).slice(0,48))throw fail('PUBLISHED_ARCHIVE_REFERENCE_INVALID');
  const mode=control?'real':'offline';
  const models=(control?sharedStoryModels:['offline/'+cardId+'-a','offline/'+cardId+'-b']).map((model,i)=>({
    model,name:control?model:'离线演示 '+(i+1),available:true,parameters:storyParameters(model,parameters),selectionId:'offline-'+i,selectionRevision:'v1'
  }));
  const modelPolicy=createModelPolicy({cardId,parametersFor:model=>models.find(m=>m.model===model)?.parameters});
  const options=control||localControl(directory,models,managed&&asyncManagedReply);
  async function asyncManagedReply(body) {
    const s=await store.read(body.sessionId);
    return s.managed?managed.reply(body.messages):null;
  }
  const baseTransport=await createMemoryTransport({...options,directory:dispatchDirectory(options),cardId,parameterProfile:'published-hall-v1',modelPolicy,catalogModels:models.map(m=>m.model)});
  const transport=trial?trial.stories(baseTransport):baseTransport;
  if(!control)transport.supportsOffline=true;
  const selected=preferredStoryModel(await transport.catalog(),models);
  if(!selected)throw fail('CARD_MODEL_UNAVAILABLE');
  const initial=modelPolicy.controlledChoice(selected),state=createCardState(modelPolicy);
  const context=createCardContext({cardId,state,assemble:managed?.assemble??card.assemble});
  const artifacts=['published-archive-host.mjs','published-archive-card.mjs','published-archive-worldbook.mjs','published-controlled-provider.mjs','published-memory-transport.mjs','published-memory-budget.mjs'];
  async function adapterHash(){return sha(canonical(await Promise.all(artifacts.map(async file=>sha(await readFile(new URL(file,import.meta.url)))))));}
  const descriptor={format:5,cardId,mode,workId,versionId,configurationHash,systemHash:sha(card.system),adapterHash:await adapterHash()};
  const runtime={descriptor,hash:sha(canonical(descriptor)),async verify(){if(await adapterHash()!==descriptor.adapterHash)throw fail('RUNTIME_CHANGED');}};
  const profile={runtime,state,context,modelPolicy,initialSelection:()=>structuredClone(initial),
    create(data){if(typeof data?.opening!=='string'||data.opening.length>20000)throw fail('OPENING_INVALID',400);
      return {cardId,mode,name,characterText:data.opening,world:null,params:{}};},
    bind:s=>({format:5,descriptor,hash:runtime.hash,setupHash:setupHash(s)}),
    project(s) {
      if(!managed)return {};
      const view=managed.view(s);
      return view?{managed:view}:{};
    },
    status(s) {
      const compatible=s.cardId===cardId&&s.mode===mode&&(!s.managed||!!managed)&&
        publishedDescriptorMatches(s,runtime)&&s.runtime.setupHash===setupHash(s);
      return compatible?{compatible}:{compatible,code:'PUBLISHED_RUNTIME_INCOMPATIBLE'};
    }};
  const Base=createMemoryStoreClass(profile);
  const Store=managed?withManagedStore(Base,profile,managed):Base;
  const store=new Store(directory,()=>{throw fail('NO_OFFLINE_FALLBACK');});
  await store.init();store.autoSummaryV2=autoSummaryV2;
  const plugins=await createPluginService({directory:join(directory,'plugins'),lookupSession:id=>store.pluginSession(id),loadCatalog:async()=>{
    const entries=await loadReviewedPlugins({rollingSummary:true,memoryPalace:true,messageTools:!!pluginFeatures.messageTools,speech:!!pluginFeatures.speech});
    if(pluginFeatures.transcript)entries.push(await loadReviewedCatalog(TRANSCRIPT_ID));
    if(pluginFeatures.illustrations)entries.push(await loadReviewedCatalog(ILLUSTRATIONS_ID));
    return entries.map(entry=>{const manifest={...entry.manifest,compatibleCards:[cardId]};return {...entry,manifest,manifestSha256:sha(canonical(manifest))};});
  }});
  store.connectMemory(plugins,transport);
  const http=createCardHttp({store,integrated:{store,transport,profile},features:true,branches:true,realControl:control,cardId,name,render:safeHtml});
  async function handle(request) {
    if(managed)request={...request,send:managed.present(request.send)};
    const match = request.method === 'POST' && /^api\/sessions\/([a-zA-Z0-9-]+)\/send$/.exec(request.route);
    if (match && typeof request.data?.input === 'string') {
      const session = await store.read(match[1]), {operationId, input} = request.data;
      // Reconciliation is authoritative for a known operation, even when the
      // capability metadata changed since dispatch. Never issue it again.
      if (!session.memoryLegacyInputs?.[operationId] && !session.memoryTasks?.operations?.[operationId] &&
          !session.summaryTasks?.operations?.[operationId] && !session.dismissedRequests?.[operationId]) {
        const choice = session.modelState.current;
        const available = await transport.catalog();
        const selected = available.find(entry=>entry.model===choice.model && entry.selectionId===choice.selectionId &&
          entry.selectionRevision===choice.selectionRevision);
        if (selected) {
          // A pending auto-summary can change the history projection. Only use a
          // known lower bound in that case; final transport admission still applies.
          let messages;
          try {
            const preview=await store.prepareHistoryRequest(session.id, {input, expectedContextPolicyRevision:request.data.expectedContextPolicyRevision}, plugins);
            messages=preview.messages;
          } catch {
            messages=card.assemble({history:[]},input).messages;
          }
          const bytes=Buffer.byteLength(JSON.stringify({sessionId:session.id,requestId:'0'.repeat(64),
            selectionId:choice.selectionId,selectionRevision:choice.selectionRevision,messages,parameters:choice.parameters}));
          const limit=4*1024*1024, need=messages.reduce((n,m)=>n+Buffer.byteLength(m.content)+32,256)+choice.parameters.max_tokens;
          if(bytes>limit) return request.send(413,{error:'PUBLISHED_REQUEST_TOO_LARGE',message:'本轮完整请求为 '+bytes+' 字节，故事馆单次上限为 '+limit+' 字节。',capacity:{requestBytes:bytes,maxRequestBytes:limit}});
          if(selected.contextLength && need>selected.contextLength)
            return request.send(409,{error:'PUBLISHED_CONTEXT_CAPACITY_EXCEEDED',message:'按旧卡运行时的保守计量，正文、上下文和应答预算合计需要 '+need+'，所选模型 '+choice.model+' 的容量为 '+selected.contextLength+'。',capacity:{required:need,contextLength:selected.contextLength,outputTokens:choice.parameters.max_tokens,model:choice.model}});
        }
      }
    }
    return http.handle(request);
  }
  return {plugins,store,handle,managed,actionPort:trial?.actions(transport.budget)};
}

// A rewrite needs both an illustration allowance and a slot from the same
// published ledger used by stories, summaries and memory. Preserve unknown sends.
export async function createPublishedIllustrationProvider({cardId,control,rewriteControl,modelPolicy}) {
  const directory=dispatchDirectory(control),model=rewriteControl.model||builtInModels.earth.model;
  const rewriteDirectory=join(directory,'illustration-rewrites');
  const common=await createMemoryBudget({directory,cardId,limit:control.limit});
  const sub=await createMemoryBudget({directory:rewriteDirectory,cardId,limit:rewriteControl.limit});
  const provider=await createControlledProvider({...rewriteControl,cardId,parameterProfile:'published-hall-v1',modelPolicy,catalogModels:[model],directory:rewriteDirectory,reserveSlot:(lease,binding)=>sub.resolve(lease,binding)});
  return {catalog:provider.catalog,async status(){
    const [main,local,providerState]=await Promise.all([common.status(),sub.status(),provider.status()]);
    return {...local,enabled:providerState.enabled&&control.enabled===true,remaining:Math.min(main.remaining,local.remaining)};
  },async generate(id,args){
    if(id!==cardId||!control.enabled||!rewriteControl.enabled||typeof args.beforeDispatch!=='function')throw fail('REWRITE_DISABLED');
    const group=sha(canonical(['published-illustration',cardId,args.sessionId,args.requestId])),purposes=[{purpose:'story',stageId:'illustration-rewrite'}];
    const [mainLease]=await common.reserve(group,args.sessionId,purposes);
    let localLease;
    try{
      [localLease]=await sub.reserve(group,args.sessionId,purposes);
      return await provider.generate(id,{...args,purpose:'story',lease:localLease,beforeDispatch:(start,hash)=>args.beforeDispatch(async()=>{
        await common.dispatched(mainLease,args.requestId,hash);
        await sub.dispatched(localLease,args.requestId,hash);
        return start();
      })});
    }finally{
      if(localLease)await sub.release(localLease);
      await common.release(mainLease);
    }
  }};
}
