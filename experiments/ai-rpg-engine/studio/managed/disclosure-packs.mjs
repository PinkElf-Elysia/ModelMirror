// These are the only content-specific route declarations. Original packages,
// SHA pins, author prompts and adapters 1–4 are never mutated.
const stage=(id,label,values)=>({[id]:{label,initial:'idle',values}});
const at=(id,is,reason)=>({kind:'stage',id,is,reason});
const move=(actionId,targetId,label,from,to,...requires)=>({actionId,targetId,label,
  requires:[...requires,at(targetId,from,'当前交接进度不符')],effects:[{kind:'stage',id:targetId,to}]});
const here=at('location','square','到钟楼后可当面办理');

const workshop={
  observerIds:['keeper','contact'],
  hint:'试写「我告诉对方，甲件拿到了，还没签收」或「把甲件签收记录给他看」。先看提案，确认后对方才会收到。',
  note:'到钟楼后可以保留经过、口述一种说法或出示签收凭据。口述即使不实也仅登记为玩家的说法。',
  stages:{...stage('account','当面口述',{idle:'未转述',shared:'已转述'}),
    ...stage('slip','签收凭据',{idle:'未出示',shared:'已出示'})},
  actions:[
    move('tell','account','向赴约者口述甲件手续','idle','shared',here),
    move('show','slip','向赴约者出示甲件签收记录','idle','shared',here,at('first','signed','尚无甲件签收凭据'))
  ],
  routes:[
    {stage:'account',recipient:'contact',topic:'pickup',send:'tell/account',claim:'甲件拿到了，还没签收。'},
    {stage:'slip',recipient:'contact',topic:'pickup',send:'show/slip',proof:{after:'sign/first',text:'甲件已由本人签收。'}}
  ],
  examples:[
    ['tell','account',/^(?:我)?告诉(?:对方|赴约者)[，,]?甲件拿到了[，,]?还没签收$/u],
    ['show','slip',/^(?:把甲件签收记录给(?:他|对方)看|向赴约者出示甲件签收记录)$/u]
  ]
};

const shop={
  observerIds:['customer'],
  hint:'报价后请顾客先开口，采用并续写。试写「把报价和顾客原话留给画师」。封存后可先成交，再交给画师并当面展开。',
  note:'演示约定画师在交接时到店，只接收封套。一起展开时才能看到里面的报价与引语。收件不改变借展约定。',
  stages:stage('note','给画师的便笺',{idle:'未封存',sealed:'已封存待交接',delivered:'已交接未展开',shared:'已当面展开'}),
  actions:[
    move('seal','note','为画师封存报价与顾客原话','idle','sealed',at('order','quoted','请在报价后、成交前封存')),
    move('deliver','note','向到店画师递交封套','sealed','delivered'),
    move('open','note','与画师当面展开便笺','delivered','shared')
  ],
  routes:[{stage:'note',recipient:'owner',topic:'offer',send:'seal/note',deliver:'deliver/note',open:'open/note',
    proof:{after:'quote/packs',text:'标准散包的报价为每包 25 元。'},speaker:'customer'}],
  speakers:[{id:'owner',name:'画师',voice:'受邀前来核对便笺的画师，言简意赅，看不明白时会先问。'}],
  observers:[{id:'owner',name:'画师',when:['note','delivered','shared'],facts:[]}],
  examples:[
    ['seal','note',/^(?:把报价和顾客原话留给画师|为画师封存报价与顾客原话)$/u],
    ['deliver','note',/^(?:把封套交给画师|向到店画师递交封套)$/u],
    ['open','note',/^(?:和画师一起看便笺|与画师当面展开便笺)$/u]
  ]
};
const extensions=new Map([['workshop',workshop],['card-store',shop]]);

export function disclosurePack(pack){
  const extra=extensions.get(pack.presets[0].rules.id);
  if(!extra)return null;
  const speakers=[...pack.speakers,...(extra.speakers??[])];
  const actors=Object.fromEntries(speakers.map(s=>[s.id,s.name]));
  // Legacy ordered profiles don't carry IDs. Bind explicit IDs here, then
  // createDisclosures verifies every display name and the complete actor set.
  const observers=pack.perspective.observers.map((o,i)=>({...o,id:extra.observerIds[i]}));
  return {...pack,speakers,simulationHint:extra.hint,trialNote:pack.trialNote+extra.note,
    examples:[...pack.examples,...extra.examples],
    perspective:{...pack.perspective,observers:[...observers,...(extra.observers??[])],routes:extra.routes},
    presets:pack.presets.map(p=>({...p,rules:{...p.rules,version:'2',actors:{...p.rules.actors,...actors},
      stages:{...p.rules.stages,...extra.stages},actions:[...p.rules.actions,...extra.actions]}}))};
}
