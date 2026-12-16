import type {ManagedView,Participant} from './types';
import './participant.css';

type Start=Extract<ManagedView,{active:false}>;
type Current=Extract<ManagedView,{active:true}>;
const modes={fixed:'固定回应',task:'独立人物（模拟）'};

export function VisitSetup({view,index,change}:{view:Start;index:number;change:(next:number)=>void}){
  const choices=view.options,active=choices[index];
  const visits=Array.from(new Set(choices.map(c=>c.visit)));
  return <>
    <legend>选择本局来访</legend>
    <label className="visit-field">来访场次
      <select value={active.visit} onChange={e=>change(choices.findIndex(c=>c.visit===e.target.value&&c.strategy===active.strategy))}>
        {visits.map(v=><option key={v}>{v}</option>)}
      </select>
    </label>
    <div className="visit-strategies">
      {choices.map((c,i)=>c.visit===active.visit&&c.strategy&&<label key={c.id}>
        <input type="radio" name="managed-preset" checked={i===index} onChange={()=>change(i)}/>{modes[c.strategy]}
      </label>)}
    </div>
    <small>{active.description}</small>
  </>;
}

function hint(p:Participant){
  if(p.kind==='direct'){
    if(p.state==='ended')return '本场的答复不能在下一场使用。';
    if(p.state==='completed')return '已执行一次。可以继续聊天，不能再次使用本次许可。';
    if(p.reason)return p.reason;
    if(p.phase==='unasked')return '对方已收到说明。聊天和发言都不能代替本人答复。';
    if(p.phase==='accept')return '只对本场这一次有效。预览后由你确认，取消不会改变答复。';
    if(p.phase==='decline')return p.alternative?'本场不再询问。你可以换个做法，或继续聊天。':'本场不再询问。可以继续聊天，或结束本场。';
    return '暂时无法核实。没有获得许可，仍能继续聊天。';
  }
  if(p.state==='expired')return '原决定只保留在记录里。你可以继续交谈。';
  if(p.state==='completed')return '已记入行动记录，不会重复办理。';
  if(p.reason)return p.reason;
  switch(p.phase){
    case 'unasked':return '询问不耗时。听取发言和普通聊天都不会替对方作决定。';
    case 'inspect':return '需要 '+p.minutes+' 分钟。完成时仍在期限内，才能再问一次。';
    case 'ready':return '这是对方最后一次表态，仍可以拒绝。';
    case 'accept':return '你可以预览后确认，也可以先不办。取消提案不会改变对方的决定。';
    case 'decline':return '本次到此为止，仍可以继续聊天。';
    default:return '请查看原询问记录。仍可继续聊天。';
  }
}

export function ParticipantNotice({view,item:p,ask,preview,disabled}:{
  view:Current;item:Participant;ask:()=>void;preview:(a:NonNullable<Participant['next']>)=>void;disabled:boolean;
}){
  const now=view.rows.find(x=>x.key==='clock')?.value;
  const next=p.next??p.alternative,action=next&&view.actions.find(a=>a.actionId===next.actionId&&a.targetId===next.targetId);
  const badge=p.kind==='direct'
    ?p.state==='completed'?'已执行一次':p.state==='ended'?'本场已结束':p.phase==='accept'?'同意 · 未执行':
      p.phase==='decline'?'已拒绝':p.canAsk?'待询问':'未核实'
    :p.state==='completed'?'已办理':p.state==='expired'?'已过期':'至 '+p.until+' 有效';
  return <section className="visit-panel" aria-label={p.name+'的决定'}>
    <div className="visit-time"><strong>{now}</strong><span>{p.subject}</span>
      <span>{badge}</span></div>
    <small>{p.name} · {modes[p.mode]}</small>
    <h3 aria-live="polite">{p.text}</h3>
    {!view.review&&<>
      <small>{hint(p)}</small>
      {p.canAsk&&<button type="button" className="chat-primary" disabled={disabled} onClick={ask}>
        {p.history.length?'再'+p.ask:p.ask}
      </button>}
      {next&&action&&!action.reason&&<button type="button" className="secondary" disabled={disabled}
        onClick={()=>preview(next)}>预览 · {action.label}</button>}
    </>}
    {!!p.history.length&&<details className="visit-history">
      <summary>询问记录 · {p.history.length}</summary>
      {p.history.map((h,i)=><div key={i}>
        <strong>{h.at}　{h.text}</strong>
        <small>第 {i+1} 次询问 · 见闻来自行动 {h.source.map(n=>'#'+n).join('、')}</small>
      </div>)}
      <small>这里记录公开态度，不作为人物原话。</small>
    </details>}
  </section>;
}
