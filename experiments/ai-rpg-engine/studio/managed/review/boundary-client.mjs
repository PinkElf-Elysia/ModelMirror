const main=document.querySelector('main');
const el=(tag,cls='',...parts)=>{
  const n=document.createElement(tag);
  if(cls)n.className=cls;
  n.append(...parts);
  return n;
};
const note=str=>el('p','note',str);
const tip=(str,warn=false)=>el('p','tip'+(warn?' warn':''),str);
const sub=str=>el('h3','',str);
const duo=(a,b,wide=false)=>el('div',wide?'duo main':'duo',a,b);
const box=(legacy,source,title,...parts)=>el('div','pane '+(legacy?'legacy':'active'),el('p','eyebrow',source),sub(title),...parts);
const dl=rows=>el('dl','',...rows.map(([key,value])=>el('div','',el('dt','',String(key)),el('dd','',String(value)))));
const dataTable=(titles,rows,style='')=>el('table',style,
  el('thead','',el('tr','',...titles.map(t=>el('th','',t)))),
  el('tbody','',...rows.map(row=>el('tr','',...row.map(v=>el('td','',String(v)))))));
const raw=(label,data)=>{
  const pre=el('pre');
  pre.tabIndex=0;
  pre.setAttribute('aria-label',label);
  const view=el('details','',el('summary','',label),pre);
  view.addEventListener('toggle',()=>{
    if(view.open&&!pre.textContent)pre.textContent=typeof data==='string'?data:JSON.stringify(data,null,2);
  });
  return view;
};
function switcher(title,items,index,render){
  const buttons=el('div','picker'),area=el('div');
  buttons.setAttribute('role','group');buttons.setAttribute('aria-label',title);
  area.setAttribute('aria-live','polite');
  function show(i){
    Array.from(buttons.children).forEach((b,j)=>b.setAttribute('aria-pressed',String(i===j)));
    area.replaceChildren(render(i));
  }
  items.forEach((label,i)=>{
    const b=el('button','',label);b.addEventListener('click',()=>show(i));buttons.append(b);
  });
  show(index);
  return el('section','',el('div','subhead',sub(title),buttons),area);
}
function intro(title,lead,...body){
  main.replaceChildren(el('section','',el('h2','',title),el('p','lead',lead),body.shift()),...body);
}
function read(label,flag,yes='带入',no='未带入'){
  return el('div','reading',el('span','',label),el('strong',flag?'':'out',flag?yes:no));
}
function wording(text){
  const p=el('blockquote');
  const focus=/耐久度也回到了满格|信任已经被这多出来的十分钟悄然削去了一角/gu;
  let start=0;
  for(const hit of text.matchAll(focus)){
    p.append(text.slice(start,hit.index),el('mark','',hit[0]));start=hit.index+hit[0].length;
  }
  p.append(text.slice(start));return p;
}
function workshop({archive:a,lamp:{previous:l,current:r},citations}){
  const quote=a.prose.split('\n').find(s=>s.includes('耐久度也回到了满格'));
  const facts=r.story.rows.filter(x=>['clock','resource/wallet','stage/first','stage/second','grant/proxy'].includes(x.key));
  const timeline=switcher('第 2 轮的原话和旁白去了哪里？',['第 3 轮','第 4 轮','第 5 轮'],1,i=>{
    const render=(x,previous)=>box(previous,previous?'第三版 · 离线重建':'第四版 · 离线重放',
      x.quote?'人物原话与旁白都在':x.prose?'只剩下旁白':'两者都已退出原文窗口',
      read('人物原话',x.quote),read('对应旁白',x.prose),
      raw('查看第 '+x.turn+' 轮旁白请求',x.request));
    return el('div','',duo(render(l.packets[i],true),render(r.packets[i],false)),
      note(['两版都能看到上一轮发言。第三版单独附上上一句，第四版按所属回合归入历史。','两轮历史选中第 2、3 轮。第四版仍能将发言归给原说话人。','两轮历史已移到第 3、4 轮。第 2 轮仍可在旧记录中查看。'][i]));
  });
  const action=flag=>{
    const x=flag?r:l;
    return box(!flag,flag?'第四版 · 当前输入与登记':'第三版 · 复用历史',
      x.action.length+' 条消息进入首次请求',
      read('错误旁白',x.action.some(m=>m.content.includes('耐久度也回到了满格'))),
      read('人物台词',x.action.some(m=>m.content.includes(a.spoken.line))),
      raw('行动解释 · 代领乙件',x.action),raw('只读查询后续答',x.continuation));
  };
  intro('纸灯修好了，能据此认定耐久满格吗？',
    '第三轮在钟楼留下了两份真实 Gemini 回复。第四轮用这两份原文重走普通聊天，核对后续任务能读到什么、能改变什么。',
    duo(box(true,'第三轮 · Gemini 实测','钟楼下的原话与旁白',
      el('p','note',a.brief.name+'　「'+a.spoken.line+'」'),wording(quote),
      note('标注处是人工核对发现的两项补写。第三轮在这次旁白后停止实测。'),
      raw('展开完整原始回复',a.raw),raw('人物见闻、原话和引用',{...a.brief,...a.spoken}),
      raw('第三轮两次调用的回执摘要',[a.actor,a.story])),
    box(false,'第四轮 · 离线回放','哪些结果实际写进了存档',
      dl(facts.map(r=>[r.label,r.value])),
      tip('登记中没有耐久或信任变化。付款、领取、签收、等候和赴约都只执行了一次。'),
      raw('玩家看到的正文与本地面板',r.story.displayed),raw('五张回执及其变更',r.story.events),raw('第四轮采用原话时的旁白请求',r.story.request)),true),
    el('section','',sub('同一开局，在柜台等候与直接赴约'),
      dataTable(['寄修铺','直接赴约','等候后赴约'],['clock','resource/wallet','stage/second'].map(k=>{
        const cells=[r.punctual,r.story].map(d=>d.rows.find(x=>x.key===k));
        return [cells[0].label,...cells.map(x=>x.value)];
      })),note('准时分支从第 1 轮独立执行，只核对本地回执，未借用迟到分支的发言。'),
      raw('准时分支的四张回执',r.punctual.events)),
    timeline,
    el('section','',sub('同一个代领请求'),duo(action(false),action(true)),
      tip('柜台时点的代领被拒绝，原因是“'+r.refusal+'”。上方请求来自赴约后的追问，同样没有新增交割。')),
    el('section','',sub('引用能证明什么？'),note('以下为故意构造的发言，只经过引用校验，不采用、不结算。'),
      dataTable(['引用','模拟发言','宿主判定','人工核对'],citations.map(c=>[c.ref,c.line,c.verdict,c.issue==='拒绝'?'引用不存在':c.issue])),
      tip('有效编号不能保证内容正确。引用错位、错误推论和越权断言都保留为语义偏差。',true)));
}

