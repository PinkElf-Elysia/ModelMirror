// Handwritten, offline length fixtures for the sample path. This renderer
// neither interprets intentions nor modifies the archive or a proposal.
// Outside those snapshots the simulator emits a short receipt or clarification.
import samples from './engine-samples.json' with {type:'json'};

function chapter(scene,v){
  if(scene.receipts.length!==1)return;
  const {steps}=scene.receipts[0],final=steps.at(-1);
  const path=steps.map(x=>x.actionId).join('/');
  const last=final.at;
  const example=samples.cases.find(x=>x.actions===path&&x.at===last&&x.late===final.late&&
    x.quantity===steps[0].quantity&&Object.entries(x.values).every(([k,value])=>v[k]===value));
  if(!example)return;
  const group=example.paragraphs;
  const paragraphs=group.flatMap(k=>samples.paragraphs[k]).map(p=>p.replace(/〔([^〕]+)〕/gu,(_,key)=>v[key]??'〔缺项〕'));
  return paragraphs.some(p=>p.includes('〔缺项〕'))?undefined:paragraphs;
}

function suggestions(v){
  const lent=v['手车']?.includes('持有 你');
  const at=v['所在场景'];
  if(lent&&at==='住处')return ['A 核对约期与用布','B 先问布商归还条件','C 预览「我再练一次，然后把车还回去。」比较用时'];
  if(at==='织坊')return ['A 核对余料和尺的耐久','B 向师傅了解下一阶条件','C 预览「休息到次日08:30」'];
  return lent?['A 查一查归还期限','B 先问布商材料的单价','C 预览「我买两份材料，接着留下练习一次。」核对工时与费用']:
    ['A 看看物资和练习情况','B 问「布商现在肯借车吗？」','C 预览保养工具，先看耗时'];
}

const escape=s=>String(s).replaceAll('&','&amp;').replaceAll('<','&lt;').replaceAll('>','&gt;');
const markup=lines=>lines.map(x=>'<p>'+escape(x)+'</p>').join('\n');
const sceneBlock=(pack,x)=>'<details open><summary>'+escape(pack.scene)+'</summary>'+markup([x])+'</details>';
export function engineStory(pack,scene,input){
  const {values,receipts,prior}=scene,v=Object.fromEntries(values);
  const label=receipts.map(x=>x.action).join('，');
  const known=(scene.observers??[]).map(x=>[x.name,x.known.at(-1)]);
  const clock=v['当地时间'],where=v['所在场景'];
  const facts=values.slice(pack.facts.length).map(([title,value])=>title+' '+value).join('，');
  if(!where)return markup([scene.turn===1?'清早，店里等着开张。':label?'你办完了这几件事。'+label+'。':'这一问没有发生新的交易。',facts+'。'])+
    sceneBlock(pack,'柜前的标签纸还没有收起。')+'<details><summary>人际与消息</summary>'+markup(known.map(([k,o])=>k+' · '+o.text))+'</details>';
  const intro='走水边的布市刚撤掉挡风的木板。车轮停在摊布边缘，粗麻绳缠在横把上，布商把手里的尺子倒过来，在桌边轻轻敲了一下。';
  const current=where==='织坊'?'窗格在木案上投下细长的影子，师傅站在案子另一端。':
    where==='住处'?'窗纸渐渐亮起来。门外有一阵下楼的脚步声。':'布市的檐篷微微起伏，摊边传来一声吆喝。';
  if(scene.turn===1)return markup([intro,'「请个见证人来，一道把话说清。」布商指指车把，「车是我的，押金另放。借走以后，咱们得约好送回来的时候。」',
    '隔着水渠，织坊的门开着。你若打算在那儿学手艺，得把练习工时和送车的时间一道算进去。'])+
    sceneBlock(pack,current)+markup(['可以先问借车条件，或请见证人到场，再决定是否借车。']);
  if(!label){
    const reply=[];
    const look=(pattern,fields)=>{
      if(pattern.test(input))for(const key of fields)if(v[key])reply.push(key+' '+v[key]+'。');
    };
    look(/物资|余量|库存|材料|布料|用布|工具|耐久|裁布尺/u,['练习用布','裁布尺耐久']);
    look(/练|技能|手艺|阶位|出师|熟练/u,['布艺熟练度','布艺阶位','独立交验凭据','已用技能格']);
    look(/车|借|押金|期限|履约|信用/u,['手车','手车借约','布商 → 你 · 履约信用']);
    look(/余额|物资|钱袋|押金|珂尔/u,['可用余额','占用押金']);
    look(/关系|好感/u,['布商 → 你 · 好感','你 → 布商 · 履约信用','布商 → 你 · 履约信用']);
    look(/几点|时间|时刻/u,['当地时间']);
    if(/单价|价格|多少钱|几珂尔/u.test(input)){
      for(const p of scene.procedures??[])if(p.unitPrice)reply.push(p.action+'，每份 '+p.unitPrice+'。');
    }
    if(/经过|依据|记录|履约/u.test(input)){
      const last=known.find(([name])=>name==='布商')?.[1];
      if(last)reply.push('布商最近一次亲见的记录写道，'+last.text);
      if(prior.length)reply.push('相关办理记录有'+prior.map(x=>x.at+' '+x.action).join('，')+'。');
    }
    const details=/[吗呢？?]|多少|怎么|查看|核对|查询|经过|余量|物资|还剩|记录|情况|进度|押金|条件|期限|价格|单价|几点/u.test(input);
    const response=details&&reply.length?[...new Set(reply)].join(''):
      '这一句先不办理。请说清动作、对象和先后次序，或问「物资和练习情况如何？」';
    return markup([current,response])+sceneBlock(pack,'这次交谈没有改变登记。');
  }
  const last=receipts.at(-1);
  const testimony=known.filter(([,o])=>o?.source.startsWith('亲见 · '+last.number+'.'));
  const detail=testimony.map(([who,o])=>who+'所见，'+o.text).join('');
  const lines=chapter(scene,v)??[current,'你办妥了「'+label+'」。'+detail,'此时是'+clock+'，你在'+where+'。'];
  return markup(lines)+sceneBlock(pack,current+detail)+markup([...suggestions(v),'也可以写下自己的打算。']);
}
