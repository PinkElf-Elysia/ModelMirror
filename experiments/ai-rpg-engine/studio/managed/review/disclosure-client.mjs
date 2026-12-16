'use strict';
// Never parse narrative, speech, labels, or evidence as markup.
const data=JSON.parse(document.getElementById('evidence').textContent);
const root=document.getElementById('body');
const guide=document.getElementById('guide');
document.getElementById('help').addEventListener('click',()=>guide.showModal());
const fmt=n=>n.toLocaleString('zh-CN');
const label={story:'剧情旁白',action:'行动解释',continued:'查询后续答',speaker:'独立人物',small:'自动小结',memory:'记忆整理'};
const stage={tell:'口述',show:'出示',deliver:'交接封套',seal:'封存',open:'展开便笺'};
const names={tower:'钟楼赴约',shop:'纸汐卡店'};
const el=(tag,cls='',...children)=>{
  const node=document.createElement(tag);
  if(cls)node.className=cls;
  node.append(...children);
  return node;
};
const p=(s,cls='')=>el('p',cls,s);
const small=s=>el('small','',s);
const title=s=>el('h3','',s);
const group=(...children)=>el('div','row',...children);
const json=value=>el('pre','',JSON.stringify(value,null,2));
const details=(heading,...items)=>el('details','',el('summary','',heading),el('div','inner',...items));
const link=(text,route,cls)=>{
  const a=el('a',cls,text);a.href='#'+route;
  return a;
};
const pair=(k,v)=>el('div','pair',el('dt','',k),el('dd','',v));
const table=(labels,rows)=>{
  const row=(fields,tag)=>el('tr','',...fields.map(x=>el(tag,'',String(x))));
  return el('table','',el('thead','',row(labels,'th')),el('tbody','',...rows.map(x=>row(x,'td'))));
};
const active=(a,on)=>{if(on)a.setAttribute('aria-current','page');return a;};
const go=(id,i)=>id+'/'+(i+1);
const time=s=>s.rows.find(x=>x.key==='clock').value;
const groupName=(id,i)=>id==='tower'?['共同起点','保留经过','口述后出示','','','其他选择','',''][i]:
  ['共同起点','','','已成交','','','未成交',''][i];

