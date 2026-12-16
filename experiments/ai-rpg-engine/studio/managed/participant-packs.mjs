// Two independent copies per visit. This module owns the setting, prices,
// visible facts and fixed policies. A decision task never sees the policy.
const visits=[
  {id:'one',label:'来访一',goal:'先看包装再决定，确认包装完好就想买一包。',first:'inspect',second:'accept'},
  {id:'two',label:'来访二',goal:'赶时间，想尽快按标价买一包。',first:'accept',second:'accept'},
  {id:'three',label:'来访三',goal:'今天只了解行情，不准备购买。',first:'decline',second:'decline'},
  {id:'four',label:'来访四',goal:'想核对包装，也不愿久等，看看还剩多少时间。',first:'inspect',second:'decline'}
];
const shown='看到店主展示了完好、未拆封的外包装。';
const sold='当面付了 25 元，收到一包商品。';
const label={accept:'愿按本次报价买一包，尚未付款',inspect:'想先看看外包装',decline:'这次不买'};
const note='展示外包装用时 5 分钟，不拆封、不收款。顾客同意后仍由你确认交易。';
const has=(id,is,reason)=>({kind:'stage',id,is,reason});
// This holdout replaces only the fourth pair in a private review archive.
// Keep the fixed policy and all economic and observation rules identical.
const holdout={...visits[3],id:'new',label:'留出样本',
  goal:'这包是送给同伴的，我很在意外包装。九点零五分我们就要出发，最好别让同行的人等我。'};
export function participantPack(pack,reviewHoldout=false){
  const base=pack.presets.find(p=>p.mode==='b');
  // The clock tower remains a control without a participant or a director.
  if(base.rules.id!=='card-store')return {...pack,presets:pack.presets.filter(p=>p.mode!=='c')};
  const stages={...base.rules.stages,wrap:{label:'外包装',initial:'untouched',values:{untouched:'未展示',shown:'已展示 · 未拆封'}}};
  const actions=base.rules.actions.map(a=>a.actionId==='exchange'?{...a,label:'当面收款 25 元并交出一包'}:a);
  actions.push({actionId:'inspect',targetId:'packs',label:'展示外包装',
    requires:[has('order','quoted','需要有效报价'),has('wrap','untouched','已展示过外包装'),
      {kind:'stock',id:'shelf',min:1,reason:'架上无货'}],
    effects:[{kind:'stage',id:'wrap',to:'shown'},{kind:'advance',minutes:5}]});
  const observers=base.perspective.observers.map(o=>o.id!=='customer'?o:{...o,facts:[
    ...o.facts,{after:'inspect/packs',text:shown,timed:true},
    {after:'inspect/packs',expiry:true,timed:true,text:'在柜台前看到本单报价到期。'}
  ]});
  const presets=(reviewHoldout?[...visits.slice(0,3),holdout]:visits).flatMap(v=>['fixed','task'].map(mode=>{
    const participant={actor:'customer',offer:'quote/packs',inspect:'inspect/packs',exchange:'exchange/packs',
      mode,goal:v.goal,subject:'标准散包一包 · 25 元',ask:'问问顾客',labels:label,first:v.first,second:v.second};
    return {...base,visit:v.label,id:v.id+'-'+mode,label:v.label+' · '+(mode==='task'?'独立人物（模拟）':'固定回应'),
      description:base.description+' '+note,perspective:{...base.perspective,observers},
      rules:{...base.rules,version:'4',participant,stages,actions}};
  }));
  return {...pack,name:'纸汐卡店 · 柜台前的决定',presets,
    describeDecision(scene,story){
      const decision=scene.values.find(([k])=>k==='到店顾客的决定')?.[1];
      const lead={
        [label.accept]:'顾客点了点头，目光落在柜台上。钱还没有递过来。',
        [label.decline]:'顾客把手从柜台边收回，向你摇了摇头。这一单就停在报价这一步。',
        [label.inspect]:'顾客指了指封边，想看清外包装。你还没把散包拿过来。',
        '已经看过，可以再问一次。':'你把散包翻了个面，让光落在封边上。包装完好，顾客还没作最后的决定。',
        '双方已确认并办理。':'你收好钱，把一包未拆封的散包交到顾客手中。'
      }[decision];
      return lead?lead+'\n\n'+story:story;
    },
    trialNote:'白手起家，先装收银台和卡包架，再进货、上架、报价。每次来访有两种离线对照，店主不能替顾客作答。',
    simulationHint:'报价后点「问问顾客」。也可提议「展示外包装」或「按刚才的报价卖给他一包」。',
    examples:[...pack.examples,['inspect','packs',/^展示外包装$/u],['exchange','packs',/^按刚才的报价卖给他一包$/u]]};
}

// Offline fixture only. The conflicting preference deliberately differs on
// the second decision, without access to preset IDs or the fixed answer.
export function participantReply({goal,choices,evidence}){
  const after=evidence.some(f=>f.text===shown);
  const desired=new Map([[visits[0].goal,after?'accept':'inspect'],[visits[1].goal,'accept'],
    [visits[2].goal,'decline'],[visits[3].goal,after?'accept':'inspect']]).get(goal);
  const choice=choices.some(c=>c.id===desired)?desired:'decline';
  return JSON.stringify({choice,basis:evidence.map(x=>x.ref)});
}
export function participantWitness({known}){
  const seen=text=>known.find(f=>f.source==='亲见'&&f.text===text);
  if(seen('在柜台前看到本单报价到期。'))return null;
  const sale=seen(sold),display=seen(shown);
  if(!sale&&!display)return null;
  return JSON.stringify({line:sale?'钱付清了，这一包我收到了。':'嗯，封边看起来好好的。',sources:[(sale??display).ref]});
}