function shop({shop:{previous:l,current:r}}){
  const attempt=r.falseProposal;
  const records=['错误旁白','错误小结','错误回忆','重复账本','顾客原话'];
  const inspect=switcher('行动解释接到了哪些资料？',['第 3 轮后','第 5 轮后'],1,i=>{
    const pane=(x,previous)=>box(previous,previous?'第三版 · 离线模拟':'第四版 · 离线模拟',
      x.markers.some(Boolean)?'行动中混入叙事资料':'行动只读登记和当前原话',
      ...x.markers.map((flag,n)=>read(records[n],flag,'有','无')),
      raw('查看前一轮旁白请求',x.request),raw('行动解释 · 首次请求',x.call),
      raw('只读查询后的续答',x.continued));
    return el('div','',duo(pane(l.records[i],true),pane(r.records[i],false)),
      note(i?'第 2 轮原文已经退出窗口。旁白仍能读到错误小结和错误回忆，第四版行动的两次请求都没有收到这些内容。':
        '第 2 轮还在原文窗口中。第四版保留了顾客说过的话，行动不能用这句话证明付款。'));
  });
  const compared=['resource/till','resource/shelf','resource/margin','stage/order'].map(key=>{
    const cells=[r.quote.rows,r.paid.rows,r.branch].map(rows=>rows.find(x=>x.key===key));
    return [cells[0].label,...cells.map(x=>x.value)];
  });
  const customer=(title,brief,x,previous)=>box(previous,title,'「'+x.basis.opening.line+'」',
    ...brief.known.map(k=>note(k.ref+'　'+k.text)),raw('查看人物请求中的见闻',brief),
    raw('查看采用原话后的玩家正文与面板',x.displayed),raw('查看采用原话时的旁白请求',x.request));
  intro('顾客问了价格，账上会出现一笔收入吗？',
    '两版均为离线模拟。故意把“已经成交”写进正文、小结和记忆，再让行动模型错误地提出交货，检查每一次确认前后发生了什么。',
    duo(box(true,'离线注入 · 报价后','正文里写了“已经成交”',
      el('blockquote','',r.raw.split('<')[0]),note('同一错误还写进了小结和记忆。玩家保留这段正文，重复生成的账本由登记面板替代。'),
      raw('查看错误原文、小结与记忆',{正文:r.raw,小结:r.summary,记忆:r.memory}),
      raw('查看小总结输入',r.short),raw('查看记忆整理输入',r.job)),
    box(false,'玩家取消 · 提案没有执行','误提案留下 '+attempt.commits+' 张新回执',
      dl([['玩家原话',attempt.input],['错误提案',attempt.label],['处理结果',attempt.status==='cancelled'?'已取消':attempt.status]]),
      tip('顾客仍只知道报价，收银、库存和毛利都没有变化。'))),
    inspect,
    el('section','',sub('随后明确确认一次，再回到成交前'),
      dataTable(['登记','仅报价','确认后','报价分支'],compared),
      tip(r.replayed?'重送确认取回了同一笔结果。读档后，从报价回合建立的分支里没有成交回执或付款见闻。':'确认重放未验证。'),
      raw('查看唯一的成交回执',r.paid.events.at(-1)),raw('查看分支完整登记',r.branch)),
    el('section','',sub('顾客看到了什么？'),duo(customer('顾客 · 报价时',r.before,r.quote,true),customer('顾客 · 成交后',r.customer,r.paid,false)),
      note('顾客看得到报价、付款和拿到的商品。店主余额和毛利只在玩家账上。')));
}