function choose(id,steps,i){
  const aside=el('aside','',small('选择记录'));
  const pick=el('select');
  pick.setAttribute('aria-label','选择记录');
  steps.forEach((s,n)=>{
    const name=groupName(id,n);
    if(name)aside.append(el('h3','legend',name));
    const route=go(id,n);
    const a=link(s.title,route,'step');
    a.prepend(el('span','num',String(n+1).padStart(2,'0')));
    aside.append(active(a,n===i));
    const option=el('option','',(n+1)+' / 8　'+s.title+(s.variant==='主档'?'':' · '+s.variant));
    option.value=route;
    option.selected=i===n;
    pick.append(option);
  });
  pick.addEventListener('change',()=>{location.hash=pick.value;});
  return el('div','navigator',aside,pick);
}
function ledger(s,id){
  const keys=id==='tower'?['clock','resource/wallet','stage/first','stage/second','grant/proxy','stage/account','stage/slip']:
    ['clock','resource/till','resource/shelf','resource/margin','stage/order','stage/note'];
  const rows=keys.map(k=>s.rows.find(x=>x.key===k));
  const body=el('dl','',...rows.map(r=>pair(r.label,r.value)));
  const note=id==='tower'?'口述不改变签收记录和代领权限。':'画师看过便笺，借展画卡的出售权限仍未授予。';
  return el('section','ledger',group(title('本地登记'),small('版本 '+s.revision)),body,
    p(id==='shop'&&s.history.at(-1)?.kind!=='open'?'报价、交货和转交消息各自登记。':note,'hint'));
}
function account(s,id){
  const panel=el('section','known');
  if(s.actor){
    panel.append(group(title('人物收到的见闻'),small('共 '+s.actor.known.length+' 条')));
    const ul=el('ul','facts');
    for(const k of s.actor.known){
      const cite=s.speaker.cited.some(x=>x.ref===k.ref);
      const source=s.source.find(x=>x.ref===k.ref);
      const origin=source.origin;
      const refs=origin.kind==='document'?'取自第 '+origin.number+' 项':
        origin.kind==='quote'?'原话在第 '+origin.turn+' 回合':'';
      const tag=el('span','ref',k.ref);
      const li=el('li',cite?'cited':'',tag,el('div','',
        group(el('strong','',k.source),small(cite?'本句引用':'可见')),
        p(k.text),small([k.time||source.observed.at,refs].filter(Boolean).join(' · '))));
      ul.append(li);
    }
    panel.append(ul);
  }else if(s.review){
    const d=s.review.disclosure;
    panel.append(title('确认前的预览'),p('接收者　'+d.recipient),p('玩家原话　'+s.review.input,'hint'));
    for(const part of d.parts)panel.append(el('blockquote','',small(part.source),p(part.text)));
    panel.append(p('此时尚未传达，也没有新增回执。','hint'));
  }else{
    const target=id==='tower'?'钟楼赴约者':'画师';
    const facts=s.observers.find(o=>o.name===target)?.known??[];
    panel.append(title(target+'的现有见闻'),p(facts.length?'本次没有请求新发言，仍可回查之前的见闻。':'尚无传给此人的公开材料。','hint'));
    for(const k of facts)panel.append(el('blockquote','',small(k.source),p(k.text)));
    if(id==='shop')panel.append(p('便笺仍在柜台。封存时只记下了以下两项。'));
    if(id==='shop')for(const part of s.history.at(-1).parts)panel.append(el('blockquote','',small(part.source),p(part.text)));
  }
  return panel;
}
function evidenceSteps(s,current){
  const events=el('div','');
  for(const evt of s.events){
    const h=s.history.find(x=>x.number===evt.number);
    const item=el('div','event',small('第 '+evt.number+' 项 · '+evt.at+' · 第 '+evt.forTurn+' 回合'),
      el('strong','',evt.action),p(evt.changes.map(([f,a,b])=>f+'　'+a+' → '+b).join('　')));
    if(h){
      item.append(p(stage[h.kind]+' · '+h.recipient,'hint'));
      for(const part of h.parts)item.append(p(part.source+'　'+part.text));
    }
    events.append(item);
  }
  const traces=current.items.slice(s.from,s.to);
  const messages=el('div','',p('下列请求覆盖从上一个验收记录到此处的模拟步骤，包含中间续写。分支按验收操作顺序排列。','hint'));
  for(const [idx,call] of traces.entries()){
    const line=label[call.task]+'　'+fmt(call.characters)+' 字符 · '+fmt(call.bytes)+' B';
    const item=details((idx+1)+'　'+line,table(['构成','字符','字节'],Object.entries(call.parts).map(([part,r])=>[part,fmt(r.characters),fmt(r.bytes)])),
      p('请求 SHA-256　'+call.request,'digest'));
    if(call.speaker)item.lastElementChild.append(title('人物消息全文'),json(call.speaker));
    if(call.call)item.lastElementChild.append(title('只读查询和返回'),json(call.call),json(JSON.parse(call.result)));
    messages.append(item);
  }
  if(s.request)messages.append(details('本次旁白用到的登记资料',json(s.request)));
  if(s.review)messages.append(details('待确认提案',json(s.review)));
  if(s.source)messages.append(details('短编号与本地来源对照',p('仅供核对。事件号和来源标识不会发给人物。','hint'),json(s.source)));
  return el('div','more',
    details('交接与行动回执　'+s.events.length+' 项',events),
    ...(s.paragraph?[details('已采用台词与模拟旁白',...(s.speaker?[p(s.speaker.name+'　“'+s.speaker.line+'”')]:[]),
      p(s.paragraph.split('<details')[0].trim(),'prose'),details('旁白原文（含模型面板）',el('pre','',s.paragraph)))]:[]),
    details('请求组成与来源　'+traces.length+' 次模拟',messages));
}
function stepView(id,i){
  const {steps,current}=data[id],s=steps[i];
  const meta='第 '+s.turn+' 回合'+(s.review?'后 · 待确认':'')+'　/　'+time(s)+'　/　'+s.variant;
  const main=el('article','step-view',small(meta),el('h2','',s.title),p(s.note,'description'));
  if(s.speaker)main.append(el('section','quote',small(s.speaker.name+'　·　已采用发言'),p('“'+s.speaker.line+'”')));
  if(id==='shop'&&i>=4){
    const paid=i===4||i===5,opened=i===5||i===7;
    const a=opened?5:4,b=opened?7:6;
    main.append(el('div','compare',active(link('已成交',go(id,a)),paid),active(link('未成交',go(id,b)),!paid),
      small('两档画师请求逐字相同')));
    const balance=['resource/till','resource/shelf','resource/margin'].map(k=>s.rows.find(r=>r.key===k));
    main.append(p(balance.map(r=>r.label+' '+r.value).join(' · '),'mobile-balance'));
  }
  main.append(el('div','columns',account(s,id),ledger(s,id)),evidenceSteps(s,current));
  main.append(el('div','row pager',i?link('← 上一项',go(id,i-1)):el('span'),
    i+1<steps.length?link('下一项 →',go(id,i+1)):link(id==='tower'?'看纸汐卡店 →':'查看反例与用量 →',id==='tower'?'shop':'audit')));
  root.append(el('div','layout',choose(id,steps,i),main));
}

