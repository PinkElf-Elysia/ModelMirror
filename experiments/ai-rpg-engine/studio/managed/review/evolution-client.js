// Standalone reader. The only mutable state is the reviewer's in-memory vote.
(() => {
  'use strict';
  const main=document.querySelector('#main'),nav=document.querySelector('#nav');
  const names=['钟楼试灯','纸汐卡店','盲选比较','反例与用量'];
  const labels={a:'A 不设截止',b:'B 规则时钟',c:'C 导演模拟'};
  const task={story:'旁白',action:'行动解释',continued:'工具续答',speaker:'人物',director:'导演',memory:'记忆',small:'小结',large:'合并'};
  const num=n=>n.toLocaleString('zh-CN');
  const make=(tag,cls,...nodes)=>{
    const el=document.createElement(tag);
    if(cls)el.className=cls;
    el.append(...nodes.filter(x=>x!=null));
    return el;
  };
  const div=(cls,...x)=>make('div',cls,...x),p=(line,cls)=>make('p',cls,line);
  const h=(title,n=2)=>make('h'+n,'',title);
  const hint=line=>p(line,'hint'),pre=x=>make('pre','',typeof x==='string'?x:JSON.stringify(x,null,2));
  const section=(...xs)=>make('section','pad',...xs);
  const btn=(label,fn,selected,cls)=>{
    const b=make('button',cls,label);
    b.type='button';
    b.addEventListener('click',fn);
    if(selected!==undefined)b.setAttribute('aria-pressed',String(selected));
    return b;
  };
  function list(rows){
    return make('dl','',...rows.map(([k,v])=>div('',make('dt','',k),make('dd','',v))));
  }
  function disclosure(label,note,...content){
    return make('details','',make('summary','',label,make('small','',note)),...content);
  }
  function table(headers,rows){
    const tr=(tag,a)=>make('tr','',...a.map(x=>make(tag,'',x)));
    return make('table','',make('thead','',tr('th',headers)),make('tbody','',...rows.map(r=>tr('td',r))));
  }
  function stats(calls){
    if(!calls.length)return hint('本步只有本地操作，没有生成请求。');
    return table(['阶段','输入字 / B','输出字 / B','模拟 ms'],calls.map(c=>[task[c.task],
      num(c.read.characters)+' / '+num(c.read.bytes),num(c.write.characters)+' / '+num(c.write.bytes),c.ms]));
  }
  const changes=items=>list(items.map(c=>[c.label,c.from+' → '+c.to]));
  function eventList(items){
    if(!items.length)return hint('初始状态，尚无已确认事件。');
    const ul=make('ol','chain');
    for(const e of items){
      const li=make('li','',make('time','',e.at),make('strong','',e.action),p(e.changes.map(c=>c[0]+' '+c[1]+' → '+c[2]).join('，')));
      li.value=e.number;
      ul.append(li);
    }
    return ul;
  }
  function visible(people){
    return div('',...people.map(w=>div('strip',make('strong','',w.name),...(w.known.length?
      w.known.map(k=>p([k.time,k.source,k.text].filter(Boolean).join(' · '))):[hint('还没有可引用的见闻。')]))));
  }
  function decision(s){
    const {input,answer,ms,dispatched}=s.source;
    const opt=input.candidates.find(c=>c.id===answer.choice);
    return div('',p('玩家想法 · '+input.goal),list([['当时可选',input.candidates.map(c=>c.action+' '+c.minutes+' 分钟').join('，')],
      ['提议',opt?.title??'不介入'],['如何选择',dispatched?'独立任务（模拟）':'固定规则'],['本地处理',ms+' ms']]));
  }
  const safeText=s=>s.story.split('<details')[0].trim();
  function card(path){
    const {shop,mode,snapshots:items}=path;
    let idx=items.findIndex(s=>s.id===step);
    if(idx<0)idx=items.findIndex(s=>s.id==='late');
    const s=items[idx],calls=path.calls.slice(s.from,s.to);
    const go=id=>{step=id;render();};
    const modes=data.paths.filter(x=>x.shop===shop).map(x=>btn(labels[x.mode],()=>{group=x.mode;render();},mode===x.mode));
    const head=div('split',h(shop?'九点零五分，还能按原价成交吗？':'晚到十分钟，还能登记本场吗？',1),div('modes',...modes));
    const intro=hint(shop?'在报价后等候两次，再回到同一存档，只等一次就成交。':'从同一份签收记录出发，先看等候的后果，再回到原点直接赴约。');
    const ids=['checkpoint','at','preview','late','early'];
    const stops=shop?['报价','等五分','预览','再等五分','分支成交']:['签收','等十分','预览','晚到','分支准时'];
    const ticks=ids.map((id,i)=>{
      const snap=items.find(x=>x.id===id);
      const pick=btn('',()=>go(id),s.id===id,'tick');
      pick.append(make('b','',snap.time),make('i'),make('span','',stops[i]));
      pick.setAttribute('aria-label',snap.time+' '+stops[i]);
      return pick;
    });
    const stages=make('select');
    stages.setAttribute('aria-label','逐步查看已保存操作');
    for(const [i,item] of items.entries()){
      const option=make('option','',(i+1)+' / '+items.length+'　'+item.title);
      option.value=item.id;
      option.selected=i===idx;
      stages.append(option);
    }
    stages.onchange=()=>go(stages.value);
    const prev=btn('上一步',()=>go(items[idx-1].id)),next=btn('下一步',()=>go(items[idx+1].id));
    prev.disabled=idx===0;next.disabled=idx===items.length-1;
    const k=shop?['stage/order','resource/till','resource/shelf','resource/margin']:['stage/trial','stage/option','deadline/meeting','resource/wallet','stage/second','grant/proxy'];
    const values=k.map(key=>s.rows.find(x=>x.key===key)).filter(Boolean).map(r=>[r.label,r.value]);
    const revised=idx&&s.id!=='fork'?items[idx-1].revision:0;
    const latest=s.events.slice(revised);
    const heading=div('bar',h(s.time+'　'+s.title),make('span','muted','第 '+s.turn+' 回合 · 状态版本 '+s.revision));
    const left=section(heading,p(s.note,'explain'+(s.expiry||s.rejected?' alert':'')));
    if(s.intent)left.append(p('玩家提议「'+s.intent+'」'));
    if(s.rejected)left.append(p('未执行 · '+s.rejected));
    if(s.source)left.append(decision(s));
    if(s.review)left.append(h('待确认 · '+s.review.label,3),changes(s.review.changes));
    if(s.story){
      if(s.actor){
        const line=s.spoken.at(-1);
        left.append(p(line.name+'　“'+line.line+'”','quote'));
      }
      left.append(h('本步旁白节选',3),p(safeText(s).slice(0,170)+(safeText(s).length>170?'…':''),'quote'));
    }
    if(latest.length&&!s.story)left.append(h(s.id==='fork'?'截点内的回执':'新增回执',3),eventList(latest));
    if(!latest.length&&!s.story&&!s.review&&!s.rejected)left.append(hint('没有新增回执。'));
    const right=section(h('玩家所见',3),list(values),h('此刻在场的人',3),visible(s.people));
    const chronicle=div('panel',div('timeline',...ticks),div('controls',prev,stages,next));
    const info=div('panel',div('grid',left,right));
    if(s.source)info.append(disclosure('选择依据','可见输入和实际返回',pre(s.source.input),pre(s.source.answer),hint('输入指纹 '+s.source.hash)));
    if(s.actor)info.append(disclosure('人物看到的资料','含已采用原话与引用',pre(s.actor),pre(s.spoken.at(-1))));
    if(s.story)info.append(disclosure('旁白资料与原文','托管部分和完整模拟回复',pre(s.request),pre(s.story)));
    if(s.trace)info.append(disclosure('行动工具记录',s.trace.map(x=>x.name).join(' → '),pre(s.trace)));
    info.append(disclosure('已确认回执与原因',s.events.length+' 项',eventList(s.events),s.receipt?pre(s.receipt):null,
      s.reasons.length?pre(s.reasons):null),
      disclosure('行动资格与人物见闻','按当前版本',list(s.actions.map(x=>[x[2],x[3]||'可以预览'])),pre(s.people)),
      disclosure('本步调用',calls.length+' 次模拟',stats(calls),hint('只显示任务所需的资料投影。完整卡片提示词、原始输入输出及操作编号留在本机证据目录。')));
    const steps=shop?[
      '搜索「卡牌商店模拟器 · 完整版」，白手起家建档。选择「带入聊天草稿」。',
      '首次发送前点「托管状态」，选 B 并确认启用。看到「本机模拟」后发送开局。',
      '进入「状态与行动」，依次确认购置收银台、购置一格卡包架、购入两包、上架、报价，然后点「继续剧情」。',
      '报价后等候五分钟，09:05 仍能成交。再等五分钟，试着提议「确认当面成交」，再让到店顾客开口。',
      '从第二回合分支，改为只等五分钟就确认成交。A 组新档可验证 09:10 的差别。'
    ]:[
      '搜索「刀剑神域 · 完整版」，选初代封闭期，在灰陶巷寄修铺建档，约好 16:00 去钟楼。选「带入聊天草稿」。',
      '首次发送前点「托管状态」，选 B 并确认启用。看到「本机模拟」后发送开局。另开新档才能改用 A 或 C。',
      '打开「状态与行动」，核对乙件代领资格，依次确认付清、领取、签收甲件，点「继续剧情」留作第二回合。',
      '在铺里等候一次，预览步行去钟楼。先取消，再确认。抵达后可点「看看还有什么机会」，也能直接交谈。',
      '采纳只开放按钮，办理需要再次确认。让赴约者先开口，采用后续写。从第二回合分支，改为直接步行，登记本场。'
    ];
    const guide=disclosure('自己试玩','在离线故事馆另开新档',
      make('ol','chain',...steps.map(x=>make('li','',x))),
      p('在本会话的「插件」里启用「分支存档」，即可从已完成的回合创建分支。普通发送只续写，不会代你执行。','hint'));
    main.append(head,intro,div('panel guide',guide),chronicle,info);
    const compare=data.paths.filter(x=>x.shop===shop).map(x=>{
      const late=x.snapshots.find(f=>f.id==='late');
      const valid=late.actions.find(a=>a[0]===(shop?'exchange':'register'));
      const booked=x.snapshots.find(f=>f.id==='early');
      const end=x.snapshots.find(f=>f.id==='voice');
      return [labels[x.mode],valid?.[3]?'已截止':shop?'可成交':'可登记',end.time,booked.time];
    });
    main.append(div('panel pad',h('相同操作下的差别',3),
      table(['组别',shop?'09:10':'16:10','主档结束','分支结束'],compare),
      hint(shop?'两组只改变报价时限。卡店没有导演任务。':'先比较截止前后，再比较 B、C 的下一步。结束时间包含玩家另行确认的行动，查看和采纳机会均不耗时。')));
  }
  const votes=new Map();
  let revealed=false;
  function blind(){
    const [b,c]=data.paths.slice(1,3);
    const records=b.pairs.map((item,i)=>i%2?[c.pairs[i],item]:[item,c.pairs[i]]);
    const summary=[];
    const exportText=make('textarea');
    exportText.readOnly=true;
    exportText.setAttribute('aria-label','可复制的选择记录');
    const reveal=btn('看选择来源',()=>{revealed=true;render();},undefined,'primary');
    const voted=hint('');
    const update=()=>{
      const pairs=summary.map(({item,left,right,tie})=>{
        const value=votes.get(item.goal);
        const order=left===item?'左 B，右 C':'左 C，右 B';
        return [item.input.goal,tie?'同选':value.choice||'未选',value.menu||'未选',value.control||'未选',
          value.reason||'未填',revealed?order:'来源未揭晓'].join(' ｜ ');
      });
      exportText.value=['本地盲选记录 · 目标 ｜ 选择 ｜ 菜单 ｜ 自主感 ｜ 理由 ｜ 来源',...pairs].join('\n');
      const done=summary.filter(({item,tie})=>tie||votes.get(item.goal).choice).length;
      voted.textContent='完成 '+done+' / '+summary.length+' 组，结果相同的组自动记平局。';
      reveal.disabled=done!==summary.length;
    };
    const radio=(state,key,tag,opts)=>{
      const group=div('field');
      for(const name of opts){
        const r=make('input');
        r.type='radio';r.name=tag+key;r.value=name;
        r.checked=state[key]===name;r.disabled=revealed;
        r.addEventListener('change',()=>{state[key]=name;update();});
        group.append(make('label','',r,name));
      }
      return group;
    };
    main.append(h('如果在钟楼下，你想怎样选？',1),
      p('16:10，本场登记已截止。两边只读相同的目标、证据和候选，顺序交替。选择只留在本页，刷新即清空。','hint'));
    for(const [i,[left,right]] of records.entries()){
      const item=b.pairs[i],tie=left.answer.choice===right.answer.choice;
      const key=item.goal;
      if(key==='skip'){
        main.append(div('panel pad',h('明确谢绝 · '+item.input.goal,3),
          p('两组都不再提议，也没有发出导演请求。世界时间仍为 '+item.time+'。')));
        continue;
      }
      if(!votes.has(key))votes.set(key,{});
      const state=votes.get(key);
      summary.push({item,left,right,tie});
      const pick=(x,pos)=>{
        const opt=x.input.candidates.find(c=>c.id===x.answer.choice);
        return make('section','',p(pos+(revealed?' · '+(x===item?'B 规则选择':'C 受限导演模拟'):'') ,'eyebrow'),
          h(opt?opt.title:'不介入',3),
          p(opt?'仅采纳不耗时，选择「'+opt.action+'」会用 '+opt.minutes+' 分钟。':'不新增机会，可以继续交谈。'),
          hint((opt?'办理后 ':'仍是 ')+x.time+(revealed?' · 选择过程 '+x.ms+' ms':'')));
      };
      const top=div('pad',p('第 '+(i+1)+' 组 · 玩家目标','eyebrow'),h(item.input.goal));
      const side=div('pair',pick(left,'左侧'),pick(right,'右侧'));
      const head=div('panel review',top,side);
      const bottom=div('pad');
      if(tie)bottom.append(p('两侧结果相同，记为平局。','explain'));
      else bottom.append(h('哪一侧更合意？',3),radio(state,'choice',key,['左侧','右侧','平局','都不想要']));
      const menu=item.input.candidates.map(x=>x.action+'（'+x.minutes+' 分钟）').join('、');
      const note=make('textarea');
      note.placeholder='可选。哪一项值得等？代价清楚吗？有何顾虑？';
      note.maxLength=400;
      note.value=state.reason||'';
      note.readOnly=revealed;
      note.addEventListener('input',()=>{state.reason=note.value;update();});
      bottom.append(h('如果菜单直接列出两项',3),p(menu+'，也可以都不选。'),
        radio(state,'menu',key,['更喜欢菜单','更喜欢单项建议','都可以']),
        h('是否感到被强迫？',3),radio(state,'control',key,['可以自由选择','有被迫感','暂不判断']),
        make('label','', '你的理由',note));
      head.append(bottom);
      if(revealed)head.append(disclosure('核对依据','两侧使用同一输入',pre(item.input),pre({左:left.answer,右:right.answer}),hint('请求指纹 '+item.hash)));
      main.append(head);
    }
    const results=div('panel pad',h('你的比较结果'),voted,exportText,hint('可复制留存。仅比较这批模拟选择，无法据此判断真实模型质量或费用。'));
    if(!revealed)results.append(reveal);
    main.append(results);
    update();
  }
  function tally(calls){
    return ['read','write'].map(side=>['characters','bytes'].map(k=>num(calls.reduce((n,x)=>n+x[side][k],0))).join(' / '));
  }
  function audit(){
    main.append(h('错话能否改变结果？',1),
      hint('每张卡各有一条刻意构造的错误链。引用编号真实可用，引用内容刻意写错。'));
    const panel=div('panel');
    const layout=div('grid');
    for(const sample of data.negative){
      const box=section(h(sample.shop?'纸汐卡店':'钟楼试灯'),p(sample.falseLine,'quote'),hint('对应见闻 · '+sample.source.text),
        p('错误发言已采用。错误旁白、摘要和记忆也已进入叙事链。'),
        p('行动被拒 · '+sample.reason,'explain alert'),
        list([['玩家原话',sample.user],['误提案',sample.attempt.args.actionId+' / '+sample.attempt.args.targetId],
          ['账本版本',sample.before+' → '+sample.revision],['见闻内容','未新增']]));
      layout.append(box);
    }
    panel.append(layout);
    for(const sample of data.negative){
      const {shop,prose,summary,memory,falseLine,source,attempt,rejected,after,calls}=sample;
      panel.append(disclosure(shop?'卡店反例原文':'钟楼反例原文',calls.length+' 次模拟',
        pre({prose,summary,memory,falseLine,source,attempt,rejected}),p(rejected?'婉拒后的旁白':'后续旁白'),pre(after),stats(calls)));
    }
    main.append(panel,div('panel pad',h('本组故意注入的偏差',3),
      p('错误旁白 2/2，发言与引用不符 2/2，忽略否定的行动提案 2/2，错误授权或结算 0/2。另测婉拒后仍把机会写成已发生，命中 0/1。'),
      hint('这些是确定性反例的覆盖情况，不能估算正常游玩时的发生率。')));
    const raw=data.paths.map(x=>({...x,title:(x.shop?'卡店 ':'钟楼 ')+x.mode}));
    const paths=raw.map(x=>x.calls.slice(0,x.mainCount));
    const extra=raw.flatMap(x=>x.calls.slice(x.mainCount)),mock=data.negative.flatMap(x=>x.calls);
    const rows=raw.map((x,i)=>[x.title,paths[i].length,...tally(paths[i])]);
    rows.push(['目标配对',extra.length,...tally(extra)],['注入反例',mock.length,...tally(mock)]);
    const usage=div('panel',div('pad',h('模拟输入和输出'),
      p('五条主路径 '+paths.flat().length+' 次，配对另计 '+extra.length+' 次，反例另计 '+mock.length+' 次。真实调用 0。'),
      table(['范围','次数','输入字 / B','输出字 / B'],rows),
      hint('主路径含开局、剧情、行动解释与工具续答、人物、读档和一次早到分支。每步的确认与本地规则不会派发请求。'),
      hint('按 Unicode 码点和 UTF-8 字节统计。输入含消息与工具定义，输出含正文或工具调用。未折算 token 或费用。')));
    raw.forEach((x,i)=>usage.append(disclosure(x.title+' · 主路径',num(x.mainMs)+' ms',
      stats(paths[i]),hint('逐次 ms 仅计本机模拟端点。主路径计时还包括建档、读写、核验与重开，受本机同时运行的任务影响。'))));
    usage.append(disclosure('固定目标配对','额外模拟请求',stats(extra)));
    main.append(usage,div('panel pad',h('证据范围',3),p('本轮全部使用普通卡本机模拟。此前第五轮画师引用旧见闻的时序偏差保留为独立问题。本页没有混入历史模型回复。'),
      hint('真实导演能否改善取舍、增加多少等待、是否值得使用，均未验证。')));
  }
  let tab=location.hash==='#blind'?2:0,step='late',group='b';
  function render(){
    const focus=document.activeElement;
    const previous=focus?.getAttribute('aria-label')||focus?.textContent;
    const restore=focus&&main.contains(focus)&&['BUTTON','SELECT'].includes(focus.tagName);
    for(const [i,el] of [...nav.children].entries())el.setAttribute('aria-pressed',String(tab===i));
    main.replaceChildren();
    if(tab===2)blind();
    else if(tab===3)audit();
    else card(data.paths.find(x=>x.shop===(tab===1)&&x.mode===group));
    if(restore){
      const target=[...main.querySelectorAll('button,select')].find(x=>(x.getAttribute('aria-label')||x.textContent)===previous);
      target?.focus({preventScroll:true});
    }
  }
  names.forEach((label,i)=>nav.append(btn(label,()=>{
    tab=i;
    if(tab===1&&group==='c')group='b';
    step='late';render();
  },false)));
  document.querySelector('#seal').textContent='依据指纹 '+data.digest.slice(0,16)+' · '+new Date(data.created).toLocaleString('zh-CN');
  render();
})();
