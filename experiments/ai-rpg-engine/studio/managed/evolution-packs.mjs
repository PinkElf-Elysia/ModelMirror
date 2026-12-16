// R6 fixture data only. The engine has no card, role, item or amount switches.
// These window definitions and extra choices do not change the imported works.
const at=(id,is,reason)=>({kind:'stage',id,is,reason});
const stage=(id,to)=>({kind:'stage',id,to});
const spend=minutes=>({kind:'advance',minutes});
const step=(actionId,targetId,label,requires,effects)=>({actionId,targetId,label,requires,effects});

const square=at('location','square','请先到钟楼');
const ready=[square,at('first','signed','先在柜台签收甲件'),
  {kind:'holder',id:'first',is:'player',reason:'需随身带着甲件'}];
const trial={
  stage:'trial',open:'open',closed:'expired',label:'本场登记截止',at:960
};
const alternatives=[
  {id:'desk',label:'临时开放自查桌',use:'自行查灯',minutes:5,done:'checked',
    intent:'今天就想自己看一眼',preview:'已开放自查桌',result:'已自行查灯',
    seen:'看到自查桌临时开放。',finished:'看见来人自己检查了纸灯。'},
  {id:'slot',label:'开放下场补登',use:'登记下场',minutes:10,done:'booked',
    intent:'想要正式名额',preview:'下场可以补登',result:'下场已登记',
    seen:'看到下场的补登窗口开了。',finished:'看到来人登记了下一场。'}
];
const offer={
  trigger:'travel/meeting',stage:'option',scene:'钟楼下 · 已错过本场试灯登记',
  candidates:alternatives.map(x=>({id:x.id,activate:'open/'+x.id,use:'take/'+x.id})),
  goals:[{id:'any',label:'没有偏好'},...alternatives.map(x=>({id:x.id,label:x.intent,prefer:x.id})),
    {id:'balance',label:'想正式登记，又想尽快离开'},{id:'skip',label:'不想绕路，直接继续',decline:true}]
};

function tower(p,mode){
  const timed=mode!=='a';
  const actions=[...p.actions,step('register','trial','登记本场试灯',[...ready,
    at('trial','open','本场已截止或已登记')],[stage('trial','registered')])];
  const stages={...p.stages,trial:{label:'本场试灯',initial:'open',
    values:{open:'可登记',registered:'本场已登记',expired:'已截止 · 未登记'}}};
  if(timed){
    stages.option={label:'后续安排',initial:'idle',values:{idle:'暂无'}};
    for(const x of alternatives){
      Object.assign(stages.option.values,{[x.id]:x.preview,[x.done]:x.result});
      actions.push({...step('open',x.id,x.label,[...ready,at('trial','expired','本场尚未截止'),
        at('option','idle','已有后续安排')],[stage('option',x.id)]),reserved:true});
      actions.unshift({...step('take',x.id,x.use,[...ready,at('option',x.id,'这项机会尚未开放')],
        [stage('option',x.done),spend(x.minutes)]),afterOffer:true});
    }
  }
  return {...p,stages,actions,...(timed?{window:trial,offer}:{}),mode,version:'3'};
}

const shopWindow={stage:'order',open:'quoted',closed:'expired',at:545,label:'本单报价截止'};
function store(p,mode){
  const stages={...p.stages,order:{...p.stages.order,values:{...p.stages.order.values,expired:'报价失效 · 未成交'}}};
  const actions=p.actions.map(a=>a.actionId==='exchange'
    ?{...a,requires:a.requires.map(c=>c.id==='order'?{...c,reason:'需要仍在有效期内的报价'}:c)}:a);
  actions.push(step('wait','quote','报价后等候 5 分钟',[at('order','quoted','仅在有效报价后可等候')],[spend(5)]));
  return {...p,stages,actions,...(mode==='a'?{}:{window:shopWindow}),mode,version:'3'};
}

const fixtures=new Map([
  ['workshop',{build:tower,subject:'钟楼试灯',limit:'本场试灯接受登记至 16:00，含整点。即使错过，仍可赴约和交谈。',
    hint:'试写「登记本场试灯」。迟到且已签收甲件时，可以查看一次后续机会。',
    examples:[['register','trial',/^(?:我要|我)?登记本场试灯$/u],['take','desk',/^(?:我)?自行查灯$/u],
      ['take','slot',/^(?:我)?登记下场$/u]],
    role:'contact',focus:['trial','option'],facts:[
      {after:'register/trial',text:'看到来人登记了本场试灯。',timed:true},
      ...alternatives.flatMap(x=>[{after:'open/'+x.id,text:x.seen,timed:true},{after:'take/'+x.id,text:x.finished,timed:true}])]}],
  ['card-store',{build:store,subject:'纸汐卡店',limit:'本单报价保留至 09:05，含当刻。报价后可等候 5 分钟。',
    hint:'试写「等候五分钟」或「确认当面成交」。报价失效后仍能交谈、交接已有便笺。',
    examples:[['wait','quote',/^(?:我)?(?:再)?等候(?:五|5)分钟$/u],['exchange','packs',/^确认当面成交$/u]],
    role:'customer',focus:[],facts:[{after:'wait/quote',expiry:true,timed:true,text:'在柜台前看到本单报价到期。'}]}]
]);

export function evolutionPack(pack){
  const p=pack.presets[0],extra=fixtures.get(p.rules.id);
  if(!extra)return null;
  const modes=extra.build===tower?['b','c','a']:['b','a'];
  const labels={a:'A · 不设截止',b:'B · 规则时钟',c:'C · 时钟与受限导演（模拟）'};
  const presets=modes.map(mode=>{
    const rules=extra.build(p.rules,mode);
    const active=new Set(rules.actions.map(a=>a.actionId+'/'+a.targetId));
    const observers=pack.perspective.observers.map(o=>o.id!==extra.role?o:{...o,
      when:extra.build===store?[...o.when,'expired']:o.when,
      facts:[...o.facts,...extra.facts.filter(f=>active.has(f.after))]});
    const perspective={...pack.perspective,observers,focus:[...pack.perspective.focus,
      ...extra.focus.filter(s=>Object.hasOwn(rules.stages,s))]};
    return {id:p.id+'-'+mode,label:labels[mode],rules,perspective,mode,
      description:mode==='a'?'本组行动照常耗时，不关闭登记或报价。':extra.limit};
  });
  return {...pack,presets,name:extra.subject+' · 时间与选择',examples:[...pack.examples,...extra.examples],
    trialNote:pack.trialNote+' 下列时限为本次试验条件。',simulationHint:extra.hint};
}