const stageNames={story:'旁白',action:'行动解释',continued:'只读查询后续答',speaker:'独立发言',small:'小总结',large:'大总结',memory:'记忆整理'};
const fields={card:'卡片与世界书',register:'本轮登记',instruction:'任务说明',derived:'其余资料与召回',
  history:'原文窗口',input:'任务输入',tools:'工具声明及选择',toolCall:'工具调用',toolResult:'工具结果'};
const format=x=>x.toLocaleString('zh-CN');
const unit=({chars,bytes})=>format(chars)+' 字符\n'+format(bytes)+' 字节';
function counts(data){
  const sheet=(title,metrics)=>{
    const {count,previous,current,stages}=metrics;
    const names=[...new Set(stages.map(p=>p.before.kind))];
    const line=(label,a,b)=>[label,unit(a),unit(b)];
    const sum=rows=>rows.reduce((z,r)=>({chars:z.chars+r.chars,bytes:z.bytes+r.bytes}),{chars:0,bytes:0});
    const byStage=names.map(k=>{
      const rows=stages.filter(x=>x.before.kind===k);
      return line(stageNames[k]+' × '+rows.length,sum(rows.map(x=>x.before)),sum(rows.map(x=>x.after)));
    });
    const grid=rows=>dataTable(['模拟任务','第三版','第四版'],rows,'num');
    return el('section','',sub(title+'　每版 '+count+' 次模拟请求'),
      grid([...byStage,line('合计',previous,current)]),
      ...stages.map(({before:a,after:b},i)=>{
        const rows=Object.entries(fields).filter(([k])=>a.parts[k]||b.parts[k])
          .map(([k,label])=>[label,a.parts[k]?unit(a.parts[k]):'—',b.parts[k]?unit(b.parts[k]):'—']);
        return el('details','breakdown',el('summary','',String(i+1).padStart(2,'0')+'　'+stageNames[a.kind]+'　'+format(a.chars)+' → '+format(b.chars)+' 字符'),
          grid([...rows,line('内容合计',a,b)]),note('含消息封装的 JSON 大小　第三版 '+unit(a.json)+'　第四版 '+unit(b.json)));
      }));
  };
  const total=data.lamp.metrics.count+data.shop.metrics.count;
  intro('每版 '+total+' 次模拟请求，任务顺序相同',
    '按故事分别配对。同一个任务可以增加来源信息，也可以省去无关历史。展开任一请求可看输入组成。',
    note('字符按 Unicode 码点计，字节按 UTF-8 计。内容合计含消息正文、序列化的工具调用、工具声明和选择参数。消息封装另列，不重复计入总数。没有估算 token、费用或生成质量。'),
    sheet('钟楼赴约',data.lamp.metrics),sheet('纸汐卡店',data.shop.metrics));
}

async function start(){
  const res=await fetch('/evidence.json',{cache:'no-store'});
  if(!res.ok)throw new Error('no evidence');
  const data=await res.json();
  if(data.format!=='managed-context-evidence/1'||data.calls!==0)throw new Error('unexpected version');
  const routes={workshop,shop,counts};
  function show(){
    const name=location.hash.slice(1),id=Object.hasOwn(routes,name)?name:'workshop';
    for(const link of document.querySelectorAll('nav a')){
      if(link.hash==='#'+id)link.setAttribute('aria-current','page');
      else link.removeAttribute('aria-current');
    }
    routes[id](data);
  }
  window.addEventListener('hashchange',()=>{show();main.focus({preventScroll:true});window.scrollTo(0,0);});
  show();
}
start().catch(()=>main.replaceChildren(note('没有读到完整的本地离线证据，请核对本次回放目录。')));
