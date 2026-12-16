import {bounded,clone,hash,need} from '../contracts.mjs';
import {integerDelta} from '../arithmetic.mjs';
import {clockText,createRules} from './rules.mjs';

// The v2 pack extends the existing single-step evaluator. All quantitative
// fields live in resources. Domain descriptions reference those same fields.
const valid=x=>need(x,'ENGINE_DEFINITION');
const nat=(v,low=0)=>Number.isSafeInteger(v)&&v>=low;
const has=(table,key)=>typeof key==='string'&&Object.hasOwn(table,key);
const id=x=>typeof x==='string'&&/^[a-z][a-z0-9_-]{0,63}$/.test(x);
const str=x=>typeof x==='string'&&!!x.trim()&&x.length<=160&&!/[<>]/u.test(x);
const table=x=>x&&typeof x==='object'&&!Array.isArray(x)&&Object.keys(x).every(id);
const entries=Object.entries;
const requireStep=(value,reason)=>{
  if(!value)throw Object.assign(Error('ACTION_PRECONDITION'),{code:'ACTION_PRECONDITION',status:409,reason});
};
export const keyOf=step=>step.actionId+'/'+step.targetId;
export const denial=e=>e.reason||({STATE_INITIAL_VALUE_REQUIRED:'初值未设定，无法结算',STATE_INSUFFICIENT:'可用数量或余额不足',
  STATE_BOUND_EXCEEDED:'已达上限',STATE_NUMBER_OVERFLOW:'数值超出范围',ACTION_ALREADY_DONE:'已经完成'})[e.code];
const title=(d,k)=>{
  const edge=d.relations[k];
  return (edge?d.actors[edge.from]+' → '+d.actors[edge.to]+' · ':'')+d.resources[k].label;
};
function checkDomains(d) {
  const r=d.resources;
  if(d.place)valid(str(d.place.label)&&table(d.place.values)&&has(d.place.values,d.place.initial)&&
    Object.values(d.place.values).every(str));
  valid([d.stacks,d.relations,d.skills,d.leases].every(table));
  const references=new Set();
  for(const [k,v] of entries(d.items))valid(!v.wear||has(r,v.wear));
  for(const [k,v] of entries(d.stacks))valid(has(r,k)&&has(d.actors,v.owner)&&str(v.source));
  for(const [k,v] of entries(d.relations)){
    const edge=[v.from,v.to,v.axis].join('/');
    valid(has(r,k)&&has(d.actors,v.from)&&has(d.actors,v.to)&&v.from!==v.to&&id(v.axis)&&!references.has(edge));
    references.add(edge);
  }
  for(const s of Object.values(d.skills)){
    valid(str(s.label)&&[s.slots,s.rank,s.progress].every(k=>has(r,k))&&
      new Set([s.slots,s.rank,s.progress]).size===3&&has(d.stages,s.certificate)&&has(d.stages[s.certificate].values,s.qualified));
  }
  const locks=new Set();
  for(const [k,l] of entries(d.leases)){
    valid(has(d.items,k)&&has(r,l.wallet)&&has(r,l.reserve)&&l.wallet!==l.reserve&&
      r[l.wallet].unit===r[l.reserve].unit&&r[l.reserve].initial===0&&!locks.has(l.reserve));
    locks.add(l.reserve);
    valid(has(d.relations,l.credit)&&d.relations[l.credit].from===d.items[k].owner&&d.relations[l.credit].to==='player'&&
      (l.nextDayMinute===undefined?nat(l.minutes,1):l.minutes===undefined&&nat(l.nextDayMinute)&&l.nextDayMinute<1440)&&
      nat(l.discount,1)&&nat(l.normal,l.discount)&&nat(l.min)&&nat(l.discountAt,l.min)&&
      d.actions.some(a=>a.actionId===l.returnAction&&a.targetId===k&&a.extra?.some(e=>e.kind==='release'&&e.id===k)));
  }
  for(const {wallet,credit} of Object.values(d.leases))valid(!locks.has(wallet)&&!locks.has(credit));
  for(const {rank,progress} of Object.values(d.skills))valid(!locks.has(rank)&&!locks.has(progress));
  for(const a of d.actions){
    if(a.place)valid(d.place&&has(d.place.values,a.place));
    if(a.closeMinute!==undefined)valid(nat(a.closeMinute,1)&&a.closeMinute<1440);
    if(a.quantity)valid(nat(a.quantity.default,1)&&nat(a.quantity.max,a.quantity.default)&&a.extra?.some(e=>e.kind==='purchase'));
    if(a.seen)valid(table(a.seen)&&entries(a.seen).every(([k,v])=>has(d.actors,k)&&str(v)));
    valid(!a.reserved&&Array.isArray(a.extra??[]));
    for(const e of a.effects){
      if(e.kind==='nextMorning')valid(nat(e.minute)&&e.minute<1440&&a.effects.length===1);
      if(e.kind==='delta')valid(!locks.has(e.id));
    }
    const transfers=new Set();
    for(const e of a.extra??[]){
      switch(e.kind){
        case 'reserve':case 'release':
          valid(!transfers.has(e.id)&&has(d.leases,e.id)&&e.id===a.targetId&&a.effects.some(f=>f.kind==='holder'&&f.id===e.id&&
            f.to===(e.kind==='reserve'?'player':d.items[e.id].owner)));
          transfers.add(e.id);break;
        case 'purchase':valid(has(d.stacks,e.id)&&!locks.has(e.wallet)&&!locks.has(e.id)&&e.id!==e.wallet&&has(r,e.wallet)&&nat(e.price,1)&&a.quantity);break;
        case 'restore':valid(!locks.has(e.id)&&has(r,e.id)&&nat(e.gain,1));break;
        case 'train':valid(nat(e.gain,1)&&has(d.skills,e.id));break;
        case 'promote':valid(has(d.skills,e.id));break;
        default:valid(false);
      }
    }
  }
}

