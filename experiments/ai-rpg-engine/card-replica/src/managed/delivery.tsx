import type {Disclosure,DisclosureLog} from './types';
import './delivery.css';

const stages={
  tell:['口述','对方听到的是你的说法，原登记保持不变。'],
  show:['出示凭据','对方只看到这份摘录，未在事件发生时亲眼见证。'],
  seal:['封存','留存这份内容，接收者暂时看不到。'],
  deliver:['交接封套','仅交出封套。展开之前，对方看不到里面的内容。'],
  open:['当面展开','对方会看到封存当时的内容，不含之后的变化。']
} as const;

function Excerpts({item}:{item:Disclosure}){
  return <ul className="managed-excerpts">{item.parts.map((p,i)=><li key={i}>
    <small>{p.type==='document'?'凭据摘录':p.source}
      {p.number!==undefined&&' · 第 '+p.number+' 项 · '+p.at}
      {p.turn!==undefined&&' · 第 '+p.turn+' 回合'}
    </small>
    <span>{p.type==='document'?p.text:'“'+p.text+'”'}</span>
  </li>)}</ul>;
}

export function DisclosurePreview({item}:{item:Disclosure}){
  return <div className="managed-preview" role="group" aria-label="确认传达范围">
    <strong>{stages[item.kind][0]} · 接收者　{item.recipient}</strong>
    <p>{stages[item.kind][1]}</p>
    <Excerpts item={item}/>
    <small>只记录这次交流。不会改变资产、权限、关系或时间。</small>
  </div>;
}

export function DeliveryHistory({log,turns}:{log:DisclosureLog;turns:number}){
  if(!log.history.length)return <p className="managed-help">还没有确认过的交流。只有明确确认的口述或出示才会传达。</p>;
  const people=[...new Set(log.history.map(r=>r.recipient))];
  return <>{people.map(name=><section key={name} className="managed-route" aria-label={name+'的交接经过'}>
    <h3>{name}</h3>
    <ol>{log.history.filter(row=>row.recipient===name).map(row=><li key={row.number}>
      <small>{row.at} · 第 {row.number} 项 · {row.turn>turns?'待续写':'第 '+row.turn+' 回合'}</small>
      <strong>{{tell:'听到玩家的说法',show:'看到凭据摘录',seal:'便笺封存，尚未交出',deliver:'收到封套，未看内容',open:'已看到便笺中的内容'}[row.kind]}</strong>
      {row.kind!=='deliver'&&<Excerpts item={row}/>}
    </li>)}</ol>
  </section>)}</>;
}
