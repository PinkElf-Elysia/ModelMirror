import {useEffect,useState} from 'react';
import {api,type Session} from './session-client';
import {Modal} from './modal';

export type ReviewedContext={input:string;previewHash:string;omitGaps?:true};
type Preview={previewHash:string;timeline:{selectedTurns:number[];importedCount:number;largeThrough:number;smallTurns:number[];gaps:number[];missingImported:number};
 contextLength:number|null;outputReserved:number|null;capacityError:string|null;inputByteUpperBound:number;entries:{id:string;version:number}[];scanFrom:number|null;scanThrough:number|null;estimatedInputTokens:number;stages:string[]};
const numbers=(values:number[])=>values.join('、')||'无';
const stageNames:Record<string,string>={story:'正文','round-summary-small':'小结','round-summary-merge':'大总结','memory-after':'宫殿整理'};

export function MemoryContext({session,input,close,review,changed}:{session:Session;input:string;close:()=>void;review:(value:ReviewedContext)=>void;changed:()=>Promise<void>}){
 const settings=session.memoryComposition!;
 const [tail,setTail]=useState(settings.summaryTail),[full,setFull]=useState(settings.fullHistory);
 const [preview,setPreview]=useState<Preview|null>(null),[error,setError]=useState(''),[saving,setSaving]=useState(false);
 const path='sessions/'+session.id+'/memory-composition/';
 useEffect(()=>{let active=true;setPreview(null);setError('');
  if(input.trim())api(path+'preview',{input}).then(p=>{if(active)setPreview(p);}).catch(e=>{if(active)setError(e.message);});
  return()=>{active=false;};
 },[input,path,session.revision]);
 const dirty=tail!==settings.summaryTail||full!==settings.fullHistory;
 async function save(){setSaving(true);setError('');try{await api(path+'settings',{expectedSessionRevision:session.revision,summaryTail:tail,fullHistory:full});await changed();}catch(e){setError((e as Error).message);}finally{setSaving(false);}}
 const t=preview?.timeline,missing=!!(t?.gaps.length||t?.missingImported);
 return <Modal title="本次记忆上下文" className="chat-dialog" close={close}><div className="branch-form">
  <label>仅开启总结时保留的原文<select value={tail} onChange={e=>setTail(e.target.value==='1'?1:0)}><option value={1}>最近 1 轮</option><option value={0}>0 轮（纯摘要）</option></select></label>
  <label><input type="checkbox" checked={full} onChange={e=>setFull(e.target.checked)}/>每次携带完整历史</label>
  {dirty&&<button type="button" disabled={saving} onClick={()=>void save()}>保存设置</button>}
  {!input.trim()&&<p>输入下一步行动后可预览。</p>}
  {preview&&t&&!dirty&&<><dl><dt>完整原文轮次</dt><dd>{numbers(t.selectedTurns)}{t.importedCount>0&&'，另含导入回合 '+t.importedCount}</dd>
    <dt>大总结覆盖</dt><dd>{t.largeThrough?'第 1–'+t.largeThrough+' 轮':'无'}</dd><dt>小结轮次</dt><dd>{numbers(t.smallTurns)}</dd>
    <dt>宫殿召回</dt><dd>{preview.entries.map(e=>e.id+'（修订 '+e.version+'）').join('、')||'无'}</dd>
    <dt>宫殿本地扫描</dt><dd>{preview.scanFrom?'第 '+preview.scanFrom+'–'+preview.scanThrough+' 轮':'无历史扫描'}</dd>
    <dt>正文输入估算</dt><dd>约 {preview.estimatedInputTokens} tokens，保守上界 {preview.inputByteUpperBound}。模型容量 {preview.contextLength??'未提供'}，输出预留 {preview.outputReserved??'未提供'}</dd><dt>预计调用 {preview.stages.length} 次</dt><dd>{preview.stages.map(s=>stageNames[s]||s).join('、')}</dd></dl>
    {preview.capacityError&&<p role="alert">{preview.capacityError==='MODEL_CONTEXT_CAPACITY'?'输入与输出预留超过模型容量。请缩短历史窗口或当前输入。':'完整历史模式需要模型提供可核验的容量和输出预留。'}</p>}
    {missing&&<p role="alert">缺少摘要的回合：{numbers(t.gaps)}。另有 {t.missingImported} 个导入回合没有摘要。可调整窗口，或同意仅在本次发送时省略。</p>}
    <button type="button" disabled={!!preview.capacityError} onClick={()=>review({input,previewHash:preview.previewHash,...(missing?{omitGaps:true}:{})})}>{missing?'本次同意省略并返回输入框':'采用本次预览'}</button></>}
  {error&&<p role="alert">{error}</p>}</div></Modal>;
}
