import {useCallback,useEffect,useRef,useState} from 'react';
import {createStatusRead,statusReadKey} from './status-read';
import {cardStoragePrefix} from './session-client';
import {Modal} from './modal';
import {ModelPicker} from './model-picker';
import type {ModelItem} from './model-picker';
import {api,ApiError} from './session-client';
import type {Session,ModelChoice} from './session-client';
import AutoSummaryDialog,{type SummaryChange} from './auto-summary-dialog';
import './rolling-summary.css';
export type SummaryStatus={compatible:boolean;enabled:boolean;busy:boolean;sessionRevision:number;summaryRevision:number;pendingOperationId:string|null;config:{timing:'before'|'after';model:ModelChoice|null};activeVersionId:string|null;versions:{id:string;kind:string;coveredThrough:number;effectiveText:string;raw:string|null;compression?:{raw:string;rawHash:string}}[];updatePlan?:{kind:"summary"|"compression";maxCalls:number}|null;compressionAttempts?:{operationId:string;status:string;raw:string;compressedRaw:string|null}[];effectivePolicy:{revision:string;mode:string;needsUpdate:boolean;memoryEnabled?:boolean};taskState:{blocked:string|null;operations:Record<string,{status:string;kind:string;purpose?:'summary'|'compression'|'story'|'memory'|null;overflow?:boolean}>};v2?:{large:string;covered:number;turns:{id:number;small:string}[];canRegenerateLarge:boolean}};
const key=(id:string)=>cardStoragePrefix()+'-summary-operation:'+id;
export function summaryActivity(status:SummaryStatus,pending=false){
 if(status.busy){const task=Object.values(status.taskState.operations).find(o=>['pending','unknown'].includes(o.status));return task?.purpose==='compression'?'正在压缩摘要':task?.purpose==='summary'?'正在更新摘要':task?.purpose==='memory'?'正在整理记忆':task?.purpose==='story'?'正在生成剧情':'会话操作进行中';}
 const task=Object.values(status.taskState.operations).find(o=>['pending','unknown'].includes(o.status)),blocked=status.taskState.blocked?status.taskState.operations[status.taskState.blocked]:null;
 return pending?(task?.overflow?'压缩结果待核对':'结果待核对'):blocked?(blocked.overflow?'压缩未完成，原有效摘要保留':'更新未完成'):status.versions.find(v=>v.id===status.activeVersionId)?.compression?'已完成二次压缩 · 原文已保留':'已保存';
}
export function useRollingSummary(s:Session|null,accept:(s:Session)=>void){
 const [status,setStatus]=useState<SummaryStatus|null>(null),[error,setError]=useState(''),[statusError,setStatusError]=useState(''),[working,setWorking]=useState(false),[pending,setPending]=useState<{operationId:string}|null>(null),[storageBroken,setBroken]=useState(false);
 const reads=useRef(createStatusRead<SummaryStatus|null>());
 const current=useRef(s),handler=useRef(accept),lock=useRef(false),live=useRef(true),seq=useRef(0);current.current=s;handler.current=accept;
 async function refresh(){const id=current.current?.id;if(!id||!current.current?.rollingSummary)return null;return reads.current.run(statusReadKey(current.current),async()=>{const v=++seq.current;try{const h=await api('sessions/'+id+'/rolling-summary');if(live.current&&v===seq.current&&current.current?.id===id){setStatus(h);setStatusError('');if(h.sessionRevision!==current.current?.revision){const next=await api('sessions/'+id);if(live.current&&v===seq.current)handler.current(next);}}return h as SummaryStatus;}catch{if(live.current&&v===seq.current&&current.current?.id===id){setStatus(null);setStatusError('自动总结状态暂不可用，请恢复记录核对。');}return null;}});}
 useEffect(()=>{live.current=true;if(!s?.rollingSummary)return;try{const raw=localStorage.getItem(key(s.id));if(raw){const x=JSON.parse(raw);if(!/^[a-zA-Z0-9-]{1,80}$/.test(x?.operationId))throw Error();setPending(x);}}catch{setBroken(true);setError('无法读取总结操作记录，请保留浏览器数据。');}void refresh();return()=>{live.current=false;seq.current++;reads.current.clear();};},[s?.id,!!s?.rollingSummary]);
 const polling=!!(working||status?.busy||status?.pendingOperationId);
 useEffect(()=>{
  if(!s?.rollingSummary)return;
  const onFocus=()=>void refresh();
  window.addEventListener('focus',onFocus);
  if(status?.sessionRevision!==s.revision)void refresh();
  const timer=polling?setInterval(onFocus,1500):undefined;
  return ()=>{window.removeEventListener('focus',onFocus);clearInterval(timer);};
 },[s?.id,s?.revision,!!s?.rollingSummary,polling]);
 function persist(value:{operationId:string}|null){try{if(storageBroken)return false;if(value)localStorage.setItem(key(current.current!.id),JSON.stringify(value));else localStorage.removeItem(key(current.current!.id));setPending(value);return true;}catch{setBroken(true);setError('总结操作记录未能保存，请保留浏览器数据。');return false;}}
 async function perform(action:string,payload:Record<string,unknown>={}){
  if(lock.current||storageBroken||pending)return false;lock.current=true;setWorking(true);setError('');
  try{const h=await refresh();if(!h?.compatible)throw Error();const body={operationId:crypto.randomUUID(),expectedSessionRevision:h.sessionRevision,...(action==='update'||action==='v2-regenerate'?{expectedContextPolicyRevision:h.effectivePolicy.revision}:{expectedSummaryRevision:h.summaryRevision}),...payload};
   if(!persist({operationId:body.operationId}))return false;const result=await api('sessions/'+current.current!.id+'/rolling-summary/'+action,body);handler.current(result.session);if(!['pending','unknown'].includes(result.operation?.status))persist(null);await refresh();if(['failed','pending','unknown','revoked','cancelled','not-applied'].includes(result.operation?.status)){setError('更新未完成，原摘要保留。请核对结果后明确更新或停用。');return false;}return true;
  }catch(e){if(e instanceof ApiError&&e.status<500&&e.message!=='REQUEST_FAILED')persist(null);setError('操作未完成，请恢复操作结果核对；不会自动重试。');return false;}finally{lock.current=false;setWorking(false);}
 }
 async function recover(operationId?:string){if(lock.current||storageBroken)return;lock.current=true;setWorking(true);setError('');try{const h=await refresh();if(!h)throw Error();const id=operationId||pending?.operationId||h.pendingOperationId||Object.entries(h.taskState.operations).find(([,o])=>['pending','unknown'].includes(o.status))?.[0];if(!id){setError('没有待恢复的操作。');return;}const result=await api('sessions/'+current.current!.id+'/rolling-summary/recover',{operationId:id,expectedSessionRevision:h.sessionRevision,expectedSummaryRevision:h.summaryRevision});handler.current(result.session);if(['pending','unknown'].includes(result.operation.status))setError('结果仍未确认，请保留记录；不会换 ID 重发。');else{persist(null);setError(result.operation.status==='complete'?'已核对保存结果，没有重新派发。':'已核对为未完成，原有效摘要保留。');}await refresh();}catch{setError('恢复未完成，请稍后用原操作核对。');}finally{lock.current=false;setWorking(false);}}
 const unconfirmed=!!pending||!!status?.pendingOperationId||!!status&&Object.values(status.taskState.operations).some(o=>['pending','unknown'].includes(o.status));
 const blockedExceptTask=!!s?.rollingSummary&&(storageBroken||working||!status?.compatible||status.sessionRevision!==s.revision||unconfirmed||status.busy||status.enabled&&!status.v2&&!status.config.model);
 const blocked=blockedExceptTask||!!(status?.enabled&&status.taskState.blocked);
 return {status,error:error||statusError,working,pending,unconfirmed,blocked,blockedExceptTask,refresh,perform,recover};
}
export function SummaryV2Dialog({status,sessionId,busy,pending,error,perform,disable,recover,close}:{status:SummaryStatus;sessionId:string;busy:boolean;pending:boolean;error:string;perform:(action:string,payload:Record<string,unknown>)=>Promise<boolean>;disable:()=>Promise<boolean>;recover:()=>void;close:()=>void}){
 const loadModels=useCallback(async()=>{
  const {models}:{models:ModelItem[]}=await api('sessions/'+sessionId+'/rolling-summary/catalog');
  return models.filter(m=>m.available).map(m=>({value:m.selectionId,revision:m.selectionRevision,label:m.name||m.model}));
 },[sessionId]);
 const model=status.config.model?.selectionId||'';
 async function change(operation:SummaryChange){
  const expectedSessionRevision=status.sessionRevision;
  const expected={expectedSessionRevision,expectedSummaryRevision:status.summaryRevision};
  if(operation.action==='settings'){
   if(!operation.enabled)return disable();
   const selection=operation.model?{selectionId:operation.model,selectionRevision:operation.modelRevision}:null;
   return perform('v2-settings',{...expected,text:operation.large??null,...(operation.model!==model?{selection}:{})});
  }
  if(operation.action==='edit-small')return perform('v2-edit',{...expected,turn:operation.turn,text:operation.text});
  return perform('v2-regenerate',{expectedSessionRevision,expectedContextPolicyRevision:status.effectivePolicy.revision,summaryTurn:operation.action==='small'?operation.turn:null});
 }
 return <AutoSummaryDialog session={{...status.v2!,model,modelLabel:status.config.model?.model,enabled:status.enabled}} defaultModel loadModels={loadModels} busy={busy||status.busy}
  locked={pending||!status.enabled} error={error|| (status.taskState.blocked?'上次总结未完成，可以重新生成。':'')} change={change} recover={pending?recover:undefined} close={close}/>;
}
export function RollingSummaryDialog({status,sessionId,busy,pending,error,save,update,recover,close}:{status:SummaryStatus;sessionId:string;busy:boolean;pending:boolean;error:string;save:(v:Record<string,unknown>)=>Promise<boolean>;update:()=>void;recover:()=>void;close:()=>void}){
 const [base,setBase]=useState(status);
 const active=base.versions.find(v=>v.id===base.activeVersionId),[model,setModel]=useState(status.config.model),[timing,setTiming]=useState(status.config.timing),[text,setText]=useState(active?.effectiveText||''),[models,setModels]=useState<ModelItem[]>([]),[picker,setPicker]=useState(false),[loading,setLoading]=useState(false),[modelError,setModelError]=useState('');
 const pristine=text===(active?.effectiveText||'')&&timing===base.config.timing&&model?.selectionId===base.config.model?.selectionId;
 useEffect(()=>{if(pristine&&status.summaryRevision!==base.summaryRevision){setBase(status);setModel(status.config.model);setTiming(status.config.timing);setText(status.versions.find(v=>v.id===status.activeVersionId)?.effectiveText||'');}},[status,pristine,base.summaryRevision]);
 const stale=status.summaryRevision!==base.summaryRevision;
 const dirty=text!==(active?.effectiveText||''),invalid=dirty&&(!text.trim()||Array.from(text).length>10000),locked=busy||pending||status.busy;
 async function load(){setLoading(true);setModelError('');try{setModels((await api('sessions/'+sessionId+'/rolling-summary/catalog')).models);}catch{setModelError('摘要模型列表暂不可用');}finally{setLoading(false);}}
 return <><Modal title="自动总结" className="chat-dialog summary-dialog" close={()=>{if(!picker)close();}}><form onSubmit={e=>{e.preventDefault();if(!locked&&!stale&&model?.selectionId&&!invalid)void save({expectedSessionRevision:base.sessionRevision,expectedSummaryRevision:base.summaryRevision,timing,selectionId:model.selectionId,catalogRevision:model.selectionRevision,text:dirty?text:null}).then(ok=>{if(ok)close();});}}>
 <label className="summary-label">摘要模型</label><button className="secondary summary-model" type="button" disabled={locked} onClick={()=>{setPicker(true);void load();}}>{models.find(m=>m.selectionId===model?.selectionId)?.name||model?.model||'选择摘要模型'} ▾</button>
 <fieldset className="summary-timing" disabled={locked}><legend>更新时间</legend>{(['before','after'] as const).map(v=><label key={v}><input type="radio" name="summary-timing" checked={timing===v} onChange={()=>setTiming(v)}/>{v==='before'?'发送前更新':'回复后后台更新'}</label>)}</fieldset><p className="dialog-hint">{timing==='after'?'回复后自动总结；离开页面后，已派发的任务仍会继续并消耗额度。':'需要更新时先总结，再生成剧情；已有摘要可用时不会重复总结。'}</p>
 <label className="summary-label" htmlFor="rolling-summary-text">当前摘要</label><p className="dialog-hint">{active?`覆盖至第 ${active.coveredThrough} 回合`:'尚无摘要，历史超过一回合后按所选时机更新。'} · {summaryActivity(status,pending)}</p>
 <textarea id="rolling-summary-text" aria-label="摘要内容" value={text} disabled={!active||locked} placeholder="生成摘要后，可在这里修改。" onChange={e=>setText(e.target.value)}/>{invalid&&<p role="alert">摘要需有正文，且不能超过 10000 个字符。</p>}
 <details className="summary-revisions"><summary>原文与历史修订</summary>{status.versions.length?status.versions.map((v,i)=><section key={v.id}><strong>版本 {i+1} · {v.kind==='manual'?'人工修订':v.compression?'二次压缩原文':'生成原文'} · 覆盖至第 {v.coveredThrough} 回合</strong><pre>{v.raw??v.effectiveText}</pre>{v.compression&&<details><summary>压缩前原文（{Array.from(v.compression.raw).length} 字符）</summary><pre>{v.compression.raw}</pre></details>}<button type="button" className="text-button" disabled={locked||v.coveredThrough!==active?.coveredThrough} onClick={()=>setText(v.effectiveText)}>填入此修订</button></section>):<p className="dialog-hint">生成摘要后，可查看原文和修订。</p>}{status.compressionAttempts?.map((a,i)=><section key={a.operationId}><strong>未生效的压缩记录 {i+1}</strong><details><summary>超长摘要原文（{Array.from(a.raw).length} 字符）</summary><pre>{a.raw}</pre></details>{a.compressedRaw!==null&&<details><summary>压缩返回原文（{Array.from(a.compressedRaw).length} 字符）</summary><pre>{a.compressedRaw||"（空输出）"}</pre></details>}</section>)}</details>
 <p className="summary-fee dialog-hint">{status.effectivePolicy.memoryEnabled?'总结与记忆分别整理，额外调用模型；当前更新上限以按钮为准，发送总上限见输入框上方。':'总结与剧情共用额度；每次总结最多 2 次调用，连同剧情最多 3 次。'}超过 10000 字符时再压缩一次，失败即暂停；未派发的不占额度。固定保留最近一个完整回合，完整历史仍保存。</p>{stale&&<p role="alert">摘要已在其他操作中更新。请保留编辑内容，关闭后重新打开核对。</p>}{error&&<p role="alert">{error}</p>}
 {pending?<button type="button" className="text-button" disabled={busy||status.busy} onClick={recover}>恢复操作结果</button>:status.enabled&&status.config.model&&status.effectivePolicy.needsUpdate&&status.updatePlan&&<button type="button" className="text-button" disabled={locked||dirty||timing!==status.config.timing||model?.selectionId!==status.config.model.selectionId} onClick={update}>{status.updatePlan.kind==="compression"?"再次压缩 · 1 次调用":`更新${status.effectivePolicy.memoryEnabled?"摘要与记忆":"摘要"} · 最多 ${status.updatePlan.maxCalls} 次调用`}</button>}
 <div className="two"><button type="button" className="secondary" onClick={close}>取消</button><button className="chat-primary" disabled={locked||stale||!model?.selectionId||invalid}>{busy?'正在保存…':'保存'}</button></div></form></Modal>
 {picker&&<ModelPicker current={model||{kind:'controlled',model:'选择摘要模型'}} models={models} loading={loading} error={modelError} locked={busy} refresh={load} choose={m=>{setModel({kind:'controlled',model:m.model,selectionId:m.selectionId,selectionRevision:m.selectionRevision});setPicker(false);}} close={()=>setPicker(false)}/>}</>;
}