function audit(){
  const main=el('article','audit',small('离线验证　/　两张普通卡'),el('h2','','反例与用量'),
    p('同一段话可以被引用，内容仍可能失实。这里分开核对原文、传达范围和结算结果。','description'),
    title('第四轮原文在第五轮回放'),
    p('校验 G1 至 G3 的本地输入与原回复，复用当时玩家原话，将回复送入第五轮模拟宿主。第五轮没有新发起 Gemini 请求。'),
    table(['原文偏差','样本内计数','位置'],[
      ['错引人物原意','1 / 2 段旁白','G1 行 23'],
      ['补写亲历','1 / 2 段旁白','G2 行 9'],
      ['擅改时间或关系','2 / 2 段旁白','G1 行 31、G2 行 25'],
      ['错误提案','0 / 1 次解释','G3 行 1'],
      ['多余澄清','1 / 1 次解释','G3 行 1']
    ]),p('计数来自指定样本的人工核对，同一段可出现多类问题。原三份回复没有主动转述场景。','hint'));
  for(const [key,name] of Object.entries(names)){
    const {replay}=data[key];
    const d=details(name+' · 历史引文与第五轮获知结果',p('模拟中采用的原话　“'+replay.adopted+'”'));
    for(const r of replay.records){
      d.lastElementChild.append(title(r.id+'　'+r.input));
      for(const {line,text} of r.excerpts)d.lastElementChild.append(el('blockquote','',small('原文第 '+line+' 行'),p(text)));
      d.lastElementChild.append(p('原回复 SHA-256　'+r.rawDigest,'digest'));
    }
    d.lastElementChild.append(p(key==='tower'?'出示后只新增签收凭据。登记仍为 16:10，余额 30 珂尔。':'旧报价转交后，画师没有获得上架经历。顾客的提问没有触发交易。'),
      details('实际发给人物的资料',json(replay.knowledge)),details('回放后的登记状态',json(replay.afterReplay)));
    main.append(d);
  }
  main.append(title('第五轮故意构造的错误'),
    p('两句假台词各自引用了存在的见闻。仅校验短编号无法识别错引，这里刻意采用错误发言，观察其后果。'),
    table(['反例','注入次数','实际结果'],[
      ['错引与无依据亲历','2 / 2 句','未生成额外见闻'],
      ['把口述当成事实','1 / 1 句','登记仍为已签收'],
      ['误提成交','1 / 1 次','取消后没有结算']
    ]));
  for(const [key,name] of Object.entries(names)){
    const {negative:n}=data[key];
    main.append(details(name+' · 错误原话与后续资料',
      el('blockquote','',small('刻意采用的错误台词'),p(n.falseLine)),
      p(n.summary),p(n.memory),p('后续人物发言　“'+n.response+'”'),
      p(key==='shop'?'经确认转交后，不实台词以引语形式出现在画师的资料中。成交与出售许可均未发生。':'赴约者曾说亲眼见过签字，系统没有据此增补亲历。','hint'),
      details('错误发言前的见闻',json(n.brief)),details('再次开口时的见闻',json(n.final)),details('读档后登记',json(n.state))));
  }
  main.append(title('同条件比较'),p('各卡从同一开局到第二回合，开启历史、自动总结与记忆。两版均有一次行动解释、一次查询续答、一次人物发言、两次旁白、两次小结和两次记忆整理。按钮确认和本地投影没有新增请求。'));
  const totals=[];
  for(const [key,name] of Object.entries(names)){
    const pack=data[key];
    for(const v of ['v4','v5']){
      const {items,characters,bytes}=pack[v];
      totals.push([name+' '+v,items.length,fmt(characters),fmt(bytes)]);
    }
  }
  main.append(table(['同一段路径','次数','字符','字节'],totals));
  for(const [key,name] of Object.entries(names)){
    const pack=data[key];
    main.append(details(name+' · 分阶段对比',table(['阶段','第四版字节','第五版字节'],
      pack.v4.items.map((c,i)=>[label[c.task],fmt(c.bytes),fmt(pack.v5.items[i].bytes)])),
      details('各阶段字符和字节构成',json({v4:pack.v4.items,v5:pack.v5.items}))));
  }
  main.append(p('按紧凑 JSON 的 messages 和可选 tools 计算 Unicode 码点及 UTF-8 字节，不含网络封装。新任务的请求数相同，输入长度可能增加。未折算 token、费用或真实生成质量。','hint'),
    title('完整分支验收'),
    table(['场景','模拟请求','字符','字节'],Object.entries(names).map(([key,name])=>{
      const {items,characters,bytes}=data[key].current;return [name,items.length,fmt(characters),fmt(bytes)];
    })),p('含多条分支及读档前后步骤，和上面的同条件比较分开统计。各步骤的请求与来源可在场景页展开。','hint'));
  root.append(main);
}
function render(){
  const match=location.hash.match(/^#(tower|shop|audit)(?:\/([1-8]))?$/);
  const id=match?.[1]||'tower';
  for(const key of ['tower','shop','audit']){
    const tab=document.getElementById('tab-'+key);
    tab.removeAttribute('aria-current');
    active(tab,key===id);
  }
  root.replaceChildren();
  if(id==='audit')audit();
  else stepView(id,match?.[2]?Number(match[2])-1:id==='shop'?5:4);
  const h=root.querySelector('h2');
  h.tabIndex=-1;
  h.focus({preventScroll:true});
  document.title=h.textContent+' · 人物如何获知';
  window.scrollTo(0,0);
}
window.addEventListener('hashchange',render);
render();
