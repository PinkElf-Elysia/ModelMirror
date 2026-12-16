import {need} from '../../agent-core/contracts.mjs';
import {packs} from './packs.mjs';
import workshop from './engine.json' with {type:'json'};

// Two reviewed installations. All aliases here are reading hints. Neither
// the arithmetic nor the action eligibility parses a player's words.
const [source,counter]=packs;
const till=counter.presets[0].rules;
const shop={...till,version:'2',stacks:{},relations:{},skills:{},leases:{},
  actors:{...till.actors,customer:'到店顾客'},profiles:{customer:{style:counter.speakers[0].voice}},
  actions:till.actions.map(a=>{
    const fact=counter.perspective.observers[0].facts.find(f=>f.after===a.actionId+'/'+a.targetId);
    return fact?{...a,seen:{customer:fact.text}}:a;
  }),focus:[
    {aliases:['收银台','开店','设备'],actions:['install/till']},
    {aliases:['货架','卡包架','设备'],actions:['install/rack']},
    {aliases:['进货','购入','备货'],actions:['stock/packs']},
    {aliases:['上架','库房','库存'],actions:['display/packs']},
    {aliases:['报价','定价','问价'],actions:['quote/packs'],keys:['resource/shelf']},
    {aliases:['成交','交出','支付','付款','收款'],actions:['exchange/packs']},
    {aliases:['现金','预算','毛利'],keys:['resource/till','resource/margin']},
    {aliases:['借展'],keys:['item/exhibit']}
  ]};

const guide=[
  '本次运行在初代浮城，使用珂尔。交易、借用、期限、工具、关系和手艺使用当前规则的登记值。',
  '宿主会插入现场时钟、约期、五界往来账和记忆。只写本轮新增现场描写和人物可见的依据，不抄任何旧表。',
  '现场与日程内用一两句记下本轮可见变化，保留末尾三个选择与自由输入。'
].join('\n');
const exercise={
  ...source,name:'浮城布市 · 借车与手艺',facts:[['所在界','初代浮城 · 封闭期'],['日常身份','到布市学手艺的旅人'],['化名','待查']],
  trialNote:'独立试验条件。带 120 珂尔到布市，手车须请人见证，押金 40。次日上午 10:00 前送回，含当刻。练习一次用布一份、工具耐久一点和两小时。准时可减押，迟还将暂缓再借。',
  opening:'我在初代浮城的布市，来到走水边的布商摊前，想了解信用借车和生活技能成长的规矩。',
  simulationHint:'从普通聊天开始。先试「我要借车」「请见证人到场，再借手车」「我买两份材料，接着留下练习一次。」再试「休息到次日08:30」「我再练一次，然后把车还回去。」',
  adapt:[...source.adapt,
    [/^PIN记录玩家钉选的事实。.*$/m,guide],
    [/^<details><summary>记忆<\/summary>.*$/m,''],
    ['把证据、见证者与可信度记到关系栏。','把亲见和转述分开描述，关系只取宿主已经登记的变化。'],
    ['按玩家给的已做事项定能否独立接活，','按核准的资质凭据判定能否独立接活，']
  ],
  presets:[{id:'workshop-day',label:'初代浮城 · 采用本局试验条件',rules:workshop}]
};
const store={...counter,beforeMemory:'人际与消息',adapt:[...counter.adapt,
    ['按「正文 → 此刻 → 人际与消息 → 记忆 → 下一步」输出，宿主在此刻后插入事务与资源。','按「正文 → 此刻 → 人际与消息 → 下一步」输出，事务与记忆由宿主插入。'],
    [/^PIN 保留玩家钉住的身份.*?选项最后给/m,'记忆按来源归档，宿主维护。选项最后给'],
    [/^<details><summary>记忆账<\/summary>.*$/m,'']
  ],presets:[{id:'counter',label:'白手起家 · 使用同一套行动确认',rules:shop}],
  simulationHint:'可输入「购置收银台」「购置一格卡包架」「购入两包标准散包」「上架」「报价」「确认成交」。'};
export const engineCatalog=[exercise,store].map(p=>{
  const d=p.presets[0].rules;
  const speakers=Object.entries(d.profiles).map(([id,o])=>({id,name:d.actors[id],voice:o.style}));
  return {...p,speakers,perspective:d.profiles};
});
export function enginePack(sha){
  const p=engineCatalog.find(row=>row.sha===sha);
  if(p)need(p.presets.length===1,'ENGINE_PRESET');
  return p;
}

export const engineInstruction=[
  '这是托管场景。values 是当前相关登记，receipts 是本轮有效结算，prior 仅作来源。procedures 描述当前步骤的办理条件，不是已发生的事实。',
  '普通聊天时，遇到需要办理的玩家行动，调用 request_action_review 转交原话，不填参数。问询可直接回答。工具未提供时只续写。',
  '结算后只按本轮回执写已完成的步骤。玩家最初想做但未获确认的部分保持未执行，不复算、不补做、不为人物转述私人状态。',
  '登记时间、钱物、期限、履约、技能和资质由宿主管理，不自行改写。未给出的登记保持待核。见闻按各自的来源与时点使用。'
].join('\n');
