import {ManagedDesk,SpokenLine} from './managed/desk';
import {managedMessage,type ManagedCommand,type ManagedResult} from './managed/types';
import {DeliveryNotice,endedDelivery} from './delivery-notice';
import {MemoryContext,type ReviewedContext} from './memory-composition';
import {useVoiceInput} from './voice-input';
import {appendTranscript} from './voice-input-client.mjs';
import {useVoiceLibrary} from './voice-library';
import {useSpeech} from './speech';
import {pluginFailure,needsPluginUpgrade} from './plugin-version';
import type {PluginVersion} from './plugin-version';
import {ShopChat,ShopEntry} from './shop';
import {OutputEditor} from './output-editor';
import {SessionHistoryDialog,SessionChangeDialog} from './session-history';
import type {HistoryAction} from './session-history';
import type {LifecycleRecord} from './session-client';

import {StreamOutput} from './stream-output';
import {PersistentRequirements,requirementsPending} from './persistent-requirements';
import {unconfirmedOutsideComparison} from '../../authoring/comparison-client.mjs';
import {ModelComparison} from './model-comparison';
import {GenerationParameters} from './generation-parameters';
import {ModPanel} from './mod-panel';
import {SessionPlugins} from './session-plugins';
import {SessionSidebar} from './session-sidebar';
import {currentHall} from './hall-route';
import {worlds,worldId} from './presentation';
import './chat-workspace.css';
import './daomu-chat.css';
import {customScope} from './session-client';
import {ConfigTools,ConfigText,useConfigView} from './custom-config';
import {useIllustrations} from './illustrations';
import {TranscriptTools} from './transcript';
import {useMessageDisplay,wireRequest,sendFork,copyReply} from './message-tools';
import {useMemoryPalace,MemoryPalaceDialog,memoryActivity,memoryFailureNotice} from './memory-palace';
import {useRollingSummary,RollingSummaryDialog,SummaryV2Dialog,summaryActivity} from './rolling-summary';
import {Fragment,memo,useEffect,useMemo,useRef,useState} from 'react';
import {turnTimeline,type TurnSelection} from './turn-timeline';
import {HistoryWindowDialog} from './history-window';
import type {HistoryStatus,HistoryConfig,HistoryOperation} from './session-client';
import {ModelPicker} from './model-picker';
import type {ModelItem} from './model-picker';
import ReactMarkdown from 'react-markdown';
import './card-presentation.css';
import './star-rail.css';
import {Modal} from './modal';
import {AncientFrontier} from './ancient-frontier';
import {archiveRoot,localCatalog,cardStoragePrefix,inStudioCard,api,ApiError,emptyClientState,readClientState,writeClientState,reconcileClientState,sendBlocked} from './session-client';
import type {Session,ClientState,BranchRecord,SelectionRecord} from './session-client';
const genshinShortcuts = [
  {label:'存档载入',text:'【存档载入】'},
  {label:'思维链关闭',text:'【推演模式】无'},
  {label:'思维链开启',text:'【推演模式】思维链开启'},
];
const daomuShortcuts = [
  {label: '记忆区大总结', text: '【记忆归档】将所有STM和LTM按时间线合并为一条总结（字数为原记忆区总字数的90-100%），保留：具体时间、关键转折、重要角色、关系变化、核心冲突，清空后作为LTM#1，正文输出完整总结'},
  {label: '存档', text: '【存档】'},
  {label: '读档', text: '【读档】'},
];

export const SavedOutput=memo(function SavedOutput({raw,html}:{raw:string;html?:string}){return typeof html==='string'?<div className={/<[a-z][a-z0-9-]*(?:\s|>)/i.test(raw)?"model-output":"model-output platform-prose"} dangerouslySetInnerHTML={{__html:html}}/>:<div className="model-output platform-prose"><ReactMarkdown components={{img:()=> <span>图片未加载</span>,a:({children})=><span>{children}</span>}} urlTransform={()=>''}>{raw}</ReactMarkdown></div>;});


type BudgetSnapshot={remaining?:number;reserved?:number;used?:number;limit?:number};
const budgetCount=(value:unknown):number|undefined=>typeof value==='number'&&Number.isSafeInteger(value)&&value>=0?value:undefined;

