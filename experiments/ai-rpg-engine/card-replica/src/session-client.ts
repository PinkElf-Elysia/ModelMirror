import {currentHall} from './hall-route';
import {validTurnTarget,type TurnTarget} from './turn-timeline';
export type LifecycleRecord={id:string;body:{action:'rewind'|'delete-turn'|'dismiss-request'|'restore-version'|'delete'|'restore-trash';operationId:string;expectedRevision:number;turn?:TurnTarget;cancelledSummaryId?:string;requestId?:string;versionId?:string}};
export type GenerationExpectation={parameterRevision:number;authorizationRevision:string};
export type RequestRecord={previewHash?:string;omitGaps?:true;expectedGeneration?:GenerationExpectation;input:string;requestId:string;revision:number;expectedSelectionRevision?:number;expectedMemoryRevision?:number;expectedContextPolicyRevision?:string;expectedHistoryPolicyRevision?:string};
export type BranchRecord={useComposition?:true;operationId:string;expectedSessionRevision:number;turn:TurnTarget;name:string};
export type SelectionRecord={operationId:string;expectedSessionRevision:number;selectionRevision:number;selectionId:string;catalogRevision:string};
export type ModelChoice={kind:'fixed'|'controlled';model:string;selectionId?:string;selectionRevision?:string};
export type HistoryConfig={turns:number;includeInitialCharacter:boolean};
export type HistoryOperation=HistoryConfig&{operationId:string;expectedSessionRevision:number;expectedConfigRevision:number};
export type HistoryStatus={compatible:boolean;reason?:string;enabled:boolean;sessionRevision:number;configRevision:number;config:HistoryConfig;pendingOperationId:string|null;historyPolicyRevision:string};
export const validHistoryOperation=(x:HistoryOperation)=>!!x&&typeof x.operationId==='string'&&Number.isSafeInteger(x.expectedSessionRevision)&&x.expectedSessionRevision>=0&&Number.isSafeInteger(x.expectedConfigRevision)&&x.expectedConfigRevision>=0&&Number.isInteger(x.turns)&&x.turns>=1&&x.turns<=50&&typeof x.includeInitialCharacter==='boolean';
export type ClientState={managedOp?:string|null;failed?:{requestId:string;input:string;partial?:string;error?:string}|null;lifecycle?:LifecycleRecord|null;draft:string;request:RequestRecord|null;branch:BranchRecord|null;selection?:SelectionRecord|null;historySetting?:HistoryOperation|null};
export type Session={managedChannel?:import('./managed/types').ManagedChannel;managed?:import('./managed/types').ManagedView;memoryComposition?:{version:string;summaryTail:0|1;fullHistory:boolean};frontier?:import('./ancient-frontier').FrontierView|null;requirements?:{sessionRevision:number;revision:number;text:string};generationParameters?:{revision:number;enabled:boolean;expected:GenerationExpectation};importedTurns?:{requestId:string;html:string;input:string;outputEdited?:boolean;raw:string}[];id:string;name:string;characterText:string;revision:number;mode:string;parentId?:string;branchTurn?:number;memoryPalace?:{supported:boolean};rollingSummary?:{supported:boolean};historyWindow?:{config:HistoryConfig;configRevision:number;pendingOperationId:string|null};runtime?:{compatible:boolean;code:string|null};modelSelection?:{revision:number;current:ModelChoice};turns:{origin?:string;model?:{actualModel:string|null;requestedModel:string};requestId:string;input:string;outputEdited?:boolean;raw:string;html:string;at:string}[];requests:Record<string,{status:string;error?:string;input?:string;partial?:string;outcome?:string;dismissed?:boolean;position?:{afterTurn:number;attemptOrder:number}}>};
export class ApiError extends Error{constructor(message:string,public status:number){super(message);}}
const studioPath=()=>typeof location==='undefined'?null:location.pathname.match(/^\/rpg-app\/(earth|god|xingjian|ancient|cultivation|lord-of-mysteries|blue-fish|douluo|dragon-raja|jinyong|ai-girls|type-moon|american-horror|slime|modern-life|doupo|star-rail|naruto|genshin|cyberpunk|oasis|daomu|medieval|elderland|harry-potter)\//);
export const cardStoragePrefix=()=>currentHall()?.storage||studioPath()?.[1]||'earth';
export const inStudioCard=()=>!!currentHall()||!!studioPath();
export const archiveRoot=()=>{const hall=currentHall();if(hall)return hall.root;const id=cardStoragePrefix();return '/rpg-app/'+id+(['ancient','cultivation','lord-of-mysteries','blue-fish','douluo','dragon-raja','jinyong','ai-girls','type-moon','american-horror','slime','modern-life','doupo','star-rail','naruto','genshin','cyberpunk','oasis','daomu','medieval','elderland','harry-potter'].includes(id)?'/chat/':'/');};
export const localCatalog=()=>!['earth','god'].includes(cardStoragePrefix());
export const supportsCustomConfig=()=>inStudioCard();
export function customScope(id:string){
 if(!supportsCustomConfig())return '';
 const card=currentHall()?.config||cardStoragePrefix();
 return card+':'+(['earth','god'].includes(card)?'classic':'archive')+':'+id;
}
export async function api(path:string,body?:unknown){const modSend=body&&inStudioCard()?/^sessions\/([\w-]+)\/send$/.exec(path):null;const request=modSend?async(url:string,options:RequestInit)=>(await import('./mod-library')).modRequest(cardStoragePrefix(),modSend[1],url,options,customScope(modSend[1])):fetch;const response=await request((inStudioCard()?archiveRoot()+'api/':'/api/')+path,body===undefined?{}:{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)});const data=await response.json();if(!response.ok){
 const capacity=currentHall()&&[409,413].includes(response.status)&&
  ['PUBLISHED_REQUEST_TOO_LARGE','PUBLISHED_CONTEXT_CAPACITY_EXCEEDED'].includes(data.error)&&typeof data.message==='string';
 throw new ApiError(capacity?data.message.slice(0,600):data.error||'本地请求未完成',response.status);
}return data;}
export async function catalogApi(){const r=await fetch(localCatalog()?archiveRoot()+'api/plugins':'/rpg-app/api/plugins');if(!r.ok)throw Error('插件目录暂不可用，聊天仍可使用。');return r.json();}
export const emptyClientState=():ClientState=>({draft:'',request:null,branch:null});
const key=(id:string)=>cardStoragePrefix()+'-chat-v1:'+id;
export function readClientState(id:string,storage:Pick<Storage,'getItem'>=localStorage):ClientState{
 const raw=storage.getItem(key(id));if(!raw)return emptyClientState();const x=JSON.parse(raw);
 if(x?.managedOp!=null&&(typeof x.managedOp!=='string'||!/^[a-zA-Z0-9-]{1,80}$/.test(x.managedOp)))throw Error('行动编号无法读取，请保留原始草稿。');
 if(x?.lifecycle!=null&&!(typeof x.lifecycle.id==='string'&&/^[a-zA-Z0-9-]{1,80}$/.test(x.lifecycle.id)&&typeof x.lifecycle.body?.operationId==='string'&&['rewind','delete-turn','dismiss-request','restore-version','delete','restore-trash'].includes(x.lifecycle.body.action)&&Number.isSafeInteger(x.lifecycle.body.expectedRevision)))throw Error('会话管理记录无法读取，请保留浏览器数据。');
 if(x?.historySetting!=null&&!validHistoryOperation(x.historySetting))throw Error('历史窗口设置记录无法读取，请保留浏览器数据。');
 if(x?.request?.expectedGeneration!==undefined){const g=x.request.expectedGeneration;if(!g||Object.keys(g).sort().join(',')!=='authorizationRevision,parameterRevision'||!Number.isSafeInteger(g.parameterRevision)||g.parameterRevision<0||!/^[a-f0-9]{64}$/.test(g.authorizationRevision))throw Error('生成参数版本无法读取');}
 if(x?.request?.expectedMemoryRevision!==undefined&&(!Number.isSafeInteger(x.request.expectedMemoryRevision)||x.request.expectedMemoryRevision<0))throw Error('记忆版本无法读取');
 if(x?.request?.expectedContextPolicyRevision!==undefined&&!/^[a-f0-9]{64}$/.test(x.request.expectedContextPolicyRevision))throw Error('上下文策略版本无法读取');
 if(x?.request?.expectedHistoryPolicyRevision!==undefined&&!/^[a-f0-9]{64}$/.test(x.request.expectedHistoryPolicyRevision))throw Error('历史策略版本无法读取');
 if(x?.selection!=null&&!(typeof x.selection.operationId==='string'&&Number.isSafeInteger(x.selection.expectedSessionRevision)&&Number.isSafeInteger(x.selection.selectionRevision)&&typeof x.selection.selectionId==='string'&&typeof x.selection.catalogRevision==='string'))throw Error('模型选择记录无法读取，请保留浏览器数据。');
 if(x?.request?.expectedSelectionRevision!==undefined&&!Number.isSafeInteger(x.request.expectedSelectionRevision))throw Error('发送模型版本无法读取');
 if(!x||typeof x.draft!=='string'||x.draft.length>20000||!(x.request===null||typeof x.request?.input==='string'&&typeof x.request?.requestId==='string'&&Number.isInteger(x.request?.revision))||!(x.branch===null||typeof x.branch?.operationId==='string'&&typeof x.branch?.name==='string'&&Number.isInteger(x.branch?.turn)&&Number.isInteger(x.branch?.expectedSessionRevision)))throw Error('本地草稿记录无法读取，请保留浏览器数据并核对。');return x;
}
export function writeClientState(id:string,state:ClientState,storage:Pick<Storage,'setItem'>=localStorage){storage.setItem(key(id),JSON.stringify(state));}
export function reconcileClientState(state:ClientState,s:Pick<Session,'requests'>):ClientState{if(state.failed&&(s.requests[state.failed.requestId]?.status==='complete'||s.requests[state.failed.requestId]?.dismissed))state={...state,failed:null};const req=state.request;if(!req)return state;const status=s.requests[req.requestId]?.status;if(!['complete','failed','cancelled'].includes(status||''))return state;return {...state,draft:status==='complete'&&state.draft===req.input?'':state.draft,request:null};}
export function sendBlocked(s:Session|null,local:ClientState,busy:boolean,remaining?:number){return !s||!!local.managedOp||!!(s.managed?.active&&(s.managed.review||s.managed.dialogue?.pending?.accepted===false))||busy||!!local.lifecycle||!local.draft.trim()||!!local.request||!!local.branch||!!local.selection||!!local.historySetting||!!s.historyWindow?.pendingOperationId||s.runtime?.compatible===false||Object.values(s.requests).some(r=>r.status==='pending')||(s.mode==='real'&&(remaining===undefined||remaining<=0));}
