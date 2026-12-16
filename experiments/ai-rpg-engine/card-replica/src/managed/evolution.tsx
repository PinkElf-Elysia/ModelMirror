import {useState} from 'react';
import type {Evolution,ManagedView} from './types';
import './evolution.css';

type Active=Extract<ManagedView,{active:true}>;
type Option=NonNullable<Evolution['opportunity']>;
type Props={view:Active;disabled:boolean;busy:boolean;ask:(goal:string)=>void};
const titles={a:'A · 不设截止',b:'B · 规则时钟',c:'C · 受限导演模拟'};
const outcomes={
  cancelled:'已婉拒这次机会。原有安排不变。',
  none:'本次没有新增安排，可以照常交谈。',
  invalid:'提案未通过核对，未新增行动。',
  unknown:'这次选择没有取得可核实的回复。未生成提案，不会重新请求。可以继续聊天。'
};
function Offer({item,disabled,busy,ask}:Pick<Props,'disabled'|'busy'|'ask'>&{item:Option}){
  const [goal,setGoal]=useState('');
  if(item.phase==='available'){
    return <div className="evo-question">
      <h3>{item.scene}</h3>
      <label>此刻的打算
        <select value={goal||item.goals[0].id} disabled={disabled||busy} onChange={event=>setGoal(event.target.value)}>
          {item.goals.map(x=><option key={x.id} value={x.id}>{x.label}</option>)}
        </select>
      </label>
      <small>只能查看一次。可以婉拒，也可以跳过，直接续写。</small>
      <button type="button" className="secondary" disabled={disabled||busy}
        onClick={()=>ask(goal||item.goals[0].id)}>看看还有什么机会</button>
    </div>;
  }
  if(item.phase==='review')return null;
  if(item.phase==='accepted')return <p>{item.used?'后续行动已完成 · '+item.follow:
    '已采纳「'+item.title+'」。可在行动中选择「'+item.follow+'」，需 '+item.minutes+' 分钟。'}</p>;
  return <p>{outcomes[item.phase]}</p>;
}

export function EvolutionNotice({view,disabled,busy,ask}:Props){
  const e=view.evolution;
  if(!e)return null;
  const cutoff=view.rows.find(x=>x.key?.startsWith('cutoff/'));
  const now=view.rows.find(x=>x.key==='clock')?.value;
  return <section className="evo-notice" aria-label="时间与机会">
    <div className="evo-time"><strong>{now}</strong><span>{titles[e.mode]}</span></div>
    <p>{cutoff?cutoff.label+' '+cutoff.value:e.description}</p>
    {e.opportunity&&!view.review&&<Offer item={e.opportunity} ask={ask} disabled={disabled} busy={busy}/>}
  </section>;
}

export function OpportunityReview({item}:{item:Option}){
  if(item.phase!=='review')return null;
  return <div className="evo-summary">
    <p>{item.scene}。{item.closure===item.trigger?
      '到场时登记已关闭，见第 '+item.trigger+' 项回执。':
      '登记截止见第 '+item.closure+' 项回执，到场见第 '+item.trigger+' 项回执。'}</p>
    <p>采纳后仅开放「{item.follow}」。此时不耗时，另行确认办理才用 <strong>{item.minutes} 分钟</strong>。</p>
  </div>;
}
