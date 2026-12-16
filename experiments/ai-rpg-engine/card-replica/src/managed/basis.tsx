import type {Basis} from './types';
import './basis.css';

const turns=(ids:number[])=>ids.length?'第 '+ids.join('、')+' 轮':'无';
const numbers=(ids:number[])=>ids.length?ids.map(id=>'#'+id).join('、'):'无';

export function ReadingBasis({basis:{used:u,next,version}}:{basis:Basis}) {
  if(!u)return <p className="managed-help">发送开局后，可在这里查看旁白实际使用的资料。</p>;
  return <div className="managed-basis">
    <div className="basis-title">
      <strong>第 {u.turn} 轮旁白</strong><span>登记版本 {u.revision}</span>
    </div>
    {u.prior?.length?<p>本轮回查　{numbers(u.prior.map(e=>e.number))}</p>:null}
    {next.revision!==u.revision&&<p className="managed-help">之后的行动已另行登记，下一次续写才会带上。</p>}
    <section>
      <h3>本轮新增回执</h3>
      {u.events.length?<ol>{u.events.map(e=><li key={e.number}>
        <span>#{e.number}　{e.at}</span><strong>{e.action}</strong>
      </li>)}</ol>:<p>本轮没有新结算。</p>}
      <details>
        <summary>{version==='managed-context/2'?'查看本轮送入的登记资料':'查看当时的登记状态'}</summary>
        <dl className="basis-table">{u.rows.map((r,i)=><div key={i}><dt>{r.label}</dt><dd>{r.value}</dd></div>)}</dl>
      </details>
    </section>
    <section>
      <h3>原话和旁白</h3>
      {u.opening&&<blockquote>本轮 · {u.opening.name}「{u.opening.line}」</blockquote>}
      <p>{u.history.length?turns(u.history.map(t=>t.turn))+'的原文随本次请求送出。':'本轮没有带入历史原文。'}</p>
      {u.history.map(({turn,speech})=>speech&&<blockquote key={turn}>第 {turn} 轮 · {speech.name}「{speech.line}」</blockquote>)}
      <small>发言只证明谁说过这句话。旁白和发言都不能改账或授权。</small>
    </section>
    <section>
      <h3>摘要与记忆</h3>
      {!u.summary?.length?<p>{u.summary?'未使用摘要。':'自动总结已关闭。'}</p>:<details>
        <summary>已使用 {u.summary.length} 条摘要</summary>
        {u.summary.map(r=><div key={r.to}><small>{r.manual?'人工编辑':r.from===r.to?'小总结':'大总结'} · 第 {r.from===r.to?r.to:r.from+' 至 '+r.to} 轮</small><p>{r.text}</p></div>)}
      </details>}
      {!!u.gaps.length&&<small>{turns(u.gaps)}缺少摘要。</small>}
      {!u.memory?.length?<p>{u.memory?'没有命中记忆。':'记忆宫殿已关闭。'}</p>:<details>
        <summary>已召回 {u.memory.length} 条记忆</summary>
        {u.memory.map(r=><div key={r.id}><small>{r.name} · 版本 {r.version} · {r.sourceTurns?turns(r.sourceTurns):'人工资料'}</small><p>{r.text}</p></div>)}
      </details>}
    </section>
    <section>
      <h3>单独发言时，人物能看到什么</h3>
      {u.opening?<>{u.known.map(k=><p key={k.ref}><small>{u.opening!.name} · {k.source} {k.time} {u.opening!.sources.includes(k.ref)?' · 已引用':''}</small>{k.text}</p>)}</>:<p>本轮没有采用独立发言。</p>}
      <small>人物只接收自己的身份、说话风格和见闻。私人账本、其他人物的见闻、旁白和世界书都不发送。</small>
    </section>
    <section>
      <h3>现在提议行动时</h3>
      <p>按原卡规则、当前输入及匹配的世界书，在登记版本 {next.revision} 中核对可用行动。</p>
      <p>新回执　{numbers(next.unread)}<br/>关联旧记录　{numbers(next.prior)}</p>
      <small>排除历史原文、台词、摘要、记忆和假设推演。提案须由你确认后才执行。</small>
    </section>
  </div>;
}