type Listed={id:string;name:string;turns:number;mode:string;parentId?:string;branchTurn?:number};
type Plugin=PluginVersion;
type Catalog={revision:number;plugins:Plugin[]};
type Grant={reason?:string|null;enabled:boolean;installed:boolean;sessionRevision:number;registryRevision:number};
export function ChatView(props:{sessionId:string;exit:()=>void;opened:(id:string)=>void}){
 return props.sessionId.startsWith('shop-')?<ShopChat key={props.sessionId} {...props}/>:<>{cardStoragePrefix()==='earth'&&<ShopEntry sessionId={props.sessionId} opened={props.opened}/>}<LegacyChatView {...props}/></>;
}
function LegacyChatView({sessionId,exit,opened}:{sessionId:string;exit:()=>void;opened:(id:string)=>void}){
 const [sidebar,setSidebar]=useState(()=>window.innerWidth>800),[listError,setListError]=useState('');
 const [reading,setReading]=useState(()=>{try{const v=JSON.parse(localStorage.getItem('rpg-reading')||'{}');return {dark:v.dark===true,font:[15,16,17,18,19,20].includes(v.font)?v.font:17,wide:v.wide===true};}catch{return {dark:false,font:17,wide:false};}});
 useEffect(()=>{try{localStorage.setItem('rpg-reading',JSON.stringify(reading));}catch{/* Reading preferences must never block the session. */}},[reading]);
 const hall=currentHall();
 const title=document.documentElement.dataset.hallTitle;
 const world=hall?{id:'hall',name:title||'故事馆作品'}:worlds.find(w=>w.id===worldId(cardStoragePrefix()));
 useEffect(()=>{if(inStudioCard()&&window.parent!==window)window.parent.postMessage({type:'rpg-chat-route',card:cardStoragePrefix(),id:sessionId},location.origin);},[sessionId]);
 const frontierPreview=cardStoragePrefix()==='ancient'&&document.documentElement.dataset.ancientFrontier==='1';
 const [atlasOpen,setAtlasOpen]=useState(()=>frontierPreview && new URLSearchParams(location.search).get('atlas')==='1');
 const configScope=frontierPreview&&document.documentElement.dataset.storyMap!=='1'?'':customScope(sessionId);const configView=useConfigView<HTMLElement>(configScope);
 const [initial]=useState(()=>{try{return {state:readClientState(sessionId),error:''};}catch{return {state:emptyClientState(),error:'无法读取本地草稿或请求记录。请保留浏览器数据，暂不发送或切换。'};}});
 const [reviewed,setReviewed]=useState<ReviewedContext|null>(null),[useComposition,setUseComposition]=useState(false);
 const [local,setLocal]=useState(initial.state),[storageError,setStorageError]=useState(initial.error),[s,setS]=useState<Session|null>(null),[working,setBusy]=useState(false),[generating,setGenerating]=useState(false),[error,setError]=useState(''),[notice,setNotice]=useState(''),[raw,setRaw]=useState<string|null>(null),[copied,setCopied]=useState(false),[panel,setPanel]=useState(''),[list,setList]=useState<Listed[]>([]),[catalog,setCatalog]=useState<Catalog|null>(null),[grant,setGrant]=useState<Grant|null>(null),[pluginError,setPluginError]=useState(''),[branchTurn,setBranchTurn]=useState<TurnSelection|null>(null),[branchName,setBranchName]=useState(''),[budget,setBudget]=useState<BudgetSnapshot|null>(null);
 const [grants,setGrants]=useState<Record<string,Grant>>({}),[modelCanSelect,setModelCanSelect]=useState(false),[modelList,setModelList]=useState<ModelItem[]>([]),[modelLoading,setModelLoading]=useState(false),[modelError,setModelError]=useState('');
 const [requirementsBlocked,setRequirementsBlocked]=useState(()=>requirementsPending(sessionId));
 const [comparisonBlocked,setComparisonBlocked]=useState(false),[comparisonOperations,setComparisonOperations]=useState<string[]>([]);
 const [history,setHistory]=useState<HistoryStatus|null>(null),[historyError,setHistoryError]=useState('');
 const remaining=budgetCount(budget?.remaining),reserved=budgetCount(budget?.reserved),used=budgetCount(budget?.used),limit=budgetCount(budget?.limit);
 // Available quota excludes reservations; only consumed quota proves exhaustion.
 const budgetExhausted=used!==undefined&&limit!==undefined&&used>=limit;
 const budgetLoad=useRef(0);
 const historyLoad=useRef(0);
 const modelLoad=useRef(0),modelCatalogReady=useRef(false);
 const lock=useRef(false),live=useRef(true),client=useRef(local),composer=useRef<HTMLTextAreaElement>(null);
 const studio=inStudioCard()&&!frontierPreview,god=cardStoragePrefix()!=='earth';
 function persist(next:ClientState){if(initial.error)return false;client.current=next;setLocal(next);try{writeClientState(sessionId,next);setStorageError('');return true;}catch{setStorageError('浏览器未能保存草稿或请求记录。请复制输入内容；恢复存储前暂不发送或切换。');return false;}}
 function accept(v:Session){setS(v);const next=reconcileClientState(client.current,v);if(next!==client.current)persist(next);}
 const summary=useRollingSummary(s,accept),memory=useMemoryPalace(s,accept),busy=working||summary.working||memory.working;
 async function loadPlugin(){
  try{
   const {catalog:next,grants:states}=await api('sessions/'+sessionId+'/plugin-overview');
   if(live.current){setCatalog(next);setGrants(states);setGrant(states['rpg.branch-save']??null);setPluginError('');}
  }catch{if(live.current){setGrant(null);setGrants({});setPluginError('插件状态暂不可用，可稍后重新读取。');}}
 }
 async function loadModels(){const version=++modelLoad.current;setModelLoading(true);setModelError('');try{const state=await api('sessions/'+sessionId+'/model-selection');if(!live.current||version!==modelLoad.current)return;setModelCanSelect(state.canSelect);if(!state.canSelect){setModelList([]);return;}const result=await api('sessions/'+sessionId+'/model-catalog');if(live.current&&version===modelLoad.current){modelCatalogReady.current=true;setModelList(result.models);}}catch{if(live.current&&version===modelLoad.current){setModelList([]);setModelError('模型列表暂不可用');}}finally{if(live.current&&version===modelLoad.current)setModelLoading(false);}}
 useEffect(()=>{modelLoad.current++;modelCatalogReady.current=false;setModelList([]);setModelLoading(false);setModelError('');setModelCanSelect(!!grants['rpg.model-selector']?.enabled);},[sessionId,s?.modelSelection?.revision,grants['rpg.model-selector']?.enabled]);
 async function selectModel(m?:ModelItem){if(lock.current||!s?.modelSelection||storageError)return;const request:SelectionRecord=client.current.selection||{operationId:crypto.randomUUID(),expectedSessionRevision:s.revision,selectionRevision:s.modelSelection.revision,selectionId:m!.selectionId,catalogRevision:m!.selectionRevision};if(!persist({...client.current,selection:request}))return;lock.current=true;setBusy(true);setError('');try{const result=await api('sessions/'+sessionId+'/model-selection',request);if(!live.current)return;accept(result.session);if(!persist({...client.current,selection:null}))return;setPanel('');setNotice('下一条消息：'+result.session.modelSelection.current.model);}catch(e){if(live.current){if(e instanceof ApiError&&e.status<500&&e.message!=='REQUEST_FAILED')persist({...client.current,selection:null});setError('模型选择未完成，请恢复记录核对。当前输入已保留。');setPanel('');}}finally{if(live.current){lock.current=false;setBusy(false);await loadModels();}}}
 async function loadHistory(){const version=++historyLoad.current;try{const h=await api('sessions/'+sessionId+'/history-window');if(live.current&&version===historyLoad.current){setHistory(h);setHistoryError(previous=>previous.startsWith('历史窗口状态')?'':previous);}}catch{if(live.current&&version===historyLoad.current){setHistory(null);setHistoryError('历史窗口状态暂不可用，请恢复记录后再试。');}}}
 useEffect(()=>{if(s?.historyWindow)void loadHistory();return()=>{historyLoad.current++;};},[s?.revision,grants['rpg.history-window']?.enabled]);
 async function saveHistory(config?:HistoryConfig){if(lock.current||!s||storageError)return;lock.current=true;setBusy(true);setHistoryError('');try{
  let request:HistoryOperation|undefined=client.current.historySetting||undefined;
  if(!config&&!request){const id=history?.pendingOperationId||s.historyWindow?.pendingOperationId;if(!id)throw Error('请恢复记录后核对设置。');const r=await api('sessions/'+sessionId+'/history-window?operationId='+encodeURIComponent(id));request=r.operation?.input;if(!request)throw Error('未找到原设置，请保留记录并联系维护者。');}
  if(!request){if(!config||!history?.enabled||history.sessionRevision!==s.revision)throw Error('设置已变化，请恢复记录后重新打开。');request={...config,operationId:crypto.randomUUID(),expectedSessionRevision:s.revision,expectedConfigRevision:history.configRevision};}
  if(!persist({...client.current,historySetting:request}))return;
  const result=await api('sessions/'+sessionId+'/history-window',request);if(!live.current)return;accept(result.session);if(!persist({...client.current,historySetting:null}))return;
  setPanel('');setNotice(result.operation.status==='not-applied'?'已核对：上次设置未保存，原设置保留。':'历史窗口已保存，只影响后续发送。');
 }catch(e){if(live.current){if(e instanceof ApiError&&e.status<500&&e.message!=='REQUEST_FAILED')persist({...client.current,historySetting:null});setHistoryError('设置未完成，请恢复设置结果或重新读取状态核对；不会自动重试。');}}finally{if(live.current){lock.current=false;setBusy(false);await loadHistory();}}}
 async function loadBudget(){const version=++budgetLoad.current;try{const v=await api('status');if(live.current&&version===budgetLoad.current)setBudget((god?(v.budget||v.offlineBudget):v.budget)??null);}catch{if(live.current&&version===budgetLoad.current)setBudget(null);}}
 useEffect(()=>{if(studio&&s?.rollingSummary)void loadBudget();},[summary.status?.busy,memory.status?.busy]);
 const [sessionReadFailed,setSessionReadFailed]=useState(false);
 async function readStory(){
  setSessionReadFailed(false);
  try{
   const next=await api('sessions/'+sessionId);
   if(live.current){accept(next);setError('');}
  }catch(e){
   if(!live.current)return;
   if(e instanceof ApiError&&e.status===410){setTrashed(true);setError('此会话在回收站中，可从左侧恢复。');}
   else{setSessionReadFailed(true);setError('会话读取失败，可重新读取。');}
  }
 }
 useEffect(()=>{live.current=true;void readStory();void loadBudget();if(studio)void loadPlugin();return()=>{live.current=false;};},[sessionId]);
 async function restore(){if(client.current.lifecycle){await changeSession();return;}try{if(s?.memoryPalace&&client.current.request){const request=client.current.request;const outcome=await memory.recover(request.requestId);if(outcome==='not-found'&&client.current.request?.requestId===request.requestId){await changeSession({action:'dismiss-request',id:sessionId,requestId:request.requestId,input:client.current.draft||request.input});return;}}else if(s?.rollingSummary&&client.current.request)await summary.recover(client.current.request.requestId);if(!god&&!s?.rollingSummary){
   const pendingId=client.current.request?.requestId??Object.entries(s?.requests??{}).find(([,r])=>r.status==='pending')?.[0];
   if(pendingId)await api('sessions/'+sessionId+'/recover-story',{requestId:pendingId});
  }accept(await api('sessions/'+sessionId));setError('');setNotice('已恢复保存的记录；不会自动发送。');await loadBudget();if(studio){await loadPlugin();if(s?.historyWindow)await loadHistory();if(s?.modelSelection)await loadModels();}}catch(e){setError((e as Error).message);}}
 function navigate(action:()=>void){if(busy||client.current.lifecycle||storageError||!persist(client.current))return;action();}
 const timeline=useMemo(()=>turnTimeline(s),[s]);
 async function refreshList(){setListError('');try{const items=await api('sessions');if(!Array.isArray(items))throw Error('Invalid session list');if(live.current)setList(items.filter(item=>item&&typeof item.id==='string'&&typeof item.name==='string'));}catch{if(live.current)setListError('暂时没有读到存档，请重新读取。');}}
 useEffect(()=>{void refreshList();},[sessionId]);
 useEffect(()=>{if(s)setList(rows=>rows.map(row=>row.id===s.id?{...row,name:s.name,turns:timeline.length}:row));},[s?.id,s?.revision,timeline.length]);
 function showList(){setSidebar(v=>!v);void refreshList();}
 function returnToCard(){navigate(()=>{if(studio&&window.parent!==window)window.parent.postMessage({type:'rpg-chat-route',card:cardStoragePrefix(),id:''},location.origin);exit();});}
 // A one-use continuation is armed only by a local chat result or a new
 // confirmation. A reload never arms it. Recovery uses the saved input.
 const continuation=useRef<number|null>(null);
 const engine=s?.managed?.active&&s.managed.engine?s.managed:null;
 async function manage(kind:ManagedCommand,data:object={},pauseForVoice=false):Promise<ManagedResult>{
  if(lock.current||!s?.managed||storageError)throw Error('请等当前操作完成。');
  const check=kind==='check';
  const op=check?client.current.managedOp:crypto.randomUUID();
  if(!op||(!check&&client.current.managedOp))throw Error('请先核对原操作。');
  if(!check&&!persist({...client.current,managedOp:op}))throw Error('无法保留操作编号，未提交。');
  lock.current=true;setBusy(true);setError('');
  const base='sessions/'+s.id;
  try{
   const result:ManagedResult=check?(await api(base+'/managed?operationId='+op)).result??
    {status:'missing',reason:'未找到已完成的操作。请核对当前存档，未自动重发。'}:
    await api(base+'/managed/'+kind,{...data,operationId:op,expectedSessionRevision:s.revision,
     expectedStateRevision:s.managed.active?s.managed.stateRevision:0});
   const next:Session=await api(base);
   if(live.current){
    accept(next);
    const local=client.current;
    const confirmedInput=!next.managed?.engine&&result.status==='executed'&&result.input;
    if(next.managed?.active&&next.managed.engine&&next.managed.pendingStory&&!check&&
        (kind==='chat'&&result.status==='narrate'||kind==='confirm'&&result.status==='executed'&&!pauseForVoice)){
      continuation.current=next.revision;
    }
    const draft=confirmedInput&&local.draft===confirmedInput?'':result.status==='enabled'&&!local.draft.trim()?(next.managed?.opening??s.managed.opening):local.draft;
    persist({...local,managedOp:null,draft});
    setReviewed(null);
   }
   return result;
  }catch(error){
   if(live.current&&error instanceof ApiError&&error.status<500&&error.message!=='REQUEST_FAILED'&&!check){
    persist({...client.current,managedOp:null});
    await readStory();
   }
   throw Error(managedMessage((error as Error).message));
  }finally{
   if(live.current&&s.managedChannel&&(check||kind==='chat'||kind==='speak'||kind==='explore'||kind==='ask-participant'||kind==='propose'&&'input' in data))void loadBudget();
   lock.current=false;
   if(live.current)setBusy(false);
  }
 }
 useEffect(()=>{
  if(!s||continuation.current!==s.revision||busy||lock.current||!engine?.pendingStory)return;
  // Keep the ticket until this revision's async history and memory policies are ready.
  void send(true);
 });
 function continueStory(){
  if(engine?.pendingStory){void send(true);return;}
  if(!client.current.draft.trim()&&persist({...client.current,draft:'请根据尚未叙述的已确认行动继续剧情。'}))void send();
 }
 async function send(resume=false){
  const input=resume&&engine?.pendingStory?engine.pendingStory.input:client.current.draft;
  if(voiceInput.active||trashed||requirementsBlocked||comparisonBlocked||lock.current||storageError||memory.blocked||memoryBudgetBlocked||summary.blocked||historyUnavailable||modelUnavailable||sendBlocked(s,{...client.current,draft:input},busy,remaining)||!s)return;
  if(resume)continuation.current=null;
  if(engine&&s.turns.length&&!resume){
   if(engine.pendingStory){setNotice('请先完成上一轮。输入框里的草稿已保留。');return;}
   setNotice('');
   try{
    const r=await manage('chat',{input});
    if(live.current&&r.reason)setNotice(r.reason);
   }catch(error){if(live.current)setError((error as Error).message);}
   return;
  }
  const req={...(s.memoryComposition&&reviewed?.input===input?reviewed:{}),input,requestId:crypto.randomUUID(),revision:s.revision,...(s.generationParameters?{expectedGeneration:s.generationParameters.expected}:{}),...(s.memoryPalace?{expectedMemoryRevision:memory.status!.memoryRevision}:{}),...(s.modelSelection?{expectedSelectionRevision:s.modelSelection.revision}:{}),...(s.rollingSummary?{expectedContextPolicyRevision:(s.memoryPalace?memory.status!:summary.status!).effectivePolicy.revision}:{}),...(s.historyWindow?{expectedHistoryPolicyRevision:history!.historyPolicyRevision}:{})};if(!persist({...client.current,failed:null,request:req}))return;lock.current=true;setBusy(true);setGenerating(true);setError('');setNotice('');try{const next=await api('sessions/'+sessionId+'/send',wireRequest(s,req));if(!live.current)return;accept(next);setReviewed(null);const record=next.requests[req.requestId];if(record?.status!=='complete')setError(record?.status==='cancelled'?'已取消，迟到结果不会进入历史。':record?.status==='failed'?memoryFailureNotice(record.error):record?.error||'结果尚未确认，请恢复记录核对。');}catch(e){if(live.current){persist({...client.current,...(e instanceof ApiError&&e.status<500&&e.message!=='REQUEST_FAILED'?{request:null}:{}),failed:{requestId:req.requestId,input:req.input,partial:partialText.current,error:(e as Error).message}});try{accept(await api('sessions/'+sessionId));}catch{/* Retain the original request until explicitly resolved. */}setError(memoryFailureNotice((e as Error).message));}}finally{if(live.current){lock.current=false;setBusy(false);setGenerating(false);await Promise.all([loadBudget(),summary.refresh(),memory.refresh()]);composer.current?.focus();}}}
 async function changePlugin(p:Plugin){const g=grants[p.id];if(lock.current||!s||!catalog||!g)return false;lock.current=true;setBusy(true);setPluginError('');const action=g.enabled?'disable':'enable';try{await api('sessions/'+sessionId+'/plugins/'+p.id+'/'+action,{operationId:crypto.randomUUID(),pluginId:p.id,version:p.version,artifactSha256:p.artifactSha256,manifestSha256:p.manifestSha256,expectedRegistryRevision:catalog.revision,sessionId,expectedSessionRevision:s.revision,...(action==='enable'?{permissions:p.permissions}:{})});accept(await api('sessions/'+sessionId));await loadPlugin();if(s.historyWindow)await loadHistory();await summary.refresh();await memory.refresh();if(p.id==='rpg.memory-palace'&&action==='enable')setPanel('memory');if(p.id==='rpg.rolling-summary'&&action==='enable')setPanel('summary');return true;}catch(e){await loadPlugin();try{accept(await api('sessions/'+sessionId));}catch{/* Keep the last confirmed session. */}setPluginError(pluginFailure(e));return false;}finally{lock.current=false;setBusy(false);}}
 async function createBranch(recover=false){if(lock.current||!s||storageError)return;const request:BranchRecord=recover&&client.current.branch?client.current.branch:{operationId:crypto.randomUUID(),expectedSessionRevision:branchTurn!.revision,turn:branchTurn!.turn,name:branchName.trim(),...(useComposition&&!s.memoryComposition?{useComposition:true as const}:{})};if(!request.name||!request.turn)return;if(!persist({...client.current,branch:request}))return;lock.current=true;setBusy(true);setError('');try{const result=await api('sessions/'+sessionId+'/branches',request);if(!live.current)return;if(!persist({...client.current,branch:null}))return;opened(result.session.id);}catch(e){setError((e as Error).message+'；可用同一操作恢复创建结果，不会重复建立分支。');}finally{lock.current=false;setBusy(false);}}
 const speech=useSpeech(sessionId,!!grants['rpg.speech']?.enabled,!!grants['rpg.speech']?.installed,!!grants['rpg.voice-library']?.enabled);
 const voiceLibrary=useVoiceLibrary(sessionId,!!grants['rpg.voice-library']?.enabled,!!grants['rpg.voice-library']?.installed,!!grants['rpg.speech']?.enabled,speech.preview);
 const pictures=useIllustrations(sessionId,!!grants['rpg.illustrations']?.enabled);
 const [outputEdit,setOutputEdit]=useState<TurnSelection & {text:string;revision:number}|null>(null);
 const managedActive=!!s?.managed?.active;
 useEffect(()=>{
  if(!managedActive||!s?.turns.length)return;
  // Keep the beginning of the new chapter readable even on narrow screens.
  const frame=requestAnimationFrame(()=>configView.current?.querySelector('.conversation > article:last-of-type')?.scrollIntoView({block:'start'}));
  return ()=>cancelAnimationFrame(frame);
 },[managedActive,s?.turns.length,configView]);
 const toolsEnabled=!!grants['rpg.message-tools']?.enabled;
 const [rewriteWatch,setRewriteWatch]=useState<{key:string}|null>(null);
 const previewKey=rewriteWatch?.key??local.request?.requestId;
 const responseEnded=!!previewKey&&endedDelivery(s?.requests[previewKey]?.error);
 const display=useMessageDisplay(sessionId,toolsEnabled&&!responseEnded&&!s?.managedChannel,previewKey,undefined);
 const partialText=useRef(display.text);partialText.current=display.text;
 const [edit,setEdit]=useState<TurnSelection & {text:string;original:string}|null>(null);
 const [sessionChange,setSessionChange]=useState<HistoryAction|null>(null),[trashed,setTrashed]=useState(false);
 function chooseSessionChange(target:HistoryAction){setPanel('');setSessionChange(target);}
 function rewrite(selection:TurnSelection,input:string,cancelledSummaryId?:string){if((!rewriteBlocked||!!cancelledSummaryId&&retryTurn===selection.turn)&&toolsEnabled&&input.trim()){setEdit(null);chooseSessionChange({action:'rewind',id:sessionId,...selection,input,cancelledSummaryId});}}
 async function changeSession(target?:HistoryAction){
  if(lock.current||storageError)return;
  lock.current=true;setBusy(true);setError('');setNotice('');
  let record:LifecycleRecord|undefined=client.current.lifecycle||undefined;
  let dispatched=false;
  try{
   if(!record){
    if(!target)return;
    const state=await api('sessions/'+target.id+'/lifecycle');
    if(target.revision!==undefined&&target.revision!==state.revision)throw Error("会话已更新，请重新选择回合");
    if(target.id===sessionId&&s&&!trashed&&JSON.stringify(state.turnIds)!==JSON.stringify(s.turns.map(t=>t.requestId)))throw Error('会话剧情已变化，请核对记录后重新选择');
    if(target.cancelledSummaryId&&(state.cancelledSummaryRetry?.operationId!==target.cancelledSummaryId||state.revision!==s?.revision))throw Error('回合状态已变化，请重新核对');
    record={id:target.id,body:{action:target.action,expectedRevision:state.revision,operationId:crypto.randomUUID(),...(target.turn?{turn:target.turn}:{}),...(target.cancelledSummaryId?{cancelledSummaryId:target.cancelledSummaryId}:{}),...(target.versionId?{versionId:target.versionId}:{}),...(target.requestId?{requestId:target.requestId}:{})}};
    if(!persist({...client.current,lifecycle:record,...(target.action==='rewind'?{draft:target.input!}: {})}))return;
   }
   dispatched=true;
   await api('sessions/'+record.id+'/lifecycle',record.body);
   if(!persist({...client.current,lifecycle:null}))return;
   setSessionChange(null);
   if(record.id===sessionId){
    if(record.body.action==='delete'){setTrashed(true);setS(null);setNotice('此会话已移入回收站，可从左侧回收站恢复。');}
    else{setTrashed(false);accept(await api('sessions/'+sessionId));setError('');await loadPlugin();}
   }
   await refreshList();
   if(record.body.action==='dismiss-request'){
    memory.clearNotice();
    const request=client.current.request;
    persist({...client.current,failed:null,...(!request||request.requestId===record.body.requestId?{request:null}:{}),draft:target?.discard?'':target?.input??client.current.draft});
   }
   if(target?.action==='rewind'||target?.action==='dismiss-request'&&target.retry){
    const requestId=crypto.randomUUID();setRewriteWatch({key:requestId});setGenerating(true);
    const result=await sendFork(sessionId,target.input!,requestId);
    if(live.current){client.current=readClientState(sessionId);setLocal(client.current);accept(result);setNotice('已在当前会话重新生成，原内容可从历史版本恢复。');}
   }else setNotice(record.body.action==='dismiss-request'?'本次请求已关闭，可以修改输入或继续发送。':record.body.action==='delete-turn'?'已删除本轮，原内容可从历史版本恢复。':record.body.action==='delete'?'会话已移入回收站。':record.body.action==='rewind'?'已核对回退结果，输入已保留。请确认后手动发送。':'已恢复保存的内容。');
  }catch(e){
   if(live.current){
    if(dispatched&&e instanceof ApiError&&e.status<500&&e.message!=='REQUEST_FAILED')persist({...client.current,lifecycle:null});
    try{client.current=readClientState(sessionId);setLocal(client.current);}catch{setStorageError('无法读取操作记录，请保留浏览器数据。');}
    setSessionChange(null);setError('操作未完成：'+(e as Error).message+'。请核对记录；不会自动重新生成。');
   }
  }finally{
   lock.current=false;
   if(live.current){setBusy(false);setGenerating(false);setRewriteWatch(null);await loadBudget();if(!trashed){await summary.refresh();await memory.refresh();}}
  }
 }
 async function saveOutput(text:string,operationId:string){
   if(lock.current||!outputEdit)throw Error('MESSAGE_EDIT_BUSY');
   lock.current=true;setBusy(true);
   try{
     await api('sessions/'+sessionId+'/message-tools/edit-output',{operationId,revision:outputEdit.revision,turn:outputEdit.turn,text});
     accept(await api('sessions/'+sessionId));
     setNotice('回复已保存，未重新生成。已有总结、记忆和插图请按需核对。');
   }finally{lock.current=false;setBusy(false);}
 }
 async function copyMessage(value:string){
   try{await copyReply(value);setNotice('已复制回复原文。');}
   catch{setRaw(value);setNotice('请在原文窗口手动复制。');}
 }
 const pending=requirementsBlocked||trashed||!!local.lifecycle||!!local.request||!!s&&Object.values(s.requests).some(r=>r.status==='pending'),incompatible=s?.runtime?.compatible===false;
 const voiceInput=useVoiceInput(cardStoragePrefix()+':'+sessionId,busy||pending||incompatible||!!storageError||!s,text=>{try{const next={...client.current,draft:appendTranscript(client.current.draft,text)};writeClientState(sessionId,next);client.current=next;setLocal(next);setStorageError('');composer.current?.focus();return true;}catch(e){setError((e as Error).message);return false;}});
 const requestNotice=unconfirmedOutsideComparison(s?.requests,comparisonOperations,!!local.request);
 const memoryNotice=memory.unconfirmed&&unconfirmedOutsideComparison(memory.status?.operations,comparisonOperations,!!memory.pending||!!memory.status?.pendingOperationId);
 const summaryNotice=summary.unconfirmed&&unconfirmedOutsideComparison(summary.status?.taskState.operations,comparisonOperations,!!summary.pending||!!summary.status?.pendingOperationId);
 const historyPending=!!local.historySetting||!!s?.historyWindow?.pendingOperationId||!!history?.pendingOperationId;
 const historyUnavailable=!!s?.historyWindow&&(!history?.compatible||history.sessionRevision!==s.revision||historyPending);
 const memoryBudgetBlocked=!!s?.memoryPalace&&(s.mode==='real'||god)&&(remaining===undefined||remaining<(memory.status?.maxCalls??1));
 const budgetOperationPending=busy||pending||!!summary.status?.busy||!!memory.status?.busy||summary.unconfirmed||memory.unconfirmed||(reserved??0)>0;
 const showMemoryBudgetWarning=memoryBudgetBlocked&&!budgetOperationPending;
 const branchBlocked=memory.blocked||summary.blocked||busy||historyPending||!!local.selection||pending||incompatible||!!local.branch||!!storageError||!grant?.enabled;
 const modelUnavailable=s?.modelSelection?.current.kind==='controlled'&&modelCatalogReady.current&&modelCanSelect&&!modelLoading&&!modelError&&!modelList.some(m=>m.selectionId===s.modelSelection?.current.selectionId&&m.available&&m.selectionRevision===s.modelSelection?.current.selectionRevision);
 const deleteBlocked=busy||pending||historyPending||!!local.selection||!!local.branch||incompatible||!!storageError||memory.blocked||summary.blocked;
 const blockedSummaryId=summary.status?.taskState.blocked;
 const [retryCap,setRetryCap]=useState<{session:string;revision:number;turn:number;key:string;requestId:string}|null>(null);
 useEffect(()=>{
  let current=true;
  setRetryCap(null);
  if(blockedSummaryId&&summary.status?.taskState.operations[blockedSummaryId]?.status==='cancelled'){
   void api('sessions/'+sessionId+'/lifecycle').then(h=>{
    const c=h.cancelledSummaryRetry;
    if(current&&c?.operationId===blockedSummaryId)setRetryCap({session:h.id,revision:h.revision,turn:c.turn,key:c.operationId,requestId:c.requestId});
   }).catch(()=>{});
  }
  return ()=>{current=false};
 },[sessionId,s?.revision,blockedSummaryId,summary.status?.taskState.operations[blockedSummaryId||'']?.status]);
 const retryTurn=retryCap&&s&&retryCap.session===s.id&&retryCap.revision===s.revision&&retryCap.key===blockedSummaryId&&
  s.turns[retryCap.turn-1]?.requestId===retryCap.requestId&&!busy&&!pending&&!historyUnavailable&&!local.selection&&!local.branch&&
  !incompatible&&!storageError&&!budgetExhausted&&!comparisonBlocked&&!summary.blockedExceptTask&&!memory.blockedExceptTask&&
  (!memory.status?.blocked||memory.status.blocked===blockedSummaryId)?retryCap.turn:0;
 const unknownEntry=Object.entries(summary.status?.taskState.operations||{}).find(([key,op])=>
  !comparisonOperations.includes(key)&&['unknown','pending'].includes(op.status)&&['story','summary','compression'].includes(op.purpose||''));
 const unknownKey=unknownEntry?.[0];
 const [checkedUnknown,setCheckedUnknown]=useState<{id:string;key:string;revision:number;verification:string}|null>(null);
 async function handleUnknown(confirm:boolean){
  if(!unknownKey||!s||lock.current||storageError)return;
  lock.current=true;setBusy(true);setError('');
  try{
   const path='sessions/'+sessionId+'/lifecycle';
   if(confirm){
    if(checkedUnknown?.key!==unknownKey||checkedUnknown.id!==sessionId||checkedUnknown.revision!==s.revision)return;
    await api(path,{action:'abandon-unknown',requestId:unknownKey,verification:checkedUnknown.verification,expectedRevision:s.revision,operationId:crypto.randomUUID()});
    setNotice(unknownEntry?.[1].purpose==='story'?'已放弃等待。原请求仍可能计费；需要重试时请手动发送。':'已放弃等待。请在自动总结面板手动重试缺失的总结，原请求仍可能计费。');
   }else{
    const h=await api(path,{action:'check-unknown',requestId:unknownKey});
    if(h.status==='unknown'&&h.verification){
     setCheckedUnknown({id:sessionId,key:unknownKey,revision:h.revision,verification:h.verification});
     return;
    }
    setNotice('已核对原请求，请查看保存结果。');
   }
   setCheckedUnknown(null);
   if(memory.pending===unknownKey)await memory.recover(unknownKey);
   if(summary.pending?.operationId===unknownKey)await summary.recover(unknownKey);
   accept(await api('sessions/'+sessionId));
   await Promise.all([summary.refresh(),memory.refresh()]);
  }catch(e){setCheckedUnknown(null);setError('请重新核对原请求。'+(e as Error).message);}
  finally{lock.current=false;setBusy(false);}
 }
 const rewriteBlocked=deleteBlocked||budgetExhausted;
 const failureRows=Object.entries(s?.requests??{}).filter(([,r])=>!r.dismissed&&!!r.input&&r.status!=='complete'&&(!busy||r.status!=='pending')).map(([requestId,r])=>({requestId,input:r.input!,partial:r.partial||(local.failed?.requestId===requestId?local.failed.partial:undefined),error:r.error||'REQUEST_FAILED'}));
 if(!busy&&local.request&&!failureRows.some(r=>r.requestId===local.request!.requestId))failureRows.push({requestId:local.request.requestId,input:local.request.input,partial:display.text,error:'REQUEST_FAILED'});
 if(local.failed&&!failureRows.some(r=>r.requestId===local.failed!.requestId))failureRows.push({...local.failed,partial:local.failed.partial,error:local.failed.error||'REQUEST_FAILED'});
 function resolveFailure(row:typeof failureRows[number],action:'retry'|'edit'|'delete'){void changeSession({action:'dismiss-request',id:sessionId,requestId:row.requestId,input:action==='edit'&&local.draft?local.draft:row.input,retry:action==='retry',discard:action==='delete'});composer.current?.focus();}
 const turnCount=s?.turns.length??0;
 const failuresAt=new Map<number,typeof failureRows>();
 for(const row of failureRows){
  const position=s?.requests[row.requestId]?.position;
  const after=position && position.afterTurn>=0 && position.afterTurn<=turnCount?position.afterTurn:turnCount;
  const group=failuresAt.get(after)??[];
  group.push(row);
  failuresAt.set(after,group);
 }
 function renderFailures(after:number){
  const historical=after<turnCount;
  const rows=failuresAt.get(after);
  if(!rows)return null;
  return rows.slice().sort((a,b)=>(s?.requests[a.requestId]?.position?.attemptOrder??Infinity)-(s?.requests[b.requestId]?.position?.attemptOrder??Infinity)).map(row=>{
   const content=<><div className="player-message">{row.input}</div><p className="notice" role="status">{endedDelivery(row.error)?<DeliveryNotice sessionId={sessionId} operationId={row.requestId}/>:memoryFailureNotice(row.error)}</p>{row.partial&&(historical?<pre style={{whiteSpace:'pre-wrap',overflowWrap:'anywhere'}}>{row.partial}</pre>:<StreamOutput raw={row.partial} card={cardStoragePrefix()}/>)}<div className="message-actions"><button className="secondary" disabled={busy||!!local.lifecycle||unknownKey===row.requestId} onClick={()=>resolveFailure(row,'retry')}>重新发送</button><button className="text-button" disabled={busy||!!local.lifecycle||unknownKey===row.requestId} onClick={()=>resolveFailure(row,'edit')}>修改输入</button><button className="text-button" disabled={busy||!!local.lifecycle||unknownKey===row.requestId} onClick={()=>resolveFailure(row,'delete')}>删除本轮</button></div><p className="dialog-hint">部分输出未写入剧情和记忆。重新发送会发起新请求；原请求可能已计费。</p></>;
   return historical
    ? <details key={row.requestId} className="failed-turn"><summary>未完成的尝试</summary>{content}</details>
    : <section key={row.requestId} className="failed-turn" aria-label="未完成的回合">{content}</section>;
  });
 }
 const deleteTurn=(selection:TurnSelection)=>chooseSessionChange({action:'delete-turn',id:sessionId,...selection});
 const close=()=>{if(!busy){setPanel('');setBranchTurn(null);}};
 return <section ref={configView} className="chat-shell rpg-chat-workspace" data-world={world?.id} data-reading={reading.dark?'dark':'light'} data-sidebar={sidebar?'open':'closed'} data-width={reading.wide?'wide':'standard'} style={{'--reading-font':reading.font+'px'} as import('react').CSSProperties}>
 {world?.id==='genshin'&&<link rel="stylesheet" href="/rpg-app/genshin/story.css"/>}
 <SessionSidebar open={sidebar && !(atlasOpen && s?.frontier)} close={()=>setSidebar(false)}>
  <header><span>{world?.name||'我的故事'}</span><button className="sidebar-close" onClick={()=>setSidebar(false)} aria-label="关闭会话列表">×</button></header>
  <button className="sidebar-new" disabled={busy||!!storageError} onClick={returnToCard}>＋ 新的故事</button>
  <p className="sidebar-label">已保存的会话</p><div className="sidebar-sessions">{list.map(item=><div className="sidebar-session-row" key={item.id}><button aria-current={item.id===sessionId?'page':undefined} disabled={busy||!!local.lifecycle||!!storageError} onClick={()=>navigate(()=>{if(item.id!==sessionId)opened(item.id);if(window.innerWidth<=800)setSidebar(false);})}><strong>{item.name}</strong><small>{item.turns} 回合{item.parentId?' · 分支':''}</small></button><button hidden={frontierPreview} className="session-trash-button" aria-label={'删除会话：'+item.name} title="移入回收站" disabled={busy||!!local.lifecycle||!!storageError||pending&&!trashed} onClick={()=>chooseSessionChange({action:'delete',id:item.id,name:item.name})}>⌫</button></div>)}</div>
  <button className="text-button" disabled={busy||!!local.lifecycle} onClick={()=>setPanel('trash')}>回收站</button>
  {listError?<p role="status">{listError}<button onClick={()=>void refreshList()}>重新读取</button></p>:!list.length&&<p className="sidebar-label">还没有其他存档</p>}
  <footer><a href="/rpg" target="_top">← 故事馆</a>{hall&&window.parent!==window&&<button className="text-button" onClick={()=>navigate(()=>window.parent.postMessage({type:'rpg-hall-legacy',card:hall.storage},location.origin))}>旧版会话</button>}<a href="/help/play-rpg-cards" target="_top">使用帮助 ↗</a></footer>
 </SessionSidebar>
 <div className="chat-main"><header className="chat-header">
  <button className="secondary" aria-label="会话列表" aria-expanded={sidebar} disabled={busy||!!storageError} onClick={showList}>☰</button><div className="chat-heading"><strong title={s?.name}>{s?.name||(sessionReadFailed?'会话读取失败':'正在读取故事…')}</strong><small>{(s?.turns.length??0)+(s?.importedTurns?.length??0)} 回合 · {world?.name||'RPG'}</small></div>
  <div className="chat-header-actions">{s?.managedChannel==='simulation'?<button className="model-chip" disabled title="本次使用本机模拟回复，未连接模型">本机模拟</button>:s?.modelSelection&&<button className="model-chip" aria-label={'选择模型：'+s.modelSelection.current.model} aria-haspopup="dialog" disabled={memory.blocked||summary.blocked||!modelCanSelect||busy||pending||historyPending||!!local.branch||!!local.selection||!!storageError} title={modelCanSelect?'选择下一条消息使用的模型':'请先在插件中启用模型选择'} onClick={()=>{setPanel('models');void loadModels();}}>{s.modelSelection.current.model} ▾</button>}{studio&&<button className="secondary" disabled={busy} onClick={()=>{setPanel('plugins');if(!catalog||pluginError)void loadPlugin();}}>插件</button>}<button className="secondary" onClick={()=>setPanel('reading')}>阅读</button></div>
 </header><div className="chat-scroll"><div className="chat-reading">
 {s?.parentId&&<p className="route-origin">从原对话第 {s.branchTurn} 回合延续的分支</p>}
 <div className="conversation" aria-live="polite">{!s&&sessionReadFailed&&<button type="button" className="secondary" onClick={()=>void readStory()}>重新读取会话</button>}{s&&!pending&&!failureRows.length&&!s.turns.length&&!s.importedTurns?.length&&<div className="chat-empty"><span aria-hidden="true">序</span><h2>故事，从这一刻开始。</h2><p>写下你的角色、故事开场，或想做的第一件事。</p></div>}{s&&timeline.map(({row:t,selection,imported,nativeBefore})=><Fragment key={(imported?"import:":"native:")+t.requestId}>{nativeBefore!==null&&renderFailures(nativeBefore)}<article><div className="player-message"><ConfigText scope={configScope} role="user" source={t.input}>{t.input}</ConfigText></div>{!managedActive&&toolsEnabled&&<button type="button" className="text-button" disabled={rewriteBlocked} title="编辑此回合的输入" onClick={()=>setEdit({...selection,text:t.input,original:t.input})}>✎ 编辑输入</button>}{!managedActive&&studio&&<button type="button" className="text-button" disabled={deleteBlocked} onClick={()=>deleteTurn(selection)}>删除本轮</button>}<div className="turn-label">第 {selection.ordinal} 回合 · {imported?'导入记录':t.outputEdited?'已编辑':'已保存'} · {imported?'外部文本':s.managedChannel==='simulation'?'离线模拟':s.mode==='real'?(t.model?.actualModel||'模型未回报'):'离线样例'}</div>{!imported&&managedActive&&<SpokenLine view={s.managed} turn={selection.ordinal}/>}<ConfigText scope={configScope} role="assistant" source={t.raw} render={value=>managedActive||value===t.raw&&cardStoragePrefix()!=='douluo'?<SavedOutput raw={t.raw} html={t.html}/>:<StreamOutput raw={value} card={cardStoragePrefix()}/>} >{<SavedOutput raw={t.raw} html={t.html}/>}</ConfigText>{pictures.gallery(t.requestId)}<div className="message-actions">{speech.action(t.requestId,t.raw)}{pictures.button(t.requestId)}{toolsEnabled&&<><button className="text-button" onClick={()=>void copyMessage(t.raw)}>复制回复</button>{!managedActive&&['earth','god','doupo'].includes(cardStoragePrefix())&&<button className="text-button" disabled={trashed||!!local.lifecycle||busy||pending||historyPending||!!local.selection||!!local.branch||incompatible||!!storageError||summary.unconfirmed||memory.unconfirmed} onClick={()=>setOutputEdit({...selection,text:t.raw,revision:s.revision})}>✎ 编辑回复</button>}{!managedActive&&<button className="text-button" disabled={rewriteBlocked&&retryTurn!==selection.turn} title="在当前会话重新生成，原内容保留为历史版本" onClick={()=>void rewrite(selection,t.input,retryTurn===selection.turn?retryCap?.key:undefined)}>↻ 重新生成</button>}</>}{!managedActive&&studio&&<button className="text-button" disabled={deleteBlocked} onClick={()=>deleteTurn(selection)}>删除本轮</button>}<button className="text-button" onClick={()=>{setRaw(t.raw);setCopied(false);}}>查看原文</button>{studio&&<button className="text-button" disabled={branchBlocked} title={grant?.enabled?'从此回合创建新对话':'请在本会话插件设置中启用分支存档'} onClick={()=>{setBranchTurn(selection);setBranchName(s.name+'-分支');setError('');}}>⑂ 分支</button>}</div></article></Fragment>)}{renderFailures(turnCount)}</div>{modelUnavailable&&<p className="notice" role="status">当前模型暂不可用，请选择其他模型。</p>}{s?.historyWindow&&panel!=='history'&&historyError&&<p className="notice" role="alert">{historyError}</p>}{historyPending&&panel!=='history'&&<p className="notice">历史窗口设置结果待核对。<button disabled={busy||!!storageError} onClick={()=>saveHistory()}>恢复设置结果</button></p>}{s?.rollingSummary&&summary.error&&panel!=='summary'&&<p className="notice" role="alert">{summary.error}</p>}{s?.rollingSummary&&!s?.memoryPalace&&summaryNotice&&!busy&&<p className="notice">{summary.status?.busy?summaryActivity(summary.status)+'。':'有未确认的会话操作。'}<button disabled={summary.status?.busy} onClick={()=>summary.recover()}>恢复操作结果</button></p>}{s?.rollingSummary&&summary.status?.enabled&&!summary.status.v2&&!summary.status.config.model&&<p className="notice">请在自动总结设置中选择摘要模型。</p>}{s?.memoryPalace&&memory.error&&panel!=='memory'&&<p className="notice" role="alert">{memory.error}</p>}{s?.memoryPalace&&memoryNotice&&!busy&&!failureRows.length&&<p className="notice">{memory.status?memoryActivity(memory.status):'会话结果待核对'}。<button disabled={memory.status?.busy} onClick={()=>memory.recover()}>恢复操作结果</button></p>}{memory.status?.enabled&&!memory.status.config.model&&<p className="notice">请在记忆宫殿中选择记忆模型。</p>}{memory.status?.blocked&&!memory.unconfirmed&&<p className="notice">记忆更新未完成。请在宫殿中核对后明确更新，或停用插件。</p>}{local.selection&&<p className="notice">模型选择结果待核对。<button disabled={busy||!!storageError} onClick={()=>selectModel()}>恢复选择结果</button></p>}{(storageError||error&&!failureRows.some(row=>error===row.error||error===memoryFailureNotice(row.error)))&&<p className="notice" role="alert">{storageError||error}</p>}{notice&&<p role="status">{notice}</p>}{local.lifecycle&&<p className="notice">会话管理操作结果待核对。<button disabled={busy||!!storageError} onClick={()=>void changeSession()}>核对会话操作</button></p>}{trashed&&<p className="notice">此会话在回收站中。<button disabled={busy} onClick={()=>setPanel('trash')}>打开回收站</button></p>}{requestNotice&&!busy&&!failureRows.length&&<p className="notice">上次发送的结果还未确认。请先核对记录，避免重复生成。</p>}{local.branch&&<p className="notice">分支创建结果待核对。<button disabled={busy||!!storageError} onClick={()=>createBranch(true)}>恢复创建结果</button></p>}{incompatible&&<p className="notice">此存档与当前版本不兼容，已有内容仍可阅读。请创建新会话继续游玩。</p>}{s?.mode==='real'&&budgetExhausted&&<p className="notice">本卡额度已用完。仍可查看、创建分支和切换。</p>}
 {memory.status?.enabled&&<p className="memory-fee">本次发送最多 {memory.status.maxCalls} 次调用（含剧情、摘要与记忆）；未派发的额度会释放。{showMemoryBudgetWarning?(remaining===undefined?'额度状态待核对，请恢复记录后再试。':'下一次发送的可用额度不足，请先核对配置。'):''}</p>}

 {unknownKey&&<section className="notice" aria-label="未确认的请求">{endedDelivery(s?.requests[unknownKey]?.error)?<p>可以离开此页。需要确认执行或费用时，可查询原请求。</p>:<p>上次{unknownEntry?.[1].purpose==='story'?'正文':'总结'}请求的结果尚未确认。核对只查询原记录。</p>}
 <button type="button" disabled={busy||!!storageError||!!summary.status?.busy||!!memory.status?.busy} onClick={()=>void handleUnknown(false)}>核对原请求</button>
 {checkedUnknown?.id===sessionId&&checkedUnknown?.key===unknownKey&&checkedUnknown?.revision===s?.revision&&<><p>核对后仍无确定结果。放弃等待会保留原始记录和费用占用，迟到结果不会进入剧情。另行重试可能再次计费。</p>
 <button type="button" disabled={busy||!!storageError} onClick={()=>void handleUnknown(true)}>确认放弃等待并解锁</button></>}</section>}
 {toolsEnabled&&<div className="message-tools-bar">{s?.mode==='real'&&!s.managedChannel&&<button className="secondary" type="button" aria-pressed={display.stream} onClick={display.toggle}>{display.stream?'流式输出':'完整输出'}</button>}{display.warning&&<span role="status">{display.warning}</span>}{display.stream&&display.text&&(local.request||rewriteWatch)&&<section key={display.operationKey} className="message-stream" aria-label="正在生成的回复"><p className="turn-label" role="status">正在生成…</p><ConfigText scope={configScope} role="assistant" source={display.text} render={value=><StreamOutput raw={value} card={cardStoragePrefix()}/>}/></section>}</div>}
 {outputEdit&&<OutputEditor turn={outputEdit.ordinal} text={outputEdit.text} save={saveOutput} close={()=>setOutputEdit(null)}/>}
 {edit&&<Modal title="编辑输入" className="chat-dialog" close={()=>setEdit(null)}><form className="branch-form" onSubmit={e=>{e.preventDefault();void rewrite(edit,edit.text);}}><label htmlFor="message-edit">第 {edit.ordinal} 回合</label><textarea id="message-edit" autoFocus rows={8} maxLength={20000} value={edit.text} onChange={e=>setEdit({...edit,text:e.target.value})}/><p>在当前会话重新生成。原回复和后续剧情将保存为可恢复的历史版本。</p><button type="button" className="secondary" onClick={()=>setEdit(null)}>取消</button><button className="chat-primary" disabled={rewriteBlocked||!edit.text.trim()}>保存并重新生成</button></form></Modal>}
 {s?.frontier&&<AncientFrontier view={s.frontier} open={atlasOpen} setOpen={active=>{setAtlasOpen(active);if(!active && window.innerWidth<=800)setSidebar(false);}} disabled={busy||pending||!!local.draft.trim()||!!storageError} draft={input=>{persist({...client.current,draft:input});composer.current?.focus();}}/>}
 {pictures.gallery(null)}{pictures.modal}{speech.modal}{voiceInput.modal}{voiceLibrary.modal}
 </div></div><div className="chat-dock">{!managedActive&&s?.generationParameters&&catalog?.plugins.some(p=>p.id==='rpg.model-comparison')&&<ModelComparison sessionId={sessionId} enabled={!requirementsBlocked&&!!grants['rpg.model-comparison']?.enabled} getInput={()=>client.current.draft} setInput={value=>{persist({...client.current,draft:value});}} blocked={(value,ids)=>{setComparisonBlocked(value);setComparisonOperations(old=>JSON.stringify(old)===JSON.stringify(ids)?old:ids);}} changed={async()=>{accept(await api('sessions/'+sessionId));await loadBudget();await summary.refresh();await memory.refresh();}}/>}<div className="chat-tools" aria-label="聊天工具">
 {(world?.id==='genshin'?genshinShortcuts:world?.id==='daomu'?daomuShortcuts:[]).map(({label,text})=><button key={label} type="button"
   title={text} disabled={busy||pending||trashed||incompatible||!!local.lifecycle||!!storageError||(local.draft.length+text.length+(local.draft?1:0))>20000}
   onClick={()=>{const draft=client.current.draft;persist({...client.current,draft:(draft?draft+'\n':'')+text});composer.current?.focus();}}>{label}</button>)}
 {s?.generationParameters&&<button className="text-button" disabled={busy||pending||!grants['rpg.generation-parameters']?.enabled} onClick={()=>setPanel('parameters')}>生成参数</button>}{s?.requirements&&<button className="text-button" disabled={busy||(pending&&!requirementsBlocked)} onClick={()=>setPanel('requirements')}>持续要求{requirementsBlocked?' · 待核对':''}</button>}
 {s?.memoryComposition&&<button type="button" className="text-button" disabled={busy||pending} onClick={()=>setPanel('context')}>记忆上下文</button>}
 {summary.status?.enabled&&<button className="text-button" disabled={busy} onClick={()=>setPanel('summary')}>自动总结</button>}{memory.status?.enabled&&<button className="text-button" disabled={busy||!memory.status?.compatible} onClick={()=>setPanel('memory')}>记忆宫殿</button>}{grants['rpg.history-window']?.enabled&&<button className="text-button" disabled={busy||historyUnavailable} onClick={()=>setPanel('history')}>历史窗口</button>}
 {voiceInput.toolbar}{speech.toolbar}{voiceLibrary.toolbar}{pictures.toolbar}{!managedActive&&s&&grants['rpg.transcript']?.enabled&&<TranscriptTools id={s.id} name={s.name} disabled={busy||pending||!!storageError} opened={opened}/>}{studio&&<ModPanel card={cardStoragePrefix()} session={sessionId} busy={busy||pending}/>} {configScope&&<ConfigTools scope={configScope}/>}
 <button className="text-button" disabled={busy||!!local.lifecycle||trashed} hidden={frontierPreview||managedActive} onClick={()=>setPanel('versions')}>历史版本</button><button className="text-button" disabled={busy} onClick={restore}>核对记录</button>
 </div>{voiceInput.feedback}
 {world?.id==='star-rail'&&<div className="star-rail-shortcuts" aria-label="卡片快捷指令">
  {['评价系统','存档','修格式','角色锚定','主线校准','日常模式','第三人称','强制推进','聊天室'].map(label=><button type="button" key={label} disabled={busy||trashed||!!local.lifecycle||incompatible||!!initial.error} onClick={()=>{
   const text=[client.current.draft,'【'+label+'】'].filter(Boolean).join('\n');
   if(text.length>20000){setError('草稿已达到字数上限');return;}
   if(persist({...client.current,draft:text}))composer.current?.focus();
  }}>{label}</button>)}
 </div>}
 {s?.managed&&<ManagedDesk key={s.id} view={s.managed} turns={s.turns.length} draft={local.draft}
  busy={busy} pending={!!local.managedOp} run={manage} proceed={continueStory}
  blocked={deleteBlocked||voiceInput.active||comparisonBlocked}
  storyBlocked={memoryBudgetBlocked||historyUnavailable||modelUnavailable||sendBlocked(s,{...local,draft:'继续剧情'},busy,remaining)}/>}
 <form className="composer" onSubmit={e=>{e.preventDefault();void send();}}><textarea ref={composer} aria-label="对话输入" placeholder={engine&&s?.turns.length?'说说你的打算，确认后才会办理':'接下来，你想做什么？'} value={local.draft} disabled={busy||trashed||!!local.lifecycle||incompatible||!!initial.error} maxLength={20000} onChange={e=>persist({...client.current,draft:e.target.value})} onKeyDown={e=>{if(e.key==='Enter'&&!e.shiftKey&&!e.nativeEvent.isComposing){e.preventDefault();void send();}}}/><span>{local.draft.length}</span>{voiceInput.button}{generating?<button type="button" className="send" aria-label="取消生成" onClick={()=>api('sessions/'+sessionId+'/cancel',{}).catch(e=>setError(e.message))}>■</button>:<button className="send" aria-label="发送" disabled={!!engine?.pendingStory||voiceInput.active||trashed||requirementsBlocked||comparisonBlocked||!!storageError||memory.blocked||memoryBudgetBlocked||summary.blocked||historyUnavailable||modelUnavailable||sendBlocked(s,local,busy,remaining)}>↑</button>}</form><p className="composer-hint"><span>{engine?'聊天可提议行动 · 确认后办理':managedActive?'发送只写剧情 · 行动需提议并确认':'Enter 发送 · Shift + Enter 换行'}</span><span>{s?.managedChannel==='simulation'?`离线模拟 · 剩余 ${remaining??'待核对'} 次`:s?.mode==='real'?`可用 ${remaining??'待核对'} 次${reserved?` · 预留 ${reserved} 次`:''}`:'剧情离线预览'}</span></p></div></div>
 {(panel==='versions'||panel==='trash')&&<SessionHistoryDialog kind={panel} id={sessionId} busy={busy||pending&&!trashed} choose={chooseSessionChange} close={close}/>}
 {sessionChange&&<SessionChangeDialog target={sessionChange} busy={busy} confirm={()=>void changeSession(sessionChange)} close={()=>{if(!busy)setSessionChange(null);}}/>}
 {panel==='reading'&&<Modal title="阅读设置" className="chat-dialog reading-dialog" close={close}><fieldset><legend>阅读背景</legend><div className="two"><button className="secondary" aria-pressed={!reading.dark} onClick={()=>setReading({...reading,dark:false})}>浅色</button><button className="secondary" aria-pressed={reading.dark} onClick={()=>setReading({...reading,dark:true})}>深色</button></div></fieldset><label>正文字号 <output>{reading.font}px</output><input aria-label="正文字号" type="range" min={15} max={20} step={1} value={reading.font} onChange={e=>setReading({...reading,font:Number(e.target.value)})}/></label><label className="history-check"><input type="checkbox" checked={reading.wide} onChange={e=>setReading({...reading,wide:e.target.checked})}/>宽版阅读</label><p className="dialog-hint">仅调整平台文字的阅读方式。角色卡自带的排版保持原样。</p></Modal>}
 {panel==='list'&&<Modal title="对话列表" className="chat-dialog" close={close}><p className="dialog-hint">未发送的输入按对话保留，切换后自动恢复。</p><div className="history-list">{list.map(item=><button className="option" key={item.id} disabled={busy||!!storageError} onClick={()=>navigate(()=>{if(item.id===sessionId)close();else opened(item.id);})}><span><strong>{item.name}</strong><small>{item.turns} 回合{item.parentId?` · 从「${list.find(p=>p.id===item.parentId)?.name||'原对话'}」第 ${item.branchTurn} 回合分支`:''}</small></span><span>{item.id===sessionId?'当前':'打开 →'}</span></button>)}</div>{error&&<p role="alert">{error}</p>}</Modal>}
 {panel==='context'&&s?.memoryComposition&&<MemoryContext session={s} input={local.draft} close={close} review={v=>{setReviewed(v);close();}} changed={async()=>{setReviewed(null);accept(await api('sessions/'+sessionId));await memory.refresh();await summary.refresh();}}/>}
 {panel==='requirements'&&s?.requirements&&<PersistentRequirements sessionId={sessionId} close={close} blocked={setRequirementsBlocked} changed={async()=>{accept(await api('sessions/'+sessionId));await summary.refresh();await memory.refresh();}}/>}
 {panel==='parameters'&&s?.generationParameters&&<GenerationParameters sessionId={sessionId} close={close} changed={async()=>{accept(await api('sessions/'+sessionId));await loadPlugin();}}/>}
 {panel==='models'&&s?.modelSelection&&<ModelPicker current={s.modelSelection.current} models={modelList} loading={modelLoading} error={modelError||(!modelCanSelect?'当前会话暂不能切换模型':'')} locked={busy} refresh={loadModels} choose={m=>void selectModel(m)} close={close}/>}
 {panel==='plugins'&&<Modal title="会话插件" className="chat-dialog plugin-drawer" close={close}>
 <SessionPlugins market={hall?'/rpg/plugins?hall='+encodeURIComponent(hall.key)+'&session='+encodeURIComponent(sessionId):'/rpg/plugins?card='+worldId(cardStoragePrefix())} open={next=>{setPanel(next);if(next==='models')void loadModels();}} change={id=>{const p=catalog?.plugins.find(p=>p.id===id);if(p)void changePlugin(p);}} rows={(catalog?.plugins||[]).map(p=>{
  const g=grants[p.id],window=p.id==='rpg.history-window',model=p.id==='rpg.model-selector',mem=p.id==='rpg.memory-palace',sum=p.id==='rpg.rolling-summary',parameters=p.id==='rpg.generation-parameters',comparison=p.id==='rpg.model-comparison';
  const supported=parameters||comparison?!!s?.generationParameters:window?!!s?.historyWindow:model?!!s?.modelSelection:mem?!!s?.memoryPalace:sum?!!s?.rollingSummary:true;
  const locked=busy||(!g?.enabled&&(pending||historyPending||incompatible||!!local.selection||!!local.branch||(mem&&(memory.blocked||summary.blocked))||(sum&&summary.blocked)));
  const setting=parameters?{label:'设置参数',panel:'parameters',disabled:busy||pending||!g?.enabled}:mem?{label:'打开宫殿',panel:'memory',disabled:busy||!memory.status?.compatible}:sum?{label:'查看总结',panel:'summary',disabled:busy||!g?.enabled||!summary.status?.compatible}:window?{label:'设置',panel:'history',disabled:busy||pending||historyPending||!!local.selection||!!local.branch||!g?.enabled||historyUnavailable}:model?{label:'选择模型',panel:'models',disabled:busy||!modelCanSelect||pending||historyPending||!!local.selection||!!local.branch||memory.blocked||summary.blocked||!!storageError}:undefined;
  const presentation=sum&&!summary.status?.v2?{name:'自动总结',description:'整理较早的剧情，让故事保持连贯。',cost:'按摘要策略计费，发送前显示上限',detail:'由当前会话的摘要策略决定整理时机；可选择独立模型，完整原文保留。'}:undefined;
  return {id:p.id,name:p.name,enabled:!!g?.enabled,installed:!!g?.installed,known:!!g,supported,locked,setting,presentation,upgradeRequired:needsPluginUpgrade(p),version:p.version,installedVersion:p.installedVersion,reason:g?.reason};
 })}/>{voiceInput.plugin}{pluginError&&<p role="alert">{pluginError}<button onClick={()=>void loadPlugin()}>重新读取</button></p>}
 </Modal>}
 {panel==='memory'&&memory.status?.compatible&&<MemoryPalaceDialog status={memory.status} sessionId={sessionId} busy={busy} pending={memory.unconfirmed} error={memory.error} perform={memory.perform} recover={()=>void memory.recover()} close={close}/>}
 {panel==='summary'&&summary.status?.compatible&&(summary.status.v2?<SummaryV2Dialog status={summary.status} sessionId={sessionId} busy={busy} pending={summary.unconfirmed} error={summary.error||pluginError} perform={summary.perform} disable={()=>{const plugin=catalog?.plugins.find(p=>p.id==='rpg.rolling-summary');return plugin&&grants[plugin.id]?.enabled?changePlugin(plugin):Promise.resolve(false);}} recover={()=>void summary.recover()} close={close}/>:<RollingSummaryDialog status={summary.status} sessionId={sessionId} busy={busy} pending={summary.unconfirmed} error={summary.error} save={v=>summary.perform('settings',v)} update={()=>void summary.perform('update')} recover={()=>void summary.recover()} close={close}/>)}
 {panel==='history'&&s?.historyWindow&&<HistoryWindowDialog hasCharacter={!!s.characterText} config={history?.config||s.historyWindow.config} busy={busy} pending={historyPending} error={historyError} save={v=>void saveHistory(v)} recover={()=>void saveHistory()} close={close}/>}
 {branchTurn!==null&&<Modal title="创建分支" className="chat-dialog" close={close}><form className="branch-form" onSubmit={e=>{e.preventDefault();void createBranch();}}><p>保留截至第 {branchTurn.ordinal} 回合的记录，在新对话中尝试另一种选择。</p>{s?.memoryPalace&&!s.memoryComposition&&<label><input type="checkbox" checked={useComposition} onChange={e=>setUseComposition(e.target.checked)}/>在续聊副本使用新版记忆策略</label>}<label htmlFor="branch-name">新对话名称</label><input autoFocus id="branch-name" value={branchName} maxLength={80} disabled={busy||!!local.branch} onChange={e=>setBranchName(e.target.value)}/><p className="dialog-hint">创建不会调用模型。原对话{local.draft?'及未发送的输入':''}会保留。</p>{error&&<p role="alert">{error}</p>}<div className="two"><button type="button" className="secondary" disabled={busy} onClick={close}>取消</button>{local.branch?<button className="chat-primary" type="button" disabled={busy} onClick={()=>createBranch(true)}>恢复创建结果</button>:<button className="chat-primary" disabled={busy||!branchName.trim()||!!storageError}>{busy?'正在创建…':'创建并进入'}</button>}</div></form></Modal>}
 {raw!==null&&<Modal title="保存的原文" className="chat-dialog" close={()=>setRaw(null)}><pre className="raw-card">{raw}</pre><button className="chat-primary full" onClick={()=>navigator.clipboard.writeText(raw).then(()=>setCopied(true)).catch(()=>setError('剪贴板不可用'))}>{copied?'已复制':'复制原文'}</button></Modal>}
 </section>;
}
