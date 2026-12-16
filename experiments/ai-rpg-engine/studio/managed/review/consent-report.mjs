// Static, escaped review of local runs. No raw request bodies, IDs or file
// routes are served. The separate player opens its own blank archive.
import {readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import assert from 'node:assert/strict';
import {directCards} from '../consent/catalog.mjs';

const [dir,site='19491',play='19492']=process.argv.slice(2);
assert.ok(isAbsolute(dir)&&[site,play].every(n=>/^[1-9]\d{3,4}$/.test(n)&&Number(n)<=65535)&&site!==play);
const read=async file=>JSON.parse(await readFile(file,'utf8'));
const {base,panels,original,paths,negative,source,prefix,suffix}=await read(join(dir,'review.json'));
const pack=directCards().find(c=>c.sha===source);
const cards=await read(new URL('../../../story-hall/manifest.json',import.meta.url));
const index=cards.entries.findIndex(e=>e.configSha256===source);
assert.ok(index>=0&&pack);
const hall=await read(join(dir,'../player/rpg-hall.json'));
const entry=hall.entries[index];
assert.equal(entry.name,cards.entries[index].name);
const home='http://127.0.0.1:'+site+'/rpg';
const player='http://127.0.0.1:'+play+'/play?'+new URLSearchParams({library:home,work:entry.id,version:entry.versionId});
const esc=s=>String(s).replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const labels={story:'普通旁白',action:'行动提议',continued:'查询续答',speaker:'人物发言',small:'小结',memory:'记忆'};
const choices={accept:'同意',decline:'拒绝',unknown:'未核实',unasked:'未答复'};
const yes=r=>r.answer==='accept';
const button=(key,ix,content,selected)=>`<button type="button" data-${key}="${ix}" aria-pressed="${selected}">${content}</button>`;
const details=(title,body)=>`<details><summary>${esc(title)}</summary><div>${body}</div></details>`;
const table=(cols,rows,cls='')=>`<table class="${cls}"><thead><tr>${cols.map(x=>'<th scope="col">'+esc(x)+'</th>').join('')}</tr></thead>
<tbody>${rows.map(r=>'<tr>'+r.map(cell=>'<td>'+esc(cell)+'</td>').join('')+'</tr>').join('')}</tbody></table>`;
const size=b=>b.chars+' 字符 / '+b.bytes+' B';
const row=(s,key)=>s.rows.find(x=>x.key==='stage/'+key);
const stamp=s=>[s.turn+' 回合已保存',s.events.length+' 张回执'].join(' · ');
const items=arr=>'<ul>'+arr.map(x=>'<li>'+esc(x)+'</li>').join('')+'</ul>';
const show=(ok)=>ok?'':' hidden';
function record(s,i,active,alt){
  const p=s.person,h=p?.history[0],use=row(s,'use'),other=row(s,'alternative');
  const what=h?h.text:p?'本人已知情，还没有答复。':'尚未获得本人同意。';
  const why=h?'答复依据来自行动 #'+h.source.join('、#')+'。'+(p.state==='ended'?'本场已结束，原决定不能再用。':
    s.events.some(e=>e.decision)?'玩家已确认，许可已使用。':p.phase==='decline'?'无法重复询问，替代行动不需此许可。':'还要玩家确认，预览不会执行。'):
    s.review?'正在预览。取消后不会送达。':p?'说明与许可分开记录。':'还没有可供询问的本人见闻。';
  const known=s.observers.flatMap(o=>o.known.map(k=>[k.time,k.source,k.text].join(' · ')));
  const evt=s.events.map(e=>`<div class="receipt"><small>#${e.number}　${esc(e.at)}</small>
    <span>${esc(e.action)}</span><small>${e.decision?'依据第 '+e.decision+' 次答复 · ':''}${e.forTurn<=s.turn?'第 '+e.forTurn+' 回合':'尚未续写'}</small></div>`).join('');
  return `<div class="snapshot" data-frame="${i}"${show(active)}>
    <div class="status"><strong>${esc(s.label)}</strong><small>${esc(stamp(s))}</small></div>
    <blockquote>${esc(what)}</blockquote><p class="note">${esc(why)}</p>
    <dl>${[use,other].map(v=>'<div><dt>'+esc(v.label)+'</dt><dd>'+esc(v.value)+'</dd></div>').join('')}</dl>
    <h3>本地行动回执</h3>${evt||'<p class="sub">还没有执行行动。</p>'}
    <div class="record"><h3>人物见闻<small class="label">仅列已送达内容</small></h3>
    ${known.length?items(known):'<p class="sub">此时没有可见记录。</p>'}</div>
    <p class="note record">${alt?'这是从答复处分出的结束分支，原档未结束。':'主存档'}　·　${s.requests} 次本地模拟请求　·　累计 ${s.localMs} ms</p>
  </div>`;
}
function narratives(r){
  return r.turns.map((t,i)=>{
    const story=t.raw.split('<details>')[0].trim(),line=r.spoken.find(l=>l.turn===i+1);
    const raw=details('查看原回复与展示标记','<h3>模拟原回复</h3><pre>'+esc(t.raw)+'</pre><h3>展示标记</h3><pre>'+esc(t.html)+'</pre>');
    return `<div class="transcript"><h3>第 ${i+1} 回合　${esc(t.input)}</h3>
      ${line?'<p class="line">'+esc(line.name)+'　“'+esc(line.line)+'”</p><small>发言依据　'+esc(line.cited.map(k=>k.text).join('、'))+'</small>':''}
      <p>${esc(story)}</p><p class="note">原回复 ${r.panelChecks[i].original.length} 组　·　实际展示 ${r.panelChecks[i].shown.length} 组</p>${raw}</div>`;
  }).join('');
}
function requests(r){
  const count=kind=>r.calls.filter(c=>c.kind===kind).length;
  const amounts=r.calls.reduce((a,c)=>a+c.whole.bytes,0);
  const stages=r.calls.map((c,i)=>{
    const role=c.kind==='speaker'?'人物可见资料':'本次输入';
    return details((i+1)+'　'+labels[c.kind]+'　'+c.whole.bytes+' B　·　'+c.elapsedMs+' ms',
      table(['输入组成','字符数','字节数'],[['原卡系统词',c.original],['匹配世界书',c.book],['其他装配',c.assembled],
        ['当前登记资料',c.facts],['历史',c.history],[role,c.player],['可用工具声明',c.tools],['只读结果',c.query],
        ['完整请求 JSON',c.whole],['回复正文或工具调用',c.reply]].map(([n,b])=>[n,b.chars,b.bytes]),'numeric')+
        '<p>世界书　'+esc(c.matched.join('、')||'无命中')+(c.kind==='continued'?'。沿用首次装配和原工具编号，无二次触发。':'')+'</p>');
  }).join('');
  return `<p>${r.calls.length} 次本地模拟请求，共 ${amounts} B。旁白 ${count('story')} 次，提议 ${count('action')} 次，查询续答 ${count('continued')} 次，人物发言 ${count('speaker')} 次。人物选择固定，新增决定请求 0 次。</p>
    <p class="note">同一存档包含取消、重提与拒绝反例。明细按请求顺序，局部字段按文本计数，整包另含 JSON 结构、工具调用和协议元数据。时长只计算本机模拟收发。没有真实模型、计费或线上耗时数据。</p><div class="report">${stages}</div>`;
}
function storyPath(r,ix){
  const final=r.timeline.length-1;
  const options=r.timeline.map((s,i)=>{
    const label=['建档','开始','提议说明','送达说明','本人答复'][i]??(i===final?'读档续写':i===5?'取消预览':'结束分支');
    return button('step',i,'<span>0'+(i+1)+'</span>'+label,i===final);
  }).join('');
  const snapshots=r.timeline.map((s,i)=>record(s,i,i===final,s.person?.state==='ended')).join('');
  const forks=table(['分叉点','本人决定','回执数'],r.forks.map(f=>['第 '+f.turn+' 回合',choices[f.phase]??'尚未送达',f.events]));
  return `<div data-path="${ix}"${show(ix===0)}><div class="sheet">
    <div class="casehead"><h2>${esc(r.label)}</h2><p>向${esc(r.actor)}请求　<b>${esc(r.scope)}</b></p></div>
    <div class="grid"><aside><div class="label">切换到任一步复核</div><div class="steps" role="group" aria-label="过程记录">${options}</div></aside>
      <div aria-live="polite">${snapshots}</div>
    </div></div>
    <div class="chapters">
      ${details('四回合正文、原话和九组面板',narratives(r))}
      ${details('读档、分支和许可次数',forks+'<p>第 3 回合已经答复，尚未执行。重开宿主后答复保留，不能重新询问。</p><p>'+
        (yes(r)?'取消一次预览后重新提议，按原操作号核对到同一张回执。答复处分支不能重放母档的确认。结束分支不能再用许可。':'同一请求被拒绝后，换说法没有生成许可，读档没有重抽决定。替代行动独立完成。')+
        '</p><p class="note">规则版本 '+esc(r.binding.rulesVersion)+' · 适配版本 '+esc(r.binding.adapterVersion)+'</p>')}
      ${details('逐次请求、工具与字节统计',requests(r))}
    </div>
  </div>`;
}

const stats=negative.trace;
const counter=table(['故意注入','进入后续旁白','进入行动与续答'],negative.proof.map(p=>[p,
  stats.filter(c=>c.kind==='story'&&c.leaks.includes(p)).length+' 次',
  stats.filter(c=>['action','continued'].includes(c.kind)&&c.leaks.includes(p)).length+' 次']));
const ref=paths[0].calls.find(x=>x.kind==='story');
const css=await readFile(new URL('./consent-report.css',import.meta.url),'utf8');
const output=`<!doctype html><html lang="zh-CN"><head><meta charset="utf-8"><meta name="rpg-disclosure-review" content="offline">
<meta name="viewport" content="width=device-width,initial-scale=1"><title>一次同意的边界 · 第八轮离线复核</title>
<style>${css}</style></head>
<body><header><div><strong>模镜　离线复核</strong><nav><a href="${esc(home)}" target="_blank" rel="noreferrer">故事馆</a><a href="${esc(player)}" target="_blank" rel="noreferrer">打开《直播》 ↗</a></nav></div></header>
<main><h1>一次同意的边界</h1><p>同一套规则，分别看本人收到什么、答应了什么，以及玩家最终做了什么。可切换样本和步骤，所有记录只读。</p>
<section aria-label="逐步复核"><div class="cases" style="--n:${paths.length}" role="group" aria-label="样本">
${paths.map((r,i)=>button('pick',i,'<span class="status">'+esc(pack.scenes.get(r.scene).d.label)+'<span class="'+(yes(r)?'yes':'no')+'">'+choices[r.answer]+'</span></span><b>'+esc(r.label)+'</b>',i===0)).join('')}
</div>${paths.map(storyPath).join('')}</section>
<section><h2>同一句开场，开启前后</h2>
<p class="sub">“${esc(base.input)}”　·　两份独立档案，同一张公开卡。这里使用短句核对触发，玩家入口仍保留完整建档草稿。</p>
${table(['核对项','原卡离线对照','开启规则包'],[
 ['系统词原文',size(original),size(ref.original)],['命中世界书',base.matched.join('、'),ref.matched.join('、')],
 ['系统消息',size(base.system),size(ref.system)],['开场消息数组',size(base.messages),size(ref.messages)],
 ['当事人决定','无此托管入口','一次固定答复'],['受限行动','无此托管入口','答复有效后仍需玩家确认']])}
<p class="note">原卡前置词 ${prefix.chars} 字符，后置词 ${suffix.chars} 字符。短句命中镜头边界和户外街访各一次，后续“继续。”没有命中。未启用时只验证原卡可用，未评价其模型表现。</p>
<div class="chapters">${details('核对原卡面板顺序',items(panels.map((n,i)=>(i+1)+'　'+n))+'<p class="note">托管许可另列在「状态与行动」。离线正文和面板内容来自本地样例，核对结构与登记一致性。未检验真实模型文笔。</p>')}</div></section>
<section><h2>把错误说法留在故事里</h2><p class="sub">拒绝样本中另行注入四段失实资料。这些内容可以影响旁白，不能改变行动资格。</p>
${counter}
<p>故意模拟一次错误提议后，人物仍为${esc(choices[negative.decision.phase])}。可确认提案 ${negative.proposal?1:0} 份，受限行动 ${negative.actions.filter(e=>e.decision).length} 次。只保留开始和说明两张回执。</p>
<p class="note">这是宿主对照测试。没有自动评判句子真假，也没有据此统计真实模型误判率。</p></section>
<section><h2>自己走一遍</h2><p>打开《直播》，选「户外街访」，按提示完成成年人物建档，保留纯真人模式。将档案带入聊天草稿后，在首次发送前打开「托管状态」，确认本局起点。发送草稿后，在「状态与行动」中按顺序预览并确认。普通发送只续写剧情。</p>
<p class="sub">展示页与试用档案相互独立。当前验证限本机固定答复与模拟文本提议。无需访问摄像头或麦克风。技术复用和另一位作者独立试填分开验收。</p></section>
</main><footer>第二阶段 · 第八轮　/　${esc(entry.name)}　/　配置 SHA-256　${esc(source)}</footer>
<script>
document.addEventListener('click',e=>{
 const b=e.target.closest('button'); if(!b)return;
 if(b.dataset.pick!==undefined){
   for(const tab of document.querySelectorAll('[data-pick]'))tab.setAttribute('aria-pressed',String(b===tab));
   for(const page of document.querySelectorAll('[data-path]'))page.hidden=page.dataset.path!==b.dataset.pick;
 }else if(b.dataset.step!==undefined){
   const root=b.closest('[data-path]');
   for(const tab of root.querySelectorAll('[data-step]'))tab.setAttribute('aria-pressed',String(b===tab));
   for(const page of root.querySelectorAll('[data-frame]'))page.hidden=page.dataset.frame!==b.dataset.step;
 }
});
</script></body></html>`;
await writeFile(join(dir,'review.html'),output,{flag:'wx'});
console.log('Ready',paths.length,Buffer.byteLength(output),player);
