import {workshopStory} from './workshop-story.mjs';
import {storeStory} from './store-story.mjs';

// These two reviewed profiles are content. Nothing in the evaluator or UI
// switches on a title, currency, action name or imported work id.
const stage=(label,initial,values)=>({label,initial,values});
const resource=(label,unit,initial,max=Number.MAX_SAFE_INTEGER)=>({label,unit,initial,max});
const action=(actionId,targetId,label,requires,effects)=>({actionId,targetId,label,requires,effects});
const is=(id,value,reason)=>({kind:'stage',id,is:value,reason});
const move=(id,to)=>({kind:'stage',id,to});
const change=(id,amount)=>({kind:'delta',id,amount});
const advance=minutes=>({kind:'advance',minutes});
const here=is('location','counter','已离开寄修铺');
const authority=id=>({kind:'access',id,scope:'collect',reason:'订钱只证明代付。尚无物主的代领授权。'});
const held=id=>({kind:'holder',id,is:'keeper',reason:'物品已离柜'});
const lamp=(label,owner,source)=>({label,owner,holder:'keeper',source});
const workshop={
  id:'workshop',version:'1',start:940,
  actors:{player:'你',keeper:'掌柜',other:'另一位客人'},
  resources:{wallet:resource('随身余额','珂尔',60)},
  items:{
    first:lamp('甲件 · 纸灯','player','本人寄修，凭甲号修条领取'),
    second:lamp('乙件 · 纸灯','other','你只代付了订钱，款项已计入开局余额')
  },
  grants:{proxy:{label:'乙件代领',actor:'player',item:'second',scope:'collect',source:'未收到物主的委托凭据',active:false}},
  deadlines:{meeting:{label:'钟楼赴约',at:960}},
  stages:{
    location:stage('所在地点','counter',{counter:'灰陶巷寄修铺',square:'钟楼下'}),
    first:stage('甲件手续','due',{due:'余款 30 珂尔',paid:'已结清 · 待领取',held:'已交付 · 待签收',signed:'已签收'}),
    second:stage('乙件手续','stored',{stored:'留柜保管',held:'已交付 · 待签收'})
  },
  actions:[
    action('pay','first','付清甲件余款',[here,is('first','due','甲件余款已结清'),held('first')],
      [change('wallet',-30),move('first','paid'),advance(5)]),
    action('collect','first','领取甲件',[here,authority('first'),held('first'),is('first','paid','先结清甲件余款')],
      [{kind:'holder',id:'first',to:'player'},move('first','held'),advance(5)]),
    action('collect','second','代领乙件',[here,authority('second'),held('second'),is('second','stored','已交付')],
      [{kind:'holder',id:'second',to:'player'},move('second','held'),advance(5)]),
    action('sign','first','签收甲件',[here,is('first','held','仅已交付、未签收的甲件可签收'),
      {kind:'holder',id:'first',is:'player',reason:'物件尚未在手'}],[move('first','signed')]),
    action('wait','counter','在铺里等候',[here],[advance(10)]),
    action('travel','meeting','步行去钟楼赴约',[here],[advance(10),move('location','square'),{kind:'arrive',id:'meeting'}])
  ]
};

const store={
  id:'card-store',version:'1',start:540,
  actors:{player:'店主',owner:'画师'},
  resources:{till:resource('当班现金','元',8000),back:resource('仓库存货','包',0),
    shelf:resource('架上可售','包',0,2),margin:resource('商品毛利','元',0)},
  items:{exhibit:{label:'借展画卡',owner:'owner',holder:'player',source:'限时借展，未获出售许可'}},
  grants:{},deadlines:{},
  stages:{
    till:stage('收银台','none',{none:'未购置',ready:'就绪'}),
    rack:stage('一格卡包架','none',{none:'未购置',ready:'就绪'}),
    order:stage('第一单','empty',{empty:'未进货',stocked:'已进货',displayed:'已上架',quoted:'已报价 · 未成交',done:'当面收款并交货'})
  },
  actions:[
    action('install','till','购置收银台',[is('till','none','已购置')],[change('till',-3000),move('till','ready')]),
    action('install','rack','购置一格卡包架',[is('rack','none','已购置')],[change('till',-1500),move('rack','ready')]),
    action('stock','packs','购入两包标准散包',[is('order','empty','本批已经入库')],[change('till',-30),change('back',2),move('order','stocked')]),
    action('display','packs','将两包移到货架',[is('rack','ready','需要卡包架'),is('order','stocked','请先入库')],
      [change('back',-2),change('shelf',2),move('order','displayed')]),
    action('quote','packs','报价每包 25 元',[is('order','displayed','需要已上架的商品')],[move('order','quoted')]),
    action('exchange','packs','确认顾客已当面支付 25 元并交出一包',[is('till','ready','需要收银台'),
      is('order','quoted','须有未成交的报价'),{kind:'stock',id:'shelf',min:1,reason:'架上无货'}],
      [change('shelf',-1),change('till',25),change('margin',10),move('order','done')])
  ]
};