export function compileDomains(definition){
  bounded(definition);
  const d=clone(definition),r=d.resources;
  const base=createRules({...d,actions:d.actions.map(a=>({...a,effects:a.effects.map(e=>
    e.kind==='nextMorning'?{kind:'advance',minutes:1440}:e)}))});
  checkDomains(d);
  const index=new Map(d.actions.map(a=>[keyOf(a),a]));
  const initial=()=>({...base.initial(),...(d.place?{place:d.place.initial}:{}),due:Object.fromEntries(Object.keys(d.leases).map(k=>[k,null]))});
  function validate({due,place,...s}){
    base.validate(s);
    need(d.place?has(d.place.values,place):place===undefined,'MANAGED_STATE');
    need(table(due)&&Object.keys(due).length===Object.keys(d.leases).length,'MANAGED_STATE');
    for(const [k,l] of entries(d.leases)){
      const active=s.holders[k]==='player';
      need(active?nat(due[k],1)&&s.resources[l.reserve]>0:due[k]===null&&s.resources[l.reserve]===0,'MANAGED_STATE');
    }
  }
  const conditions=(state,k)=>{
    const l=d.leases[k],n=state.resources[l.credit];
    return {eligible:n!==null&&n>=l.min,pledge:n===null?null:n>=l.discountAt?l.discount:l.normal};
  };
  function single(state,step){
    validate(state);
    need(step&&id(step.actionId)&&id(step.targetId)&&Object.keys(step).every(k=>['actionId','targetId','quantity'].includes(k)),'ACTION_ARGUMENTS');
    const a=index.get(keyOf(step));
    need(a,'ACTION_UNSUPPORTED');
    const count=step.quantity??a.quantity?.default;
    need(!Object.hasOwn(step,'quantity')||a.quantity&&nat(step.quantity,1)&&step.quantity<=a.quantity.max,'ACTION_ARGUMENTS');
    const {due,place,...prior}=state;
    const out=base.rule.evaluate(prior,{actionId:a.actionId,targetId:a.targetId});
    const s={...out.state,...(d.place?{place}:{}),due:{...due}},changes=out.changes;
    if(a.effects[0].kind==='nextMorning'){
      s.clock=integerDelta(state.clock,1440-state.clock%1440+a.effects[0].minute).after;
      Object.assign(changes[0],{after:s.clock,to:clockText(s.clock)});
    }
    if(a.closeMinute!==undefined)requireStep(s.clock<=state.clock-state.clock%1440+a.closeMinute,'本日剩余工时不足');
    if(a.place&&place!==a.place){
      changes.push({group:'place',key:'place',label:d.place.label,before:place,after:a.place,
        from:d.place.values[place],to:d.place.values[a.place],authority:'rule-calculation'});
      s.place=a.place;
    }
    function write(group,key,after,label,format){
      const before=s[group][key];
      if(before===after)return;
      changes.push({group,key,label,before,after,from:format(before),to:format(after),authority:'rule-calculation'});
      s[group][key]=after;
    }
    const change=(key,amount,mode='reject')=>write('resources',key,
      integerDelta(s.resources[key],amount,{mode,max:r[key].max}).after,title(d,key),v=>v+' '+r[key].unit);
    const deadline=(k,t)=>write('due',k,t,d.items[k].label+'归还期限',v=>v===null?'无借约':clockText(v));
    let late=null;
    for(const e of a.extra??[]){
      const k=e.id,contract=d.leases[k],skill=d.skills[k];
      switch(e.kind){
        case 'reserve':{
          const {eligible,pledge}=conditions(state,k);
          requireStep(state.due[k]===null&&eligible,pledge===null?'履约资料未设定':'目前暂缓借用，需重新商议');
          change(contract.wallet,-pledge);change(contract.reserve,pledge);
          const span=contract.minutes??(1440-s.clock%1440+contract.nextDayMinute);
          deadline(k,integerDelta(s.clock,span).after);break;
        }
        case 'release':{
          requireStep(due[k]!==null,'未登记借约');
          late=s.clock>due[k];
          const amount=s.resources[contract.reserve];
          change(contract.reserve,-amount);change(contract.wallet,amount);
          change(contract.credit,late?-1:1,'clamp');
          deadline(k,null);break;
        }
        case 'purchase':{
          const cost=e.price*count;
          need(nat(cost,1),'STATE_NUMBER_OVERFLOW');
          change(e.wallet,-cost);change(k,count);break;
        }
        case 'restore':
          requireStep(s.resources[k]!==r[k].max,'已经恢复至上限');
          change(k,e.gain,'clamp');break;
        case 'train':
          requireStep(s.resources[skill.slots]>0&&s.resources[skill.rank]>0,'尚未登记这门手艺');
          requireStep(s.resources[skill.progress]!==r[skill.progress].max,'本阶熟练度已满，不能自动突破');
          change(skill.progress,e.gain,'clamp');break;
        case 'promote':{
          const x=s.resources[skill.progress];
          requireStep(s.resources[skill.slots]>0&&s.stages[skill.certificate]===skill.qualified&&x===r[skill.progress].max,
            '须有技能格、满熟练度和交验证明');
          change(skill.rank,1);change(skill.progress,-x);break;
        }
      }
    }
    validate(s);
    const label=a.label+(count?' × '+count:'');
    return {state:s,changes,detail:{...step,...(count?{quantity:count}:{}),label,start:state.clock,end:s.clock,late}};
  }
  const section=k=>d.relations[k]?'relations':d.stacks[k]?'inventory':
    Object.values(d.skills).some(v=>[v.progress,v.rank,v.slots].includes(k))?'skills':
    Object.values(d.items).some(v=>v.wear===k)?'condition':'assets';
  function rows({due,place,...s}){
    const result=base.rows(s).map(row=>{
      const [type,k]=row.key.split('/');
      if(type==='resource'){
        const stack=d.stacks[k],field=r[k],group=section(k);
        const cap=['condition','skills'].includes(group)?' / '+field.max:'';
        return {...row,label:title(d,k),value:s.resources[k]===null?'未设定':s.resources[k]+cap+' '+field.unit,
          section:group,...(stack?{source:d.actors[stack.owner]+' · '+stack.source+' · '+stack.rarity+' · '+stack.effect}:{})};
      }
      if(type==='item'){
        const v=d.items[k];
        return {...row,section:'inventory',source:[v.source,v.rarity,v.effect].filter(Boolean).join(' · ')};
      }
      return row;
    });
    if(d.place)result.push({key:'place',label:d.place.label,value:d.place.values[place],section:'schedule'});
    for(const [k,l] of entries(d.leases)){
      const terms=conditions(s,k);
      result.push({key:'lease/'+k,label:d.items[k].label+'借约',section:'schedule',value:due[k]!==null?
        clockText(due[k])+' 前归还（含当刻）'+(s.clock>due[k]?' · 已逾期':''):
        terms.eligible?'需押金 '+terms.pledge+' '+r[l.wallet].unit+'，仍需满足借用条件':terms.pledge===null?'履约资料未设定':'暂缓借用'});
    }
    return result;
  }
  return {initial,single,validate,rows,conditions,definition:d,index,hash:hash(d)};
}
