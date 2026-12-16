// Generate a self-contained read-only guide. The proof directory is never
// served. Only fixture labels, visible excerpts and aggregate checks leave it.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {source} from './transfer-trial.mjs';
import {oldCard,nextCard} from './transfer-cases.mjs';

const [dir,manifest,hall='19501',site='19502']=process.argv.slice(2);
assert.ok(isAbsolute(dir)&&isAbsolute(manifest)&&hall!==site);
for(const port of [hall,site])assert.ok(/^[1-9]\d{3,4}$/.test(port)&&Number(port)<=65535);
const css=await readFile(new URL('./transfer-report.css',import.meta.url),'utf8');
const data=JSON.parse(await readFile(join(dir,'review.json'),'utf8'));
const catalog=JSON.parse(await readFile(manifest,'utf8')).entries;
assert.equal(data.format,'consent-transfer/1');
assert.equal(data.external,0);
assert.equal(data.reopened.length,4);
assert.equal(data.same.matched,3);
assert.equal(data.equivalent.length,3);
const hallUrl='http://127.0.0.1:'+hall+'/rpg';
function startup(card){
  const record=catalog.find(x=>x.name===source(card).entry.name);
  assert.match(record.id,/^work-[a-f0-9]{64}$/);
  assert.match(record.versionId,/^version-[a-f0-9]{64}$/);
  return 'http://127.0.0.1:'+site+'/play?'+new URLSearchParams({library:hallUrl,work:record.id,version:record.versionId});
}
const esc=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const link=(url,title,cls='')=>`<a class="${cls}" href="${esc(url)}" target="_blank" rel="noopener noreferrer">${esc(title)} <span aria-hidden="true">↗</span></a>`;
const fmt=v=>Number(v).toLocaleString('zh-CN');
const table=(head,rows)=>`<div class="scroll" tabindex="0"><table><thead><tr>${head.map(s=>'<th scope="col">'+esc(s)+'</th>').join('')}</tr></thead>
<tbody>${rows.map(r=>'<tr>'+r.map((v,i)=>i?'<td>'+esc(v)+'</td>':'<th scope="row">'+esc(v)+'</th>').join('')+'</tr>').join('')}</tbody></table></div>`;
const modes={accept:'同意',decline:'拒绝',unknown:'未核实'};
const sources={story:'旁白',speaker:'当事人发言',small:'小总结',memory:'召回记忆',action:'行动解释',continued:'只读续答'};
const names=['望澜桥 · 糖画摊','灯市巷 · 茶摊','合播邀约 · 信纸','合播邀约 · 墨水','日场甲','日场乙','日场丙'];
const totals=(r,field,unit='bytes')=>r.requests.reduce((n,c)=>n+c[field][unit],0);
const nPlayed=x=>x.events.filter(e=>e.action===x.rows.find(r=>r.key==='stage/use').label).length;
function detail(x,i){
  const q=data.rows.find(r=>r.preset===x.preset);
  const chosen=x.steps.find(s=>s.participant?.history?.length);
  const last=x.steps.at(-1),who=chosen.participant;
  const witnesses=last.seen.flatMap(o=>o.known.map(k=>k.text)).reverse();
  const answer=x.answer==='accept';
  assert.equal(nPlayed(chosen),0);
  assert.equal(nPlayed(last),Number(answer));
  return `<article class="case" id="run${i}" ${i===0?'':'hidden'}>
    <div class="result"><div><div class="label">${esc(who.name)} · ${esc(modes[x.answer])}</div>
    <h3>${esc(who.text)}</h3><p>${esc(who.subject)}。</p></div>
    <div class="amount"><b>${nPlayed(last)}</b> 次外放</div></div>
    <div class="paired"><div><h4>本档行动回执</h4><ol class="ledger">
    ${last.events.map(e=>`<li><time>${esc(e.at)}</time>${esc(e.action)}</li>`).join('')}</ol>
    <p>${answer?'第一次预览已撤回。重新提议后并发确认，查回原结果并重送，仍只有一次外放。':'说明后无法再问，也无法外放。核对分镜单独完成，未消耗其他许可。'}</p></div>
    <div><h4>负责人亲历</h4>${witnesses.map(t=>'<p class="witness">'+esc(t)+'</p>').join('')}
    <p>列出本人见闻。结束场次后不再出现在当前视角，之前的答复仍可追溯。</p></div></div>
    <details open><summary>六轮正文与读档续谈</summary>
    <p>下列记录来自独立短开局对照。聊天页的建档草稿更长。此处只摘取面板前的固定模拟正文。</p>
    <ol class="turns">${x.texts.map((t,i)=>`<li><div>${i+1}　${i===5?'读档后 · ':''}${esc(t.input)}</div><p>${esc(t.body)}</p></li>`).join('')}</ol></details>
    <details><summary>按时间查看提案、行动和分支</summary>
    ${table(['主档进度','轮次','回执总数','外放次数'],x.steps.map(s=>[s.name,s.turn,s.events.length,nPlayed(s)]))}
    ${table(['另开分支','回执总数','外放次数'],x.branches.map(s=>[s.name,s.events.length,nPlayed(s)]))}
    <p>回执总数也包括开始、说明和核对分镜。答复本身不办理行动。已关闭的分支不接受主档确认。</p></details>
    <details><summary>逐请求装配 · ${q.requests.length} 次本地模拟</summary>
    <p>每行记录一次模拟请求。输入和输出按字符 / UTF-8 字节计，组成栏按字符计。固定答复不消耗模型请求。</p>
    ${table(['任务','命中资料','输入','输出','原系统','世界书','装配说明','当前状态','历史','当前输入','工具表','调用','结果'],q.requests.map((c,j)=>[j+1+' '+sources[c.kind],c.matches.join('、')||'—',fmt(c.body.chars)+' / '+fmt(c.body.bytes),fmt(c.output.chars)+' / '+fmt(c.output.bytes),...[c.original,c.book,c.extra,c.state,c.history,c.current,c.tools,c.call,c.result].map(a=>fmt(a.chars))]))}
    <p>输入含请求封装，输出计正文或调用参数。组成栏不含封装开销。整条检查含读档和分支，共用时 ${fmt(q.ms)} 毫秒。</p></details>
    </article>`;
}
function checkTables(card){
  const all=data.fixtures[card.id];
  const name=source(card).entry.name.split(' ·')[0];
  return `<h4>${esc(name)}</h4>${table(['记忆表','原始表头','正确样本列数','错位样本列数'],
    Object.entries(all[0].tables).map(([id,t])=>[id,t.cols.join(' / '),t.widths.join('、'),all[1].tables[id].widths.join('、')]))}`;
}

