// Build a read-only, escaped snapshot. The served file never fetches a save,
// a provider, original prompts, raw transport captures or links to files.
import assert from 'node:assert/strict';
import {readFile,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {createHash} from 'node:crypto';

const [where,port='19511',filename='review.html']=process.argv.slice(2);
assert.ok(/^[1-9]\d{3,4}$/.test(port)&&Number(port)<65535&&/^[a-z0-9-]+\.html$/.test(filename));
const dir=resolve(where);
const load=async name=>JSON.parse(await readFile(join(dir,name+'.json'),'utf8'));
const {mode,ids,waves,totals,card}=await load('summary');
assert.equal(mode,'simulation');
const results=await load('checks');
const css=await readFile(new URL('./engine-page.css',import.meta.url),'utf8');
const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;').replaceAll('"','&quot;');
const wave=id=>waves.find(w=>w.id===id);
const n=x=>Number(x).toLocaleString('en-US');
const pair=v=>n(v[0])+' <small>/ '+n(v[1])+'</small>';
const text=s=>escape(s.replace(/<details[\s\S]*$/u,'').replace(/<[^>]*>/gu,'').trim());
const paragraphs=x=>'<div class="prose">'+text(x)+'</div>';
const each=(a,fn)=>a.map(fn).join('');
const fold=(title,inside,open=false)=>'<details'+(open?' open':'')+'><summary>'+title+'</summary>'+inside+'</details>';
const note=v=>'<p class="note">'+v+'</p>';
const num=(i)=>('0'+i).slice(-2);
const head=(id,k,title)=>'<h2 id="'+id+'"><b>'+num(k)+'</b>'+title+'</h2>';
const table=(cols,body)=>'<div class="overflow" tabindex="0" role="region" aria-label="'+escape(cols[0])+'"><table><thead><tr>'+
  each(cols,c=>'<th scope="col">'+c+'</th>')+'</tr></thead><tbody>'+
  each(body,([key,...cells])=>'<tr><th scope="row">'+key+'</th>'+each(cells,c=>'<td>'+c+'</td>')+'</tr>')+'</tbody></table></div>';
const names={opening:'布市开局',before:'缺少见证',invite:'取得见证、借车',holding:'保管人',order:'买布、练习',rest:'跨日休息',early:'优先归还',
  late:'接受迟还',renew:'询问再借',renewLate:'询问再借',stock:'核对物资与履约',stockLate:'核对物资与履约',
  query:'查询后组合办理',return:'单独归还，撤销预览',again:'实际再借',againLate:'实际再借被拒'};
const record=(id,key)=>escape(wave(id).records.find(r=>r.key===key).value.replace('+1日 ','次日 '));
const findings=[['clock','送还时刻'],['resource/wallet','可用余额'],['resource/held','占用押金'],['resource/cloth','剩余练习用布'],
  ['resource/wear','裁布尺耐久'],['resource/xp','布艺熟练度'],['resource/rank','布艺阶位'],['resource/credit','布商对你的履约信用'],
  ['resource/reverse','你对布商的履约信用'],['resource/friend','布商好感'],['item/cart','手车'],['lease/cart','再借条件']];
const comparison=table(['状态','优先归还','再练一次再还'],findings.map(([key,label])=>[label,record('early',key),record('late',key)]));
function people(id){
  return each(wave(id).people,p=>'<section class="person"><strong>'+escape(p.name)+'</strong>'+each(p.known,k=>
    '<p><span>'+escape(k.time.replace('+1日 ','次日 '))+'　'+escape(k.source)+'</span>'+escape(k.text)+'</p>')+'</section>');
}
const labels={fixed:'固定词与规则',book:'命中世界书',history:'短期历史',state:'场景与回执',input:'当前原话',tools:'工具声明',call:'工具调用消息',result:'工具结果',
  summary:'自动摘要',memory:'记忆召回',envelope:'协议及转义',dynamic:'动态输入',wire:'总请求',output:'模拟输出'};
const cmp=['original','full','scoped'];
const cols=['原卡复原¹','全量托管','按需装配'];
function details(rows){
  return table(['组成 · 字符 / 字节',...cols],Object.entries(labels).map(([key,label])=>[label,...cmp.map(g=>rows[g][key]?pair(rows[g][key]):'—')]));
}
function allCost(title,data){
  return fold(title,table(['组别','请求数','动态输入','总请求'],[...cmp,'bare'].map((g,i)=>[cols[i]??'去面板参照²',data[g].count,pair(data[g].dynamic),pair(data[g].wire)]))+
    fold('逐项组成',details(data)));
}
function call(s){
  const v=s.groups.scoped;
  return fold(escape(s.phase)+'　<small>'+escape(s.returned)+' · '+n(v.wire[0])+' 字符</small>',
    note('选入 '+s.selected+' / '+s.total+' 个可见字段。'+escape(s.keys.join('、'))+'。')+
    table(['组成','全量托管','按需装配'],Object.entries(labels).map(([key,label])=>[label,...['full','scoped'].map(k=>key==='output'?pair(s.output):pair(s.groups[k][key]))]))+
    note('输出沿用同一份模拟结果。正文汉字数为 '+n(s.prose)+'，面板及工具消息不计入。'));
}
function step(w){
  const meta='第 '+w.revision+' 版 · '+w.stages.length+' 次模拟';
  const r=w.receipt,chain=w.stages.map(s=>escape(s.phase)+' → '+escape(s.returned)).join('　/　');
  return fold(names[w.id]+'　<small>'+meta+'</small>',
    '<blockquote>'+escape(w.input)+'</blockquote>'+
    (r?'<p class="tag">回执 '+r.stateRevision+'　'+escape(r.label)+'</p>'+
    table(['变化','之前','之后'],w.confirm.preview.total.map(t=>[escape(t.label),escape(t.from),escape(t.to)]))+
    note('操作号 '+escape(r.operationId)+' · 仅一次提交') :note(escape(w.reason||({cancelled:'撤回后维持原状态。',narrate:'只读问答，没有结算。',opening:'开始本局。'}[w.status]))))+
    note(chain)+(w.newTurn?fold('查看玩家正文',paragraphs(w.newTurn)):'')+
    fold('本地状态与字段来源',table(['登记项','值','说明'],w.records.map(r=>[escape(r.label),escape(r.value),escape(r.source??'—')])) )+
    fold('查看本轮各段请求',each(w.stages,call)+(w.relays?note('使用已保存的普通回复归档一次，不重新生成。'):'')));
}
const path=ids=>each(ids,k=>step(wave(k)));
const cuts=['借车前','已借车','购买','临界练习','单独归还','再次借用'];
const cutTable=table(['动态字符',...cols],ids.map((id,i)=>[cuts[i],...cmp.map(g=>n(wave(id).stages[0].groups[g].dynamic[0]))]));
const early=totals.early,late=totals.late,c=totals.cuts;
const diff=(before,after)=>Math.abs((after/before-1)*100).toFixed(1)+'%';
const link='http://127.0.0.1:'+port+'/rpg';
const hash=createHash('sha256').update(await readFile(join(dir,'summary.json'))).digest('hex');
const checkpoint=new URL(results.checkpoint);
assert.equal(checkpoint.origin,new URL(link).origin);
assert.match(checkpoint.pathname,/^\/rpg\/hall\/work-[0-9a-f]{64}\/version-[0-9a-f]{64}\/chat\/[0-9a-f-]{36}$/);
const html=`<!DOCTYPE html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="rpg-disclosure-review" content="engine"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>布市借车记 · 第二阶段 R10 离线验收</title><style>${css}</style></head>
<body>
<nav aria-label="验收导航"><strong>模镜　/　RPG 试验室</strong><div><a href="#play">试玩</a><a href="#result">结算</a><a href="#track">回执</a><a href="#cost">输入对照</a><a href="#test">验证</a></div></nav>
<main>
<div class="hero">
 <div><div class="kicker">第二阶段　/　R10　 ·　离线模拟</div>
 <h1>还车，还是再练一次？</h1>
 <p>手车要在上午十点前送回，十点整也算按时。离约定只剩一个半小时。布料还够练一次，选哪一条路，都会改变下一次借车的条件。</p>
 <div class="go"><a href="${escape(checkpoint.href)}" target="_blank" rel="noreferrer">从 08:30 接手 ↗</a><a href="${link}" target="_blank" rel="noreferrer">从故事馆建档 ↗</a></div>
 <p class="note">本页只读。试玩在独立存档中进行，选择不会改写本页的对照结果。</p></div>
 <div class="dial" aria-label="期限分叉图">
  <div class="bar"><b>次日　08:30</b><span class="note">住处 · 手车在你手里</span></div>
  <svg viewBox="0 0 380 130" role="img" aria-label="按时归还九点完成，练习后再还十一点完成，期限为十点">
   <g fill="none" stroke-width="2"><path d="M211 5V122" stroke="#889d95" stroke-dasharray="3 5"/>
   <path d="M18 65 Q35 65 43 45 T83 25" stroke="#075e59"/>
   <path d="M18 65 Q35 65 43 85 T75 105 H348" stroke="#a95921"/></g>
   <circle cx="18" cy="65" r="5" fill="#244042"/><circle cx="83" cy="25" r="6" fill="#075e59"/>
   <circle cx="348" cy="105" r="6" fill="#a95921"/>
   <g font-family="Microsoft YaHei UI,sans-serif" font-size="15" font-weight="600"><text x="98" y="30" fill="#075e59">09:00 归还</text>
   <text x="222" y="58" fill="#465e5a">10:00 到期</text><text x="255" y="94" fill="#904216">11:00 归还</text>
   <text x="79" y="94" fill="#904216" font-weight="400">练习两小时</text></g>
  </svg>
  <div class="bar"><span>手边 60 珂尔</span><span>押金 40</span><span>熟练度 45 / 50</span></div>
 </div>
</div>
${head('play',1,'从聊天开始')}
<p>在普通输入框发送下面这句话，先看两个方案。选定后再点「确认执行」。想先听布商开口，可以在确认前勾选「确认后先看回执，稍后续写」。</p>
<blockquote>我再练一次，然后把车还回去。</blockquote>
<p>读档后问「布商现在肯借车吗？」回到第 4 回合点「⑂ 分支」，创建并进入新分支，用同一句话体验另一个选择。再发送「我要借车」可以核对实际资格，想保留归还时的状态可以先分支。</p>
${fold('从头玩 · 建档与可复制的示例输入',
  '<ol><li>打开故事馆，搜索「刀剑神域」，进入完整版。选择「初代SAO · 封闭期」，地点填「浮城的布市」，名字自定。目标可填「'+escape(wave('opening').input)+'」。</li>'+
  '<li>将档案带入聊天草稿。首次发送前打开「托管状态 · 离线模拟」，核对浮城布市试验条件，确认启用托管，再发送档案。</li>'+
  each(['before','invite','order','rest','early','renew','stock'],id=>'<li>'+escape(wave(id).input)+(id==='before'?'　缺少见证会被拒绝。':id==='rest'?'　到这里是示范档的第 4 回合。':'')+'</li>')+
  '</ol>'+note('示范档已启用分支存档。新档需在「插件」中自行启用。每次明确行动都等你确认，未识别的句子可能得到澄清。问答也占故事回合，如已插入问答，请以跨日休息所在回合为准。'))}
${head('result',2,'同一借约，两种结果')}
<div class="duo">
 <section><strong>09:00　保住信用</strong><p>放下练习，先归还手车。练习材料和工具各剩一次，下次满足条件时押金减到 20 珂尔。</p></section>
 <section><strong>11:00　练到本阶上限</strong><p>用掉最后一份材料和耐久，逾期交车。押金仍退还，布商暂缓出借。独立交验条件仍未满足。</p></section>
</div>
<div class="results">${comparison}</div>
${note('两边各有 4 张结算回执，每组只改变一次账本版本。额外分支上实际再借，按时路径冻结 20、可用 80，期限为第三天 10:00。迟还路径未能再借，余额仍为 100。')}
<div class="duo">
 ${each([['early','按时'],['late','迟还']],([id,label])=>'<section><h3>'+label+' · 人物所知</h3>'+people(id)+'</section>')}
</div>
${note('“4.2”表示第 4 张回执中的第 2 步。布商看到收车时刻，师傅看到练习。布商未获知练习经历和私人余额，见证人也没有自动目睹归还。')}
${head('track',3,'逐步核对回执与正文')}
<p>以下是独立的计量回放，使用两轮历史窗口。为测量保管人查询，在借车后多问了一句，所以休息落在第 5 回合。上方可玩的检查点仍在第 4 回合。</p>
<h3>共同经历</h3>${path(['opening','before','invite','holding','order','rest'])}
<h3>第一条路 · 先还车</h3>${path(['early','renew','stock'])}
<h3>第二条路 · 先练习</h3>${path(['late','renewLate','stockLate'])}
<h3>另开分支 · 不影响上面两个结果</h3>${path(['return','query','again','againLate'])}
${note('这里的请求和回复都来自离线模拟器。主路径完整行动使用事先编写的长样文检查历史和三栏装配，其他动作可使用简短回执。不能据此评定真实模型的文笔、意图识别或事实准确率。')}
${head('cost',4,'动态输入与完整路径开销')}
<div class="duo"><section><strong>同任务动态输入少 ${diff(c.full.dynamic[0],c.scoped.dynamic[0])}</strong>
 <p>六个切点从 ${n(c.full.dynamic[0])} 减至 ${n(c.scoped.dynamic[0])} 字符。固定提示词和触发的世界书保持相同。</p></section>
 <section><strong>按时路径总输入多 ${diff(early.original.wire[0],early.scoped.wire[0])}</strong>
 <p>相对原卡复原组的 ${early.original.count} 次，托管路径模拟生成 ${early.scoped.count} 次。额外的行动解释和续写会再次携带提示词。</p></section></div>
${cutTable}
${note('下列数值依次为 Unicode 字符 / UTF-8 字节。六个切点各取第一段请求。完整路径累计共同经历和各自的后续，包含开局、失败的借车尝试、回执后续写和两次追问。额外分支独立计量。')}
${allCost('六个切点 · 仅首段',c)}
${allCost('完整路径 · 优先归还',early)}
${allCost('完整路径 · 先练习后归还',late)}
${allCost('整份回放 · 共同经历只计一次，含额外分支',totals.all)}
${fold('逐切点的固定词、命中世界书与状态等组成',each(ids,(id,i)=>fold(cuts[i]+' · '+escape(wave(id).input),details(wave(id).stages[0].groups))))}
${fold('计量方法与限制',
 '<p>¹ 原卡复原组使用未适配的原始提示、相同的玩家输入与历史轮次，用相应时刻本地合成的可见三栏作为原面板体积的代理。每条输入只装配一份请求，不代表真实模型会产生这样的面板。² 去面板参照保留原卡提示，历史只用同一份去表副本。</p>'+
 note('全量托管与按需装配包含完全相同的工具与回合阶段，仅替换可见字段集合。动态输入为业务文本扣除固定词和触发世界书，包含玩家输入、历史、场景、工具声明和工具往返。协议及转义以序列化请求体与业务文本之差记录。')+
 note('为控制变量，计量样本关闭额外摘要与记忆插件，场景回执已计入状态。模拟输出单列，本地归档复用已有回复，计入本地配额但不重复计算生成。未使用匹配分词器，不能据此推算真实 token、费用、首字延迟或实际节省。'))}
${head('test',5,'离线验证与边界')}
${table(['验证组','通过 / 实收','核对结果'],results.rows.map(r=>[escape(r.category),r.pass+' / '+r.tests,r.tests===r.pass?'全部通过':'与 R9 失败特征相同']))}
${fold('旧档仍有 8 项失败 · 查看逐项名称',note('一项 MEMORY_SUMMARY_GAP，七项旧绑定断言。R9、改动前、改动后的名称及错误特征摘要一致，未放宽保护。')+
 '<ol>'+each(results.failed,x=>'<li>'+escape(x.slice(2))+'</li>')+'</ol><code>'+escape(results.fingerprint)+'</code>')}
${fold('中断、并发与错误叙述', '<p>提案撤回、失效选择和未查明的响应均未导致重复办理。并发时只让一个写入成功。正文截断时回执保留，重开只续写。即使上轮声称已出师、已还车或见证人已到场，缺少真实条件的行动仍被拒绝。</p>')}
${fold('跨配置复用与第二张卡', '<p>排练室样本更换出借人、关系、标识、价格、工时和成长上限。先购后借并练习，余 91 活动点、熟练度 43，归还后余 106。加入 100 个无关物件、100 条无关关系后，六个切点的场景与工具可读范围保持一致。</p>'+
 note('纸汐卡店报价时现金 / 货架 / 毛利为 3470 / 2 / 0。成交后为 3495 / 1 / 10，分支回到报价时的登记。只验证该路径的复用和兼容。'))}
<p class="note">浏览器已走通 ${results.browser.join('、')} 像素两种宽度。仅在独立预览启用。未运行真实模型，未迁移旧档。A13 玩家签收及 M01 实测授权仍需独立记录。</p>
</main><footer><strong>浮城布市 · 本地证据快照</strong>
<p class="note">卡包标识 <code>${escape(card)}</code><br>回放摘要 SHA-256 <code>${hash}</code></p></footer></body></html>`;
await writeFile(join(dir,filename),html,{flag:'wx'});
console.log(filename,Buffer.byteLength(html),waves.length,results.browser);
