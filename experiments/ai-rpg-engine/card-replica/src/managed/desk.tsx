import {EnginePreview} from './engine';
import {useEffect,useRef,useState} from 'react';
import {DisclosurePreview,DeliveryHistory} from './delivery';
import {EvolutionNotice,OpportunityReview} from './evolution';
import {ParticipantNotice,VisitSetup} from './participant';
import {ReadingBasis} from './basis';
import {Modal} from '../modal';
import type {Change,ManagedCommand,ManagedResult,ManagedView,Perspective,Speech} from './types';
import './desk.css';

type Props={
  view:ManagedView;turns:number;draft:string;busy:boolean;blocked:boolean;storyBlocked:boolean;pending:boolean;
  run:(kind:ManagedCommand,data?:object,pauseForVoice?:boolean)=>Promise<ManagedResult>;
  proceed:()=>void;
};

function Changes({items}:{items:Change[]}) {
  return <dl className="managed-values">{items.map(({label,from,to},i)=>
    <div key={i}><dt>{label}</dt><dd>{from} → <strong>{to}</strong></dd></div>)}</dl>;
}

function Evidence({view}:{view:Perspective}) {
  return <div className="managed-evidence">
    <section aria-label="已确认的经过">
      <h3>发生了什么</h3>
      {!view.reasons.length&&<p>尚无可追溯的进展。</p>}
      {view.reasons.map((r,i)=><div key={i}>
        <p>{r.topic} · <strong>{r.result}</strong></p>
        {r.via.map(step=><small key={step.number}>第 {step.number} 项　{step.at}　{step.action}</small>)}
        {r.comparison&&<p className="managed-alternative"><strong>推算</strong>　{r.comparison}</p>}
      </div>)}
    </section>
    <section className="managed-observers" aria-label="在场人物所知">
      <h3>在场人物所知</h3>
      {!view.observers.length&&<p>当前没有已登记的见证人。</p>}
      {view.observers.map((o,i)=><div key={i}>
        <strong>{o.name}</strong>
        {!o.known.length&&<p>还没有可引用的见闻。</p>}
        {o.known.map((fact,j)=><p key={j}>
          <small>{fact.source}{fact.time&&'　'+fact.time}</small>{fact.text}
        </p>)}
      </div>)}
    </section>
  </div>;
}

function SpeechSources({speech}:{speech:Speech}) {
  return <ul className="managed-citations">{speech.cited.map(row=>
    <li key={row.ref}><span>{row.source}{row.time&&' · '+row.time}</span>{row.text}</li>)}</ul>;
}

export function SpokenLine({view,turn}:{view?:ManagedView|null;turn:number}) {
  const speech=view?.active&&view.dialogue?.spoken.find(r=>r.turn===turn);
  if(!speech)return null;
  return <section aria-label={speech.name+'的原话'} className="managed-spoken">
    <strong>{speech.name}</strong>
    <blockquote>“{speech.line}”</blockquote>
    <details><summary>查看发言依据 · {speech.cited.length}</summary>
      <SpeechSources speech={speech}/>
    </details>
  </section>;
}