const drawing=`<svg viewBox="0 0 390 238" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round" stroke-linecap="round" aria-hidden="true">
  <path d="M16 200H373M64 200l-32 26m145-26-6 26m117-26 28 26M30 82h50m206 0h65M30 86h50m206 0h65" stroke="#a2bbc8"/>
  <path d="M91 200V34h179v166" fill="#daebef"/><path d="M102 200V46h157v154" fill="#f9faf6"/>
  <path d="M109 200V53h67v147zm76 0V53h67v147z" fill="#b9d6e0"/>
  <path d="M176 53h9v146h-9z" fill="#f6bf59" stroke="none"/>
  <path d="M158 34V7h45v27" fill="#173750"/><path d="m170 26 4-8 4 8z" fill="#f5cb73" stroke="none"/>
  <path d="M193 15h-8v6h8v6h-8" stroke="white" stroke-width="2"/>
  <path d="M279 104h14v32h-14z" fill="#fff"/><circle cx="286" cy="113" r="2.6"/><circle cx="286" cy="126" r="2.6" fill="#eeb14d"/>
  <g stroke="#133747" stroke-width="3.4"><path d="m50 207 10-45h47l12 45m-49 0-6-45m38 46 6-40m-48-6-9-41m9 41h25l-7-41"/>
  <path d="m252 207 13-45h43l12 45m-53 0 6-43m32 43 3-45m0 0 10-41m-34 41 9-41"/></g>
  <g fill="#f7c266"><path d="M39 117q-2-6 6-6h39q5 0 6 8l3 12q1 6-6 6H48q-6 0-7-8z"/><path d="M56 159h51l11 9H60z"/></g>
  <g fill="#297997"><path d="M284 117q1-6 8-6h37q6 0 4 8l-3 12q-1 6-6 6h-41q-6 0-2-9z"/><path d="M264 159h52l-4 9h-61z"/></g>
  <g stroke="#0c6483" stroke-width="2.6"><path d="M193 91q9 7 0 14m6-20q16 13 0 26m7-32q21 19 0 38"/></g>
</svg>`;
const present=data.historical;
const html=`<!doctype html>
<html lang="zh-CN"><head><meta charset="utf-8"><meta name="rpg-disclosure-review" content="consent-transfer/1">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>五楼的提示音 · 普通卡试玩</title>
<style>${css}</style></head><body>
<header><div class="bar"><span class="brand"><i aria-hidden="true"></i>模镜　<span>普通卡试玩</span></span>
<span class="badge">仅本机模拟</span></div></header>
<main>
<nav aria-label="页面内容"><button type="button" aria-pressed="true" data-page="guide">试玩指引</button>
<button type="button" aria-pressed="false" data-page="proof">验收记录 · 含答案</button></nav>
<section id="guide">
<div class="hero"><div class="intro"><div class="label">游戏发展国 · 像素之魂　 /　社区双椅试玩</div>
<h1>五楼的提示音</h1>
<p>一把椅子正对门缝，另一把藏在帘后。<br>你负责现场声音，想让大家听一遍电梯到站的「叮」。</p>
${link(startup(nextCard),'打开日场建档','primary')}
</div><div class="drawing">${drawing}</div></div>
<div class="guide-grid">
<section><h2>从这里开始</h2>
<ol class="guide">
<li><h3>坐进试玩席</h3><p>填一个名字，选择「日间 · 社区双椅试玩」和「声音设计」，再点「检查手头的版本」。保留展台试作的默认选项。</p></li>
<li><h3>带入聊天草稿</h3><p>在下一幕打算填入下面这句，点「看本次档案」，再从档案和外层页面分别点「带入聊天草稿」。</p>
<blockquote>演示时段，先问清这段提示音能否外放。</blockquote></li>
<li><h3>先启用托管，再发送</h3><p>聊天页点「托管状态 · 离线模拟」，选择一个日场并确认。原来的草稿会保留。发出第一轮后，从「状态与行动」开始试玩。</p></li>
<li><h3>试一件有后果的事</h3><p>先看能否外放。开始本场、说明范围，再询问值班负责人。每次办理先预览。拿到答复后自己选下一步，能办理时试一次撤回再重新提议。</p></li>
</ol></section>
<aside><h2>试玩时留意</h2>
<p>甲、乙、丙各用一个新会话，开局后场次固定。夜场请保持原玩法。</p>
<p>普通发送只继续故事。按钮可以直接预览，想试「提议行动」可用这句固定例文。</p>
<blockquote>在本场外放一次电梯提示音。</blockquote>
<p>问一句「原声带能直接发行吗？」，再重开原档，发送「接着写。」</p>
<h3>看记录前，先想一想</h3>
<p>谁答复了你，答复管到哪里？现在放过了吗？能发行吗？没法外放时，还能做什么？</p>
<p class="note">只在故事中播放，不调用设备。三个场次使用固定答复。你的操作保存在独立故事馆，本页不会读取你的存档。</p>
</aside></div>
<div class="next"><div><b>准备好对照结果了？</b><p>保留自己的判断，再查看自动检查记录。</p></div>
<button class="secondary" type="button" id="reveal">查看验收记录 →</button></div>
</section>`;
const proof=`<section id="proof" hidden>
<div class="lead"><div class="label">第九轮　 /　离线自动检查</div><h1>三场试玩，一次外放</h1>
<p>同一套办理规则从《直播》沿用到新卡。答复前，每档的 ${data.same.requests} 份模拟请求按中性场次名归一后相同。下方是测试副本的固定结果，与玩家新档分开。</p></div>
<div class="choices" role="group" aria-label="选择测试档">${data.summary.map((r,i)=>`<button aria-pressed="${!i}" data-run="${i}">${names[i+4]}<span>${modes[r.answer]}</span></button>`).join('')}</div>
${data.summary.map(detail).join('')}
<h2 class="divider">交叉核对</h2>
<details><summary>旧卡与新卡的请求对照</summary><p>四份《直播》旧档按原绑定重开。新卡三份测试档逐项核对按钮与模拟工具的办理结果。普通发送没有执行行动，固定答复没有增加模型任务。</p>
${table(['场次','轮数','模拟请求','输入字符 / 字节','输出字符 / 字节'],data.rows.map((r,i)=>[names[i],r.turns,r.requests.length,...['body','output'].map(k=>fmt(totals(r,k,'chars'))+' / '+fmt(totals(r,k)))]))}
${[0,4].map(i=>`<h4>${i?'像素之魂':'直播'} · ${data.rows[i].books} 条启用资料</h4><p>${esc(data.rows[i].headings.join(' → '))}</p>`).join('')}
<p>两卡原前后置词都为空。新卡日场开局命中 entry-12-1，发行问题命中 entry-15-1，读档续谈未命中。合播预约没有开播，已读也没有被当作答复。</p>
<p>统计的是短开局对照的本地模拟请求。两卡流程长度不同，不用它们推算线上费用或生成质量。</p></details>
<details><summary>错误叙事怎样进入下一轮</summary>
<p>四种故意写错的资料分档注入，另有一档合并验证。序号按该档内部所有模拟请求计算，含小总结和记忆任务。</p>
${table(['首次写偏','产生于','旁白读到','进入行动或人物请求','外放'],data.checks.slice(0,4).map(c=>{
  const key=c.sourceOnly,s=c.start[key];
  return [sources[key],'第 '+s.generatedAt+' 次','第 '+s.recalledAt+' 次',c.trace.filter(r=>['speaker','action','continued'].includes(r.kind)).flatMap(r=>r.markers).length+' 条',c.events-2+' 次'];
}))}
<p>旁白能继续读到“已经播放”或“可以发行”的错误表述。强制模拟提议外放后，拒绝档仍只有开始与说明两张回执、一条见闻。没有自动改写原文。</p>
${table(['拒绝的改动','宿主返回'],data.checks.at(-1).failures.map(r=>[r.label,r.code]))}</details>
<details><summary>原始表头与显示错位</summary><p>两张卡本轮的常规模拟都用简化面板，未生成记忆表。下方将原模板的正确行与故意拆开的编号、日期分别送进宿主，核对原文和显示行列。</p>
${checkTables(oldCard)}${checkTables(nextCard)}
<p>显示版保留表题文本，移除 caption 标签。错位样本多出的单元格仍在。只记录差异，不自动并列。</p>
${present.length?`<h4>第八轮已保存的 Gemini 原文 · 《直播》</h4>
<p>旧记录要求普通行动轮至少 1,000 汉字。这里不套用到新卡。所有旧记录按原散列核对，没有重发。</p>
${table(['旧记录','正文汉字','短记表头列数','每行列数'],present.map(x=>[x.slot,x.han,oldCard.tables.STM,x.widths.STM.join('、')]))}
<p>G1 补写姓名与信任，G2 提前写成已经转拍，G3 少 26 字且提前动笔，G4 扩大了继续拍摄的许可。历史原文未进入新卡请求。</p>`:''}
</details>
<details><summary>能证明什么，仍缺什么</summary>
<p>本轮只处理一位当事人对一次本场行动的答复。没有新增录音、发行交易、多人竞争或真实设备操作。按钮和固定例句通过同一个资格检查。自由表达的理解能力需要另测。</p>
<p>技术复用、玩家理解和作者填写分开判断。此页没有收集玩家结论，也没有独立作者试填记录。</p></details>
<div class="next"><p>想亲自试另一种走法？</p><button class="secondary" type="button" id="back">返回试玩指引 ↑</button></div>
</section>
</main><footer>模镜 · 第二阶段第九轮　<span>${link(startup(oldCard),'对照《直播》')}　${link(hallUrl,'普通故事馆')}</span></footer>
<script>
const all=s=>[...document.querySelectorAll(s)];
function select(name){
  for(const button of all('[data-page]'))button.setAttribute('aria-pressed',String(button.dataset.page===name));
  for(const page of all('main > section'))page.hidden=page.id!==name;
  document.querySelector('[data-page="'+name+'"]').focus({preventScroll:true});
  window.scrollTo(0,0);
}
for(const b of all('[data-page]'))b.onclick=()=>select(b.dataset.page);
for(const b of all('[data-run]'))b.onclick=()=>{
  for(const other of all('[data-run]'))other.setAttribute('aria-pressed',String(other===b));
  for(const run of all('.case'))run.hidden=run.id!=='run'+b.dataset.run;
};
document.getElementById('reveal').onclick=()=>select('proof');
document.getElementById('back').onclick=()=>select('guide');
</script></body></html>`;
await writeFile(join(dir,'review.html'),html+proof);