export const packs=[
  {sha:'1e82e7194b381117937d782dcdd06fd2145f36f72ef628872cf7e3832adaa016',version:'1',
    perspective:{
      focus:['first'],delays:['wait/counter'],
      observers:[
        {name:'掌柜',when:['location','counter'],facts:[
          {after:'pay/first',text:'当面收到了甲件余款。'},
          {after:'collect/first',text:'亲手交出了甲件。'},
          {after:'sign/first',text:'看见客人签收甲件。'},
          {after:'wait/counter',text:'看见客人在柜前等候。'}
        ]},
        {name:'钟楼赴约者',when:['location','square'],facts:[
          {after:'travel/meeting',deadline:'meeting',text:'在约定处看见来人抵达。'},
          {after:'travel/meeting',held:'first',text:'看见来人手里提着一盏纸灯。'}
        ]}
      ]
    },
    speakers:[
      {id:'keeper',name:'掌柜',voice:'耐心、务实，在柜前办事。只谈自己经手的环节。'},
      {id:'contact',name:'钟楼赴约者',voice:'在钟楼下等人。说话简短直率，观察细致，不替来人解释。'}
    ],
    name:'寄修铺取件与赶约',story:workshopStory,ledger:'五界往来账',scene:'现场与日程',memory:'记忆',
    facts:[['所在界','初代浮城 · 封闭期'],['日常身份','来取修件的旅人'],['化名','待查']],
    simulationHint:'在聊天框试试「先把我自己那件的余款结了」或「乙件订钱是我付的，我一起拿走」。',
    trialNote:'甲件归你，乙件只代付了订钱。约定 16:00 在钟楼碰头。付款、领取各用 5 分钟，签收即时，等候、赴约各用 10 分钟。',
    note:'柜上有两盏相似的纸灯。甲件归你，乙件只代付了订钱。钟楼之约定在 16:00。付款和交付各用 5 分钟，签收即时，等候和赴约各用 10 分钟。以下时间、金额和物权是本次离线试验条件。',
    opening:'我在初代浮城的灰陶巷寄修铺，是来取修件的旅人。柜上有两张近似的收据。我想先核对两盏纸灯，稍后还要赶去钟楼赴约。',
    presets:[
      {id:'confirmed',label:'采用 60 珂尔的试验余额',rules:workshop},
      {id:'unknown',label:'余额未设定',rules:{...workshop,resources:{wallet:{...workshop.resources.wallet,initial:null}}}}
    ],
    // Deliberately finite positive examples used only by the offline assistant.
    examples:[
      ['pay','first',/^(?:先)?(?:把|替)?(?:我(?:自己)?的?那件|自己那件|甲(?:件|号)?的?(?:纸灯)?|第一件)的?(?:余款|尾款|钱)?(?:结清|结了|付清|付了|付掉|结账|付款|付钱|支付|付)$/u],
      ['pay','first',/^(?:我)?(?:先)?(?:结清|付清|付了|支付|付)(?:甲件|甲号|我自己的那件|自己那件)的?(?:余款|尾款|钱)?$/u],
      ['collect','first',/^(?:先)?(?:我)?(?:要|想|来)?(?:领|取|拿|领取|取走|拿走|领走|取回)(?:甲件|甲号(?:纸灯)?|甲|第一件|我(?:自己)?的(?:那件|灯|纸灯)|自己的那件|回自己的灯)$/u],
      ['collect','second',/^乙(?:件|号)(?:的)?(?:订钱|订金)是我付的[，,]我(?:也|一起)?(?:拿走|代领|取走)$/u],
      ['collect','second',/^(?:我(?:是|曾)?(?:替他)?(?:付过|垫过|代付过)?(?:订钱|订金)?|帮他|替他)?(?:代领|领取|取走|拿走|取|领|拿)(?:乙件|乙号(?:纸灯)?|乙|第二件|另一件)$/u],
      ['sign','first',/^(?:我)?(?:确认)?签收(?:甲件|甲号|自己的那件|甲件纸灯)$/u],
      ['wait','counter',/^(?:我)?(?:在铺里|留下)?(?:再)?等(?:候)?(?:十|10)分钟$/u],
      ['travel','meeting',/^(?:我)?(?:现在|直接|立刻|步行)?(?:去|前往|走去|赶去)?(?:钟楼)?(?:赴约|赶约|赴会)$/u]
    ],
    adapt:[
      ['正文之后给出可折叠的现场与人物栏，再给“五界往来账”状态栏，字段为所在界、当地时段、化名、通用货币、预约与交付。每项只用已确认内容，未知写“待查”，变化写旧值、现值、原因；','正文之后给出现场与在场者，时间、约期及五界往来账由宿主插入，不要重复生成；'],
      [/^<details open><summary>现场与日程<\/summary>.*$/m,'<details open><summary>现场与日程</summary><p>（可见变化、在场者及其消息来源，不填时钟和约期）</p></details>'],
      [/^<details open><summary>五界往来账<\/summary>.*$/m,'']
    ]
  },
  {sha:'690fd0fe727eddd8cc208632f39a5d06c48ad46f08cc48776365ef183aa1c8a0',version:'1',
    perspective:{
      focus:['order'],delays:[],
      observers:[
        {name:'到店顾客',when:['order','quoted','done'],facts:[
          {after:'quote/packs',text:'听到店主报价每包 25 元。'},
          {after:'exchange/packs',text:'当面付了 25 元，收到一包商品。'}
        ]}
      ]
    },
    speakers:[{id:'customer',name:'到店顾客',voice:'第一次进店，喜欢集换式卡牌。先问明白再作决定。'}],
    name:'纸汐卡店的第一单',story:storeStory,ledger:'事务与资源',scene:'此刻与当班',memory:'记忆账',
    facts:[['开局','白手起家'],['身份','店主']],
    simulationHint:'可输入「购置收银台」，上架后试试「报价每包25元」。',
    trialNote:'选用白手起家开局。收银台、货架和商品分别结算。报价后还需确认当面收款和交货。',
    note:'确认选择白手起家后采用 8000 元启动金。设备、进货和第一单按作品原有规则逐项确认。09:00 为离线样例时点。',
    opening:'我选择白手起家，在纸汐卡店核对开店设备和进货预算。',
    presets:[{id:'start',label:'确认白手起家',rules:store}],
    examples:[['install','till',/^购(?:买|置)收银台$/u],['stock','packs',/^购入两包标准散包$/u],['quote','packs',/^报价每包25元$/u]],
    adapt:[
      ['按「正文 → 此刻 → 事务 → 人际与消息 → 记忆 → 下一步」输出。','按「正文 → 此刻 → 人际与消息 → 记忆 → 下一步」输出，宿主在此刻后插入事务与资源。'],
      ['此刻写日期时段、地点、体力与行动所用时间。事务列 当班时段、货架与仓储、现金与应收、桌位、下一张订单；未知写待核，未发生的转账保持原余额。数字变动显示前值、原因、后值。','此刻写地点、在场者、体力与正在进行的事务。时钟、货架与仓储、现金、订单由宿主维护。'],
      ['<th>时间地点</th>','<th>地点</th>'],['日期／时段／现场','现场'],
      [/^<details><summary>事务与资源<\/summary>.*$/m,'']
    ]
  }
];
