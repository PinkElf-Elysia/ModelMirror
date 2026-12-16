import type {Change,Plan} from './types';
import './engine.css';

function at(n:number){
  const day=Math.floor(n/1440);
  const time=[Math.floor(n%1440/60),n%60].map(x=>String(x).padStart(2,'0')).join(':');
  return (day?'第 '+(day+1)+' 天 ':'')+time;
}

function Summary({values}:{values:Change[]}){
  return <dl className="managed-values">
    {values.map(({label,from,to},i)=><div key={i}><dt>{label}</dt><dd>{from} → <strong>{to}</strong></dd></div>)}
  </dl>;
}

type Props={plan:Plan;changes:Change[];disabled:boolean;choose:(key:string)=>void};
export function EnginePreview({plan:{preview:p,options,choice},changes,disabled,choose}:Props){
  const risk=p.risks[0];
  if(options.length)return <div className="engine-choice">
    <p>第 {risk.step} 步会越过{risk.label}的归还期限 <strong>{at(risk.due)}</strong>。{risk.effect}。先选安排，下一步再确认。</p>
    {options.map(o=><button type="button" className="engine-option" key={o.key} disabled={disabled}
      onClick={()=>choose(o.key)} aria-label={o.name}>
      <span><strong>{o.name}</strong><b>{at(o.preview.steps.at(-1)!.end)}</b></span>
      <small>{o.preview.steps.map(s=>s.label).join(' → ')}</small>
      <small>{o.preview.total.filter(t=>t.from!==t.to&&t.label!=='时间').map(t=>t.label+' '+t.to).join(' · ')}</small>
      {o.preview.terms.map(x=><small key={x}><strong>{x}</strong></small>)}
    </button>)}
  </div>;
  return <div className="engine-review">
    <p><strong>{at(p.steps[0].start)} → {at(p.steps.at(-1)!.end)}</strong>　{p.minutes} 分钟</p>
    {choice&&<p>{risk?'已选择按原计划逾期，确认后生效。':'已选择优先归还，原计划的其余步骤已移除。'}</p>}
    {p.steps.length>1&&<ol>{p.steps.map((s,i)=><li key={i}>
      <span>{s.label}</span><small>{at(s.end)} 完成</small>
      <small>{changes.filter(c=>c.step===i+1&&c.label!=='时间').map(c=>c.label+' '+c.from+' → '+c.to).join('，')}</small>
    </li>)}</ol>}
    <h4>{p.steps.length>1?'整组变化':'确认后的变化'}</h4>
    {p.terms.map(x=><p key={x}>{x}</p>)}
    <Summary values={p.total.filter(t=>t.label!=='时间')}/>
  </div>;
}