type Section='status'|'actions'|'records'|'evidence'|'basis'|'delivery';
export function ManagedDesk({view:v,turns,draft,busy,blocked,storyBlocked,pending,run,proceed}:Props) {
  const [open,setOpen]=useState(false);
  const [preset,setPreset]=useState(0);
  const [section,setSection]=useState<Section|null>('status');
  const [message,setMessage]=useState('');
  const top=useRef<HTMLDivElement>(null);
  const review=v.active?v.review:null;
  const continuation=v.active&&v.engine?v.pendingStory:null;
  const [pausedTicket,pause]=useState<string|null>(null);
  const waitForVoice=!!review&&pausedTicket===review.proposalId;
  const deciding=!!review?.plan?.options.length;
  const reviewKey=review?.plan?review.proposalId:null;
  useEffect(()=>{
    if(reviewKey){setMessage('');setSection(null);setOpen(true);}
  },[reviewKey]);
  const participant=v.active?v.participant:null;
  const asked=(participant?.history.at(-1)?.turn??0)>turns;
  const offer=v.active?v.evolution?.opportunity:null;
  const proposed=offer?.phase==='review';
  const dialogue=v.active?v.dialogue:undefined;
  const line=dialogue?.pending;
  const choice=v.active?null:v.options[preset];
  const rows=v.active?v.rows:choice!.rows;
  function show(where:Section) {
    setSection(where);setOpen(true);
    requestAnimationFrame(()=>top.current?.closest('dialog')?.scrollTo({top:0}));
  }
  async function submit(kind:ManagedCommand,data?:object) {
    if(busy||(kind!=='check'&&(blocked||pending)))return;
    setMessage('');
    try {
      const r=await run(kind,data,kind==='confirm'&&waitForVoice);
      if(v.engine&&(r.status==='executed'&&!waitForVoice||r.status==='cancelled')){setOpen(false);return;}
      if(r.status==='enabled') {
        setOpen(false);
        return;
      }
      if(r.status==='speech-ready'||r.status==='speech-adopted'||r.status==='speech-discarded'){
        if(r.status==='speech-discarded')setMessage('发言已撤下。不会写入剧情，行动记录仍保留。');
        show('actions');
      }else if(kind==='ask-participant'){
        setMessage('');show('actions');
      }else if(r.status==='review')show('records');
      else {
        setMessage(r.receipt?'已完成「'+r.receipt.label+'」，尚未续写。':
          r.status==='cancelled'?'已取消，状态未变。':r.reason||'已核对原操作。');
        show(r.status==='executed'||r.status==='cancelled'?'actions':'records');
      }
    }catch(error){setMessage((error as Error).message);show('records');}
  }
  const available=!!turns&&!blocked&&!pending&&!review;
  const actionable=available&&!line;
  const canContinue=available&&(!line||line.accepted)&&!storyBlocked&&(!!continuation||!draft.trim());
  const proceedButton=v.active&&(!!v.unread||asked||!!continuation)&&!review&&<button type="button" className="managed-next"
    disabled={!canContinue} title={continuation?'只完成这次原话，不重复结算':draft.trim()?'保留草稿时，请正常发送来续写':'一次续写全部待叙述行动'}
    onClick={()=>{setOpen(false);proceed();}}>{line?.accepted?'带原话续写':continuation?'完成本轮':'继续剧情'}{v.unread?' · '+v.unread:''}</button>;
  const check=pending&&<button type="button" className="managed-next" disabled={busy} onClick={()=>void submit('check')}>核对本次操作</button>;
  function toggle(where:Section) {
    return (event:React.MouseEvent)=>{event.preventDefault();setSection(section===where?null:where);};
  }
  return <>
    <div className="managed-strip">
      <button type="button" className="managed-entry" aria-haspopup="dialog" onClick={()=>{
        setMessage('');show(review?'records':v.active&&turns?'actions':'status');
      }}>
        {v.active?<><strong>{review?deciding?'请选择安排':'待确认行动':line?(line.accepted?'已采用发言':'核对发言'):participant?.canAsk?'状态与行动 · '+participant.ask:dialogue?.options.length?'状态与行动 · 可听发言':'状态与行动'}</strong><span>{v.agreement?[rows.find(x=>x.key==='stage/session')?.value,participant?.text??rows.find(x=>x.key==='stage/notice')?.value].filter(Boolean).join(' · '):
            [rows.find(row=>row.section==='schedule')?.value,rows.find(row=>row.section==='assets')?.value].filter(Boolean).join(' · ')}</span></>:
          <><strong>托管状态 · {v.channel==='simulation'?'离线模拟':v.channel==='controlled'?'受控调用':'试验版'}</strong><span>{v.name}　查看条件</span></>}
      </button>
      {check||proceedButton}
      {v.active&&turns>0&&!pending&&!review&&!line&&!continuation&&<button className="managed-intent" type="button"
        title={v.engine?'直接解释输入框里的行动，确认前不执行':'用输入框里的原话提议一项行动'} disabled={!actionable||!draft.trim()||draft.length>2000}
        onClick={()=>void submit('propose',{input:draft})}>提议行动</button>}
      {review&&!pending&&<button type="button" className="managed-next" onClick={()=>show('records')}>查看提案</button>}
    </div>
    {open&&<Modal className="chat-dialog managed-dialog" title={v.name} close={()=>{if(!busy)setOpen(false);}}>
      <div ref={top} className="managed-content">
        <p className="managed-lead">{!v.active?v.note:v.channel==='simulation'?'离线模拟 · 仅识别样例表达':v.channel==='controlled'?'受控调用 · 本地结算':'本地结算 · 离线样例'}</p>
        {v.channel==='controlled'&&<p className="managed-help">文字提议最多请求模型两次，发送和续写也可能计费。按钮预览和确认在本地完成。</p>}
        {v.active&&participant?<ParticipantNotice view={v} item={participant} disabled={!actionable||busy}
          ask={()=>void submit('ask-participant')} preview={action=>void submit('propose',{action})}/>:
          v.active&&v.evolution&&<EvolutionNotice view={v} disabled={!actionable} busy={busy} ask={goal=>void submit('explore',{goal})}/>}
        {continuation&&<div className="engine-pending"><p>待续写「{continuation.input}」</p>{proceedButton}</div>}
        {message&&<p role="status" className="managed-status">{message}</p>}
        {pending&&<div className="managed-buttons">{check}<span>仅查询原操作，不会重发。</span></div>}
        {v.active&&!!v.disclosure?.blocked.length&&<p role="status" className="managed-help">
          {v.disclosure.blocked.join('、')}的相关见闻超过本轮发言容量，暂不请其开口。仍可继续剧情。
        </p>}
        {line?<section className="managed-review managed-speaker" aria-label="核对人物发言">
          <h3>{line.name} · {line.accepted?'已采用，等待续写':'待核对'}</h3>
          <blockquote>“{line.line}”</blockquote>
          <SpeechSources speech={line}/>
          <p className="managed-help">{line.accepted?'这句话会单独显示在下一段旁白前。续写前可以撤回。':'请核对说法是否有依据。人物发言不会改变账本。'}</p>
          <div className="managed-buttons">
            {!line.accepted&&<button type="button" className="chat-primary" disabled={!available}
              onClick={()=>void submit('adopt-speech',{key:line.key})}>采用到下轮</button>}
            {line.accepted&&!continuation&&proceedButton}
            <button type="button" className="secondary" disabled={!available}
              onClick={()=>void submit('discard-speech',{key:line.key})}>{line.accepted?'撤回采用':'放弃这句'}</button>
          </div>
          {line.accepted&&!continuation&&draft.trim()&&<p className="managed-help">输入框里有草稿。关闭面板，发送草稿即可带上原话。</p>}
        </section>:(!v.active||!v.evolution||!review)&&!!dialogue?.options.length&&<section className="managed-invite" aria-label="在场人物">
          <h3>听听在场的人怎么说</h3>
          <p className="managed-help">{v.active&&v.disclosure?'人物只按自己已获知的内容发言。':'只交给对方亲见、亲闻的事。'}你可以先核对台词，也可以直接续写。</p>
          <div className="managed-buttons">{dialogue.options.map(o=>
            <button key={o.id} type="button" className="secondary" disabled={!actionable}
              onClick={()=>void submit('speak',{speaker:o.id})}>让{o.name}先开口</button>)}</div>
        </section>}
        {!v.active&&<fieldset disabled={blocked||pending}>
          {choice?.visit?<VisitSetup view={v} index={preset} change={setPreset}/>:<>
          <legend>{v.agreement?'选择实验起点，开局后固定':choice?.description?'选择本局时间规则，开局后固定':'选择本局初值'}</legend>
          {v.options.map((p,i)=><label key={p.id}><input type="radio" name="managed-preset"
            checked={preset===i} onChange={()=>setPreset(i)}/>{p.label}</label>)}
          {choice?.description&&<small>{choice.description}</small>}
          </>}
        </fieldset>}
        {review&&<section className="managed-review" aria-label="待确认提案">
          <h3>{deciding?'约期冲突 · 选择安排':'待确认 · '+review.label}</h3>
          {proposed&&<OpportunityReview item={offer}/>}
          {review.changes.some(c=>c.expiry)&&<p className="evo-deadline">这一步将跨过截止时间，以下变化会一起生效。</p>}
          {review.input&&<blockquote>{review.input}</blockquote>}
          {review.disclosure&&<DisclosurePreview item={review.disclosure}/>}
          {review.plan?<EnginePreview plan={review.plan} changes={review.changes} disabled={busy||blocked||pending}
            choose={choice=>void submit('choose',{choice,proposalHash:review.proposalHash,proposalId:review.proposalId})}/>:
            <Changes items={review.changes}/>}
          {review.plan&&!deciding&&<label className="engine-pause">
            <input type="checkbox" checked={waitForVoice} disabled={busy||blocked||pending}
              onChange={e=>pause(e.target.checked?review.proposalId:null)}/>
            确认后先看回执，稍后续写
          </label>}
          <div className="managed-buttons">
            {!deciding&&<button type="button" className="chat-primary" disabled={busy||blocked||pending}
              onClick={()=>void submit('confirm',{proposalId:review.proposalId,proposalHash:review.proposalHash})}>{proposed?'采纳机会':'确认执行'}</button>}
            <button type="button" className="secondary" disabled={blocked||pending}
              onClick={()=>void submit('cancel',{proposalId:review.proposalId,proposalHash:review.proposalHash})}>{proposed?'婉拒机会':'取消提案'}</button>
          </div>
        </section>}
        <details open={section==='status'||!v.active}>
          <summary onClick={v.active?toggle('status'):e=>e.preventDefault()}>{v.active?'当前状态':'确认以下试验条件'}</summary>
          <dl className="managed-values">{rows.map(({label,value,source},i)=>
            <div key={i}><dt>{label}</dt><dd>{value}{source&&<small>{source}</small>}</dd></div>)}</dl>
        </details>
        {v.active?<>{v.basis&&<details open={section==='basis'}>
          <summary onClick={toggle('basis')}>本轮依据</summary>
          <ReadingBasis basis={v.basis}/>
        </details>}
        {v.disclosure&&<details open={section==='delivery'}>
          <summary onClick={toggle('delivery')}>交接与来源 · {v.disclosure.history.length}</summary>
          <DeliveryHistory log={v.disclosure} turns={turns}/>
        </details>}
        {v.perspective&&<details open={section==='evidence'}>
          <summary onClick={toggle('evidence')}>事件依据与人物所知</summary>
          <Evidence view={v.perspective}/>
        </details>}
        <details open={section==='actions'}>
          <summary onClick={toggle('actions')}>可用行动</summary>
          {!turns?<p>先发送开局，之后就可以提议行动。</p>:<>
          <p className="managed-help">{v.engine?'在聊天中描述行动，或选择一项预览。最多四步，整组确认后生效。':'选择一项预览，确认后才生效。也可在输入框写下行动，点击「提议行动」。'}</p>
          {v.simulationHint&&<p className="managed-help">{v.simulationHint}</p>}
          <ul className="managed-list">{v.actions.map(a=><li key={a.actionId+'/'+a.targetId}>
            <div><strong>{a.label}</strong><small>{a.reason||a.changes?.map(c=>c.label+' '+c.from+' → '+c.to).join('，')}</small></div>
            <button type="button" className="secondary" aria-label={'预览'+a.label} disabled={!!a.reason||!actionable||!!continuation}
              onClick={()=>void submit('propose',{action:{actionId:a.actionId,targetId:a.targetId}})}>预览</button>
          </li>)}</ul></>}
        </details>
        <details open={section==='records'}>
          <summary onClick={toggle('records')}>行动记录 · {v.events.length}</summary>
          {!v.events.length&&<p>暂无结算记录。</p>}
          {[...v.events].reverse().map(e=><section key={e.number} className="managed-log">
            <h3>{e.at}　{e.action}<small>{e.forTurn>turns?'待续写':'第 '+e.forTurn+' 回合'}</small></h3>
            {e.decision&&participant&&<small>第 {e.decision} 次询问 · {participant.history[e.decision-1].text} · 你已确认本次行动</small>}
            <Changes items={e.changes.map(([label,from,to])=>({label,from,to}))}/>
          </section>)}
        </details>
        {!v.engine&&!review&&!line&&turns>0&&<div className="managed-buttons">{proceedButton}
          <span>{draft.trim()&&(v.unread||asked)?'草稿已保留，正常发送可带上本轮回执。':'可连续操作，再一次续写。'}</span>
        </div>}
        <p className="managed-help">本局保留回合顺序，可从已完成回合创建分支。暂不支持重新生成、改删回合、恢复旧版本和转录。</p>
        </>:<>
          <p className="managed-help">只对本次新会话生效。{v.channel!=='controlled'&&'离线预览不会调用真实模型。'}未设定的数值不能用于结算。</p>
          <div className="managed-buttons"><button type="button" className="chat-primary" disabled={blocked||pending}
            onClick={()=>void submit('enable',{preset:choice!.id,bindingHash:choice!.hash})}>确认启用托管</button>
            <span>{draft.trim()?'将保留当前建档草稿。':'将填入示例开局，由你发送。'}</span></div>
        </>}
      </div>
    </Modal>}
  </>;
}
