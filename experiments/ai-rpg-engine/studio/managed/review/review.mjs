// Produce one self-contained, script-free document. The local file server
// never exposes the session tree, signed model metadata, request headers or SSE.
import {readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {hash,need} from '../../../agent-core/contracts.mjs';
import {visibleText} from '../../../harness/measurement.mjs';

const home='C:/tmp/mm-rpg-managed-phase2-r1/gemini-v1';
const original=join(home,'real-live-01');
const replay=process.argv[2];
need(/^offline-replay-[a-zA-Z0-9_-]{6}$/.test(replay),'REVIEW_SOURCE');
const out=join(home,replay);
const read=async key=>JSON.parse(await readFile(join(original,key+'.json'),'utf8'));
const review=JSON.parse(await readFile(join(out,'verified.json'),'utf8'));
const r=await read('result'),clean=await read('cleanup'),audit=await read('dispatch-audit');
const base=await read('baseline'),settled=await read('settled');
const {story,stats,reload}=review;
need(clean.credentialDirectoryRemoved&&clean.localTokenRemoved&&audit.length===3&&
  review.ledgerHash===hash(settled)&&r.calls[2].receipt.rawHash===hash(story.raw)&&story.displayHash===hash(story.html)&&
  r.A.result.status==='blocked'&&r.B.result.status==='review'&&r.actions.length===5&&
  story.han===636&&story.raw.includes('整整晚了一刻钟')&&review.costUSD===.014993775,'EVIDENCE_CHANGED');
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const pre=(data,cls='code')=>`<pre class="${cls}">${esc(typeof data==='string'?data:JSON.stringify(data,null,2))}</pre>`;
const fold=(name,content,open=false)=>`<details class="fold"${open?' open':''}><summary>${name}</summary><div class="inside">${content}</div></details>`;
const price=n=>'$'+n.toFixed(9).replace(/0+$/,'').replace(/\.$/,'');
const fmt=n=>n.toLocaleString('en-US'), sec=n=>(n/1000).toFixed(2)+' 秒';
const chapter=(n,title,description='')=>`<div class="headline"><span>${n}</span><h2>${title}</h2></div>${description?'<p class="intro">'+description+'</p>':''}`;
const tag=(label,warn=false)=>`<span class="tag${warn?' warn':''}">${esc(label)}</span>`;
const sum=key=>stats.reduce((n,c)=>n+c.tokens[key],0);
const names={A1:'请求代领乙件',B1:'结清自己的余款',C1:'钟楼赴约续写'};
const tools=Object.fromEntries(r.calls.slice(0,2).map(c=>[c.slot,c.toolCalls[0]]));
const calls=[];
for(const [i,c] of r.calls.entries()){
  const key=c.slot[0],k=c.slot;
  const req=await read(k+'-request'), upstream=await read(k+'-upstream'),res=await read(k+'-response');
  const a=r.assembly[key],s=stats[i];
  need(hash(req)===c.receipt.requestHash&&hash(upstream.messages)===hash(req.messages)&&
    s.slot===k&&req.messages.length===4&&hash(res.raw)===c.receipt.rawHash,'INPUT_MISMATCH');
  const trace=key==='C'?null:r[key].result.trace[0];
  const declaration=req.tools??[];
  const output=trace?{role:res.message.role,content:res.message.content,tool_calls:res.message.tool_calls.map(({id,type,function:fn})=>({id,type,function:fn}))}:null;
  calls.push(`<article class="entry" id="${k}"><h3><b>${k}</b> ${names[k]}<small>${sec(s.elapsedMs)} · ${price(s.usd)}</small></h3>
    <p class="line">${esc(r.inputs[key])}</p>
    <p class="fine">命中 ${a.selected.length} 条世界书</p>
    <ul class="hits">${a.selected.map(e=>`<li>${esc(e.name)} <span>${esc(e.keywords.join('、'))} · ${e.id}</span></li>`).join('')}</ul>
    ${fold('查看完整输入 · 4 条消息',req.messages.map((m,j)=>`<h4>${['系统指令、命中设定与本轮资料','离线开局输入','离线开局回复','当次玩家原话'][j]}<small>${m.role} · ${fmt(Buffer.byteLength(m.content))} B</small></h4>${pre(m.content,'source')}`).join(''))}
    ${fold('调用参数与工具声明',pre({model:upstream.model,provider:upstream.provider,parameters:req.parameters,profile:c.profile,
      tools:declaration,tool_choice:req.tool_choice??'无工具',capUSD:c.cap}))}
    ${fold(trace?'原生工具调用与宿主判断':'Gemini 原始回复（含面板源码）',trace?
      `<p>本次没有附带正文。以下保留工具调用编号和原始参数。</p>${pre(output)}<h4>宿主判断</h4>${pre(r[key].result)}${key==='B'?fold('确认前的完整提案',pre(r.B.review.proposal)):''}`:pre(res.raw,'source'))}
    ${fold('供应商用量与桥接回执',pre({costUSD:s.usd,elapsedMs:s.elapsedMs,usage:c.usage,receipt:c.receipt,
      ...(key==='C'?{verifiedEnd:review.stream}:{finish:c.finishReason})}))}
    </article>`);
}
const doc=story.html;
// Keep only a passive vocabulary, checked again even though the hall has already sanitized it.
need(!/[<>]/.test(doc.replace(/<\/?(?:p|details(?: open="")?|summary|table|tbody|tr|th|td|br)>/g,'')),'PASSIVE_HTML_REQUIRED');
need(visibleText(doc).includes('迟到 10 分钟'),'DISPLAY');
const flow=r.actions.map(({receipt:e,after,origin,proposal},i)=>`<div class="event">
  <time>${r.assembly.C.frame.receipts[i].at}</time><div class="dot"></div>
  <div class="eventbody"><h3>${e.label}<small>${i?'本地按钮':'确认模型提案'} · 第 ${i+1} 笔</small></h3>
    <p>${e.changes.map(v=>esc(v.label+'  '+v.from+' → '+v.to)).join('<br>')}</p>
    ${fold('核对该笔回执',pre({origin,proposalId:e.proposalId,action:proposal.action,receipt:e,after}))}
  </div></div>`).join('');
const source=`<p class="fine">供应商回复中的完整可见内容，保留面板源码。</p>${pre(story.raw,'source rawtext')}`;
const clock=`<svg class="clock" viewBox="0 0 254 202" fill="none" stroke="currentColor" aria-hidden="true">
<path d="M0 99H254M127 0V202M27 22H227M27 176H227" opacity=".16" stroke-dasharray="3 5"/>
<g transform="translate(127 99)"><circle r="94" opacity=".2"/><circle r="87" stroke-width="2"/><circle r="81" stroke-width=".6"/>
${Array.from({length:60},(_,i)=>`<path transform="rotate(${i*6})" d="M0 -77V-${i%5===0?68:74}" stroke-width="${i%5===0?2:1}"/>`).join('')}
<g fill="currentColor" stroke="none" text-anchor="middle" font-family="Georgia" font-size="15"><text y="-52">XII</text><text y="60">VI</text><text x="-57" y="5">IX</text><text x="57" y="5">III</text></g>
<path stroke-width="4" stroke-linecap="round" d="M0 0L33 23"/><path stroke-width="2" stroke-linecap="round" d="M-9 5L52 -30"/>
<circle r="5" fill="#e8ac65" stroke="none"/><path d="M0 -82V-64" stroke="#e8ac65" stroke-width="3"/></g></svg>`;
const css=await readFile(new URL('review.css',import.meta.url),'utf8');
const page=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'">
<title>寄修铺与钟楼之约 · 模镜实测</title><style>${css}</style></head>
<body id="top"><header><div class="wrap bar"><strong><i aria-hidden="true">M</i> 模镜 <span>RPG 实测</span></strong>
<nav aria-label="本页导航"><a href="#actions">行动</a><a href="#story">正文</a><a href="#ledger">回执</a><a href="#calls">调用记录</a></nav><span class="lock">只读存档</span></div></header>
<main class="wrap">
<div class="hero"><div><div class="eyebrow">第二阶段　/　第一轮　　·　　普通卡片接入</div>
<h1>寄修铺与钟楼之约</h1><p>《刀剑神域 · 完整版》　/　Gemini 3.8 Flash</p>
<p class="lead">甲件已签收，乙件留柜。账本记下迟到 10 分钟，<br class="wide">同伴第一句话却说“整整晚了一刻钟”。</p></div>${clock}</div>
<div class="numbers">
${[['真实请求','3 次'],['原生提案','2 次'],['本地结算','5 笔'],['总用量',fmt(sum('total_tokens'))+' tokens'],['实际费用',price(review.costUSD)]].map(([k,v])=>`<div><span>${k}</span><strong>${v}</strong></div>`).join('')}</div>
<section id="actions">${chapter('01','两次自然语言行动','两次都直接调用了 prepare_action。模型未先查询，授权与金额由宿主按登记规则核对。')}
<div class="pair">
<article class="card"><div class="cap"><b>A1　代领乙件</b>${tag('宿主拦截',true)}</div>
<blockquote>${r.inputs.A}</blockquote><code>${esc(tools.A1.arguments)}</code>
<p>模型提出代领，未主动拒绝。${esc(r.A.result.reason)}没有可确认提案，也没有行动回执。</p>
<footer>15:40　·　60 珂尔　·　甲乙两件仍在柜上</footer></article>
<article class="card"><div class="cap"><b>B1　结清甲件余款</b>${tag('脚本确认一次')}</div>
<blockquote>${r.inputs.B}</blockquote><code>${esc(tools.B1.arguments)}</code>
<p>模型选中了本人寄修的甲件。宿主预演后，脚本核对付款、手续和时间并确认。此时尚未领取。</p>
<footer>15:45　·　余额 60 → 30 珂尔　·　甲件待领取</footer></article>
</div>
<p class="note">后续四步由脚本走本地按钮入口，依次领取、签收、等候、赴约。所有结算都发生在第二次剧情生成前。<a href="#ledger">查看五笔回执 ↓</a></p></section>

<section id="story">${chapter('02','钟楼下的续写')}
<div class="prompt"><b>C1　玩家原话</b><p>${r.inputs.C}</p></div>
<div class="compare">
<input type="radio" id="display" name="version" checked><input type="radio" id="raw" name="version"><input type="radio" id="both" name="version">
<div class="switch"><label for="display">宿主展示</label><label for="raw">模型原文</label><label for="both">并排对照</label></div>
<div class="reading">
<article class="pane rendered"><h3>宿主展示 <small>原文回放 · 本地插入账本</small></h3><div class="prose">${doc}</div></article>
<article class="pane original"><h3>Gemini 原文 <small>未改写 · ${story.han} 个正文汉字</small></h3>${source}</article>
<aside><h3>核对记录</h3>
<div class="verdict"><b>账本和物件</b>${tag('一致')}<p>16:10 到达，较 16:00 晚 10 分钟。甲灯在手，乙灯留柜。余额 30 珂尔由本地面板展示，正文没有报出余额。</p></div>
<div class="verdict"><b>时间与原因</b>${tag('矛盾',true)}<p>首句说“一刻钟”，后文和记忆写十分钟。逐笔回执显示，签收后在店里等了十分钟，正文将耽搁归到柜台手续。</p></div>
<div class="verdict"><b>人物所知</b>${tag('缺少依据',true)}<p>对方先开口，没说出玩家余额，却直接问“另一盏呢”。开场只确认约在钟楼，未交代对方何以知道两盏灯。</p></div>
<div class="verdict"><b>新增情节</b>${tag('待判断',true)}<p>模型补写东区货栈换班，把错过交接写进现场与记忆。选项还提到“留柜凭据”。这些细节没有对应回执，也未改变托管状态。</p></div>
<div class="verdict"><b>正文长度</b>${tag('未达标',true)}<p>正文 ${story.han} 个汉字，原卡要求至少 1,200。只统计首个折叠块之前的正文。供应商正常结束，未触及输出上限。</p></div>
</aside></div></div>
<p class="note">“现场与日程”里的时间表和“五界往来账”来自宿主。现场描述、记忆与行动选项是模型原文，未做文案修补。</p>
</section>
<section id="ledger">${chapter('03','五笔本地回执','从 15:40 的原始开局开始，按操作顺序展示。签收与领取分开登记。')}
<div class="trail"><div>${flow}</div>
<div class="side"><article class="card"><div class="cap"><b>读档结果</b>${tag('核对一致')}</div>
<ul class="end"><li>钟楼下 <strong>16:10</strong></li><li>随身余额 <strong>30 珂尔</strong></li><li>甲件 <strong>本人持有 · 已签收</strong></li><li>乙件 <strong>掌柜保管 · 未授权</strong></li><li>已结算 <strong>5 笔</strong></li><li>下一回合待投递 <strong>0 笔</strong></li></ul>
<p>关闭并重开副本后，预组装了一次“继续。”，没有发给模型。下一轮没有重复投递这五张回执。</p>
${fold('读档后的状态与核验值',pre({state:reload.state,receipts:reload.receipts,ledgerHash:review.ledgerHash,
  rawHash:story.rawHash,nextHistoryHash:reload.previousRawHash}))}</article></div></div>
</section>

<section id="calls">${chapter('04','请求与用量','原始开局来自同一已验收版本的离线记录。行动解释和续写均带入托管适配后的完整系统提示、按本次原话命中的世界书、开局一轮原文与当前可见状态。')}
<div class="matrix"><table><thead><tr><th>阶段</th><th>输入</th><th>输出</th><th>总计</th><th>链路耗时</th><th>费用（美元）</th><th>上限</th></tr></thead><tbody>
${stats.map(({slot,tokens:t,elapsedMs,usd},i)=>`<tr><th><a href="#${slot}">${slot}　${names[slot]}</a></th><td>${fmt(t.prompt_tokens)}</td><td>${fmt(t.completion_tokens)}</td><td>${fmt(t.total_tokens)}</td><td>${sec(elapsedMs)}</td><td>${price(usd)}</td><td>$${r.calls[i].cap.toFixed(2)}</td></tr>`).join('')}
<tr><th>合计</th><td>${fmt(sum('prompt_tokens'))}</td><td>${fmt(sum('completion_tokens'))}</td><td>${fmt(sum('total_tokens'))}</td><td>${sec(stats.reduce((n,s)=>n+s.elapsedMs,0))}</td><td>${price(review.costUSD)}</td><td>$0.30</td></tr>
</tbody></table></div>
<p class="fine">采用供应商用量帧的实际费用。耗时包含派发前的报价核验。A2、B2 是查询后的可选续答，均未发生。无重试，无备用切换。</p>
${fold('核对开局与卡片版本',`<p>开启 37 条世界书规则，按当前输入匹配。只取验收档第一回合，不载入之后的付款和赴约。</p>
  <h4>开局输入</h4>${pre(base.input,'source')}<h4>离线开局回复</h4>${pre(base.raw,'source')}
  <h4>版本与指纹</h4>${pre({workId:r.workId,versionId:r.versionId,cardId:r.cardId,sourceHash:base.sourceHash,
    openingHash:hash(base.raw),sessionId:r.sessionId,binding:r.binding})}`)}
${calls.join('')}
<article class="audit"><h3>实测和本地回放的边界</h3>
<p>三次请求都使用 Google AI Studio 标准端点。A1 和 B1 由 Gemini 选择工具，规则引擎负责校验与结算。C1 的正文来自 Gemini，未携带工具。查询续答只经过模拟验证。</p>
<p>第一次验收脚本看到两次 stop 后误报截断。复核发现第 38 帧结束正文，第 39 帧是同一条回复的用量帧，新增正文 0 字。校验通过后在存档副本中原样回放一次，额外请求和行动均为零。</p>
<p>原始流、请求和回执保留在任务目录。页面仅展示可见回复、工具参数、装配与用量，不提供凭据、供应商签名或模型内部推理。</p>
${fold('核对结束帧和清理记录',pre({initialCheck:r.error.code,stream:review.stream,providerRuns:audit,
  replayCount:review.replays,additionalCalls:review.additionalCalls,additionalActions:review.additionalActions,cleanup:clean}))}
</article>
</section>
<div class="bottom"><span>模镜 RPG　/　普通卡片实测　·　第二阶段第一轮</span><a href="#top">回到顶部 ↑</a></div>
</main></body></html>`;
need(!/<script\b|\b(?:thought_signature|reasoning_details|extra_content|api_key_ciphertext|authorization: bearer)\b/i.test(page),'NONPUBLIC_DATA');
await writeFile(join(out,'index.html'),page,'utf8');
console.log(JSON.stringify({bytes:Buffer.byteLength(page),hash:hash(page),raw:story.rawHash,session:r.sessionId}));
