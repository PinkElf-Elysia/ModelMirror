import {bounded, clone, hash, need} from '../contracts.mjs';
import {createOpportunity} from './opportunity.mjs';
import {integerDelta} from '../arithmetic.mjs';
import {prepare} from '../actions/rules.mjs';
import {createRegistry} from '../actions/registry.mjs';

// The host installs data, never scripts. Clients can select a command, not its
// price, effects, authorization source, clock, or destination field.
const ident = key => typeof key === 'string' && /^[a-z][a-z0-9_-]{0,63}$/.test(key) &&
  !['constructor','prototype'].includes(key);
const record = value => value && typeof value === 'object' && !Array.isArray(value);
const exact = (x, keys) => record(x) && Object.keys(x).length === keys.length && keys.every(k => Object.hasOwn(x,k));
const int = n => Number.isSafeInteger(n) && n >= 0;
const text = s => typeof s === 'string' && !!s.trim() && s.length <= 240;
const entries = Object.entries;
const check = value => need(value,'MANAGED_RULE_INVALID');
const day = 24 * 60;
export function clockText(t) {
  const n = t % day;
  return (t >= day ? '+' + Math.floor(t/day) + '日 ' : '') +
    String(Math.floor(n/60)).padStart(2,'0') + ':' + String(n%60).padStart(2,'0');
}

function validatePack(p) {
  bounded(p);
  check(ident(p.id) && text(p.version) && int(p.start) && text(p.actors?.player));
  for (const table of [p.actors,p.resources,p.items,p.grants,p.stages,p.deadlines]) {
    check(record(table) && Object.keys(table).every(ident));
  }
  for (const v of Object.values(p.actors)) check(text(v));
  const has = (table, key) => ident(key) && Object.hasOwn(table,key);
  for (const v of Object.values(p.resources)) {
    check(text(v.label) && text(v.unit) && int(v.max) &&
      (v.initial === null || (int(v.initial) && v.initial <= v.max)));
  }
  for (const v of Object.values(p.items)) {
    check(text(v.label) && has(p.actors,v.owner) && has(p.actors,v.holder) && text(v.source));
  }
  for (const v of Object.values(p.grants)) {
    check(text(v.label) && text(v.source) && has(p.actors,v.actor) && has(p.items,v.item) &&
      ident(v.scope) && typeof v.active === 'boolean');
  }
  for (const v of Object.values(p.stages)) {
    check(text(v.label) && record(v.values) && has(v.values,v.initial) &&
      entries(v.values).every(([k,x]) => ident(k) && text(x)));
  }
  for (const v of Object.values(p.deadlines)) check(text(v.label) && int(v.at));
  if(Object.hasOwn(p,'window')){
    const w=p.window;
    check(exact(w,['stage','open','closed','at','label']) && text(w.label) &&
      int(w.at) && w.at>=p.start && has(p.stages,w.stage) && w.open!==w.closed &&
      [w.open,w.closed].every(id=>has(p.stages[w.stage].values,id)) &&
      p.stages[w.stage].initial!==w.closed);
  }
  check(Array.isArray(p.actions) && p.actions.length > 0 && p.actions.length <= 64);
  const seen = new Set();
  for (const a of p.actions) {
    const key = a.actionId + '/' + a.targetId;
    check(ident(a.actionId) && ident(a.targetId) && !seen.has(key) && text(a.label));
    seen.add(key);
    check(Array.isArray(a.requires) && Array.isArray(a.effects) && a.effects.length);
    for (const c of a.requires) {
      check(text(c.reason));
      switch(c.kind) {
        case 'stage': check(has(p.stages,c.id) && has(p.stages[c.id].values,c.is)); break;
        case 'holder': check(has(p.items,c.id) && has(p.actors,c.is)); break;
        case 'access': check(has(p.items,c.id) && ident(c.scope)); break;
        case 'before': check(has(p.deadlines,c.id)); break;
        case 'stock': check(has(p.resources,c.id) && int(c.min)); break;
        default: check(false);
      }
    }
    for (const e of a.effects) {
      switch(e.kind) {
        case 'delta': check(has(p.resources,e.id) && Number.isSafeInteger(e.amount) && e.amount !== 0); break;
        case 'advance': check(int(e.minutes) && e.minutes > 0); break;
        case 'holder': check(has(p.items,e.id) && has(p.actors,e.to)); break;
        case 'stage': check(has(p.stages,e.id) && has(p.stages[e.id].values,e.to) &&
          (p.window?.stage!==e.id || (e.to!==p.window.closed &&
            !a.requires.some(c=>c.kind==='stage' && c.id===e.id && c.is===p.window.closed))) &&
          a.requires.some(c => c.kind === 'stage' && c.id === e.id && c.is !== e.to)); break;
        case 'grant': check(has(p.grants,e.id) && typeof e.active === 'boolean'); break;
        case 'arrive': check(has(p.deadlines,e.id)); break;
        default: check(false);
      }
    }
  }
}

export function createRules(definition,{legacyDirectorHash=null}={}) {
  validatePack(definition);
  const p = clone(definition);
  const initial = () => ({
    clock:p.start,
    resources:Object.fromEntries(entries(p.resources).map(([k,v])=>[k,v.initial])),
    holders:Object.fromEntries(entries(p.items).map(([k,v])=>[k,v.holder])),
    grants:Object.fromEntries(entries(p.grants).map(([k,v])=>[k,v.active])),
    stages:Object.fromEntries(entries(p.stages).map(([k,v])=>[k,v.initial])),
    arrivals:Object.fromEntries(Object.keys(p.deadlines).map(k=>[k,null]))
  });
  function validate(s) {
    need(exact(s,Object.keys(initial())) && int(s.clock) && s.clock >= p.start,'MANAGED_STATE');
    const match = (values,table,valid) => need(exact(values,Object.keys(table)) &&
      entries(values).every(([key,value]) => valid(value,table[key])),'MANAGED_STATE');
    match(s.resources,p.resources,(n,v) => n === null || (int(n) && n <= v.max));
    match(s.stages,p.stages,(x,v) => ident(x) && Object.hasOwn(v.values,x));
    if(p.window && s.stages[p.window.stage]===p.window.open)
      need(s.clock<=p.window.at,'MANAGED_STATE');
    if(p.window && s.stages[p.window.stage]===p.window.closed)
      need(s.clock>p.window.at,'MANAGED_STATE');
    match(s.holders,p.items,x => ident(x) && Object.hasOwn(p.actors,x));
    match(s.grants,p.grants,x => typeof x === 'boolean');
    match(s.arrivals,p.deadlines,n => n === null || (int(n) && n >= p.start && n <= s.clock));
  }
  function command(args) {
    need(exact(args,['actionId','targetId']) && ident(args.actionId) && ident(args.targetId),'ACTION_ARGUMENTS');
    const a = p.actions.find(x=>x.actionId===args.actionId && x.targetId===args.targetId);
    need(a,'ACTION_UNSUPPORTED');
    return a;
  }
  function satisfies(s,c) {
    switch(c.kind) {
      case 'stage': return s.stages[c.id] === c.is;
      case 'holder': return s.holders[c.id] === c.is;
      case 'access': return p.items[c.id].owner === 'player' ||
        entries(p.grants).some(([id,g]) => s.grants[id] && g.item===c.id && g.actor==='player' && g.scope===c.scope);
      case 'before': return s.clock <= p.deadlines[c.id].at;
      case 'stock': return s.resources[c.id] !== null && s.resources[c.id] >= c.min;
    }
  }
  function evaluate(state,args) {
    validate(state);
    const a=command(args);
    const blocked=a.requires.find(c=>!satisfies(state,c));
    if(blocked) throw Object.assign(Error('ACTION_PRECONDITION'),{code:'ACTION_PRECONDITION',reason:blocked.reason,status:409});
    const s=clone(state), changes=[];
    function apply(group,key,value,label,format) {
      const target=group ? s[group] : s, before=target[key];
      need(before!==value,'ACTION_ALREADY_DONE');
      changes.push({group:group||'clock',key,label,before,after:value,from:format(before),to:format(value),authority:'rule-calculation'});
      target[key]=value;
    }
    for(const e of a.effects) {
      const k=e.id;
      switch(e.kind) {
        case 'delta': {
          const r=p.resources[k];
          const n=integerDelta(s.resources[k],e.amount,{max:r.max}).after;
          apply('resources',k,n,r.label,v=>v+' '+r.unit);
          break;
        }
        case 'advance':
          apply(null,'clock',integerDelta(s.clock,e.minutes).after,'时间',clockText);
          break;
        case 'holder': apply('holders',k,e.to,p.items[k].label+' · 持有',v=>p.actors[v]);break;
        case 'stage': apply('stages',k,e.to,p.stages[k].label,v=>p.stages[k].values[v]);break;
        case 'grant': apply('grants',k,e.active,p.grants[k].label,v=>v?'有效':'未授权');break;
        case 'arrive':
          need(s.arrivals[k]===null,'ACTION_ALREADY_DONE');
          apply('arrivals',k,s.clock,p.deadlines[k].label,v=>arrivalText(k,v));
          break;
      }
    }
    // A single, inclusive cutoff. Fold the mandatory consequence into the
    // original estimate, so confirmation, history and counterfactuals agree.
    const w=p.window;
    if(w && state.clock<=w.at && w.at<s.clock && s.stages[w.stage]===w.open) {
      const field=p.stages[w.stage];
      apply('stages',w.stage,w.closed,field.label+' · 截止 '+clockText(w.at),v=>field.values[v]);
      changes.at(-1).expiry={at:w.at,start:state.clock,end:s.clock};
    }
    validate(s);
    return {state:s,changes,result:{...args,label:a.label}};
  }
  function arrivalText(k,n) {
    if(n===null) return '未抵达';
    const late=n-p.deadlines[k].at;
    return clockText(n)+(late>0?' · 迟到 '+late+' 分钟':late===0?' · 准时':' · 提前 '+(-late)+' 分钟');
  }
  const rule={id:p.id,version:p.version,evaluate};
  function rows(s) {
    validate(s);
    return [
      {key:'clock',label:'当地时间',value:clockText(s.clock),section:'schedule'},
      ...(p.window?[{key:'cutoff/'+p.window.stage,label:p.window.label,section:'schedule',
        value:clockText(p.window.at)+'（含当刻） · '+(s.stages[p.window.stage]===p.window.open
          ? '剩余 '+(p.window.at-s.clock)+' 分钟' : p.stages[p.window.stage].values[s.stages[p.window.stage]])}]:[]),
      ...entries(p.deadlines).map(([k,v])=>({key:'deadline/'+k,label:v.label,value:clockText(v.at)+' 约定 · '+
        (s.arrivals[k]===null && s.clock>v.at?'已逾期':arrivalText(k,s.arrivals[k])),section:'schedule'})),
      ...entries(p.resources).map(([k,v])=>({key:'resource/'+k,label:v.label,
        value:s.resources[k]===null?'未设定':s.resources[k]+' '+v.unit,section:'assets'})),
      ...entries(p.items).map(([k,v])=>({key:'item/'+k,label:v.label,
        value:'物主 '+p.actors[v.owner]+' · 持有 '+p.actors[s.holders[k]],source:v.source,section:'assets'})),
      ...entries(p.stages).map(([k,v])=>({key:'stage/'+k,label:v.label,value:v.values[s.stages[k]],section:'progress'})),
      ...entries(p.grants).map(([k,v])=>({key:'grant/'+k,label:v.label,
        value:p.actors[v.actor]+' · '+(s.grants[k]?'有效':'未授权'),source:v.source,section:'progress'}))
    ];
  }
  const playerActions=p.actions.filter(a=>!a.reserved);
  function playerCommand(args) {
    const a=command(args);
    need(!a.reserved,'ACTION_UNSUPPORTED');
    return a;
  }
  function actions(state) {
    return playerActions.flatMap(({actionId,targetId,label,afterOffer})=>{
      const args={actionId,targetId};
      try {return {...args,label,changes:evaluate(state,args).changes};}
      catch(error) {
        if(afterOffer&&error.code==='ACTION_PRECONDITION')return [];
        const reason=error.reason||({STATE_INITIAL_VALUE_REQUIRED:'初值未设定，无法结算',STATE_INSUFFICIENT:'可用数量或余额不足',
          STATE_BOUND_EXCEEDED:'已达上限',STATE_NUMBER_OVERFLOW:'数值超出范围',ACTION_ALREADY_DONE:'已经完成'})[error.code];
        if(!reason) throw error;
        return {...args,label,reason};
      }
    });
  }
  const entry=(name,effect,description,properties,validate,run)=>({
    name,effect,version:'1',maxCalls:1,maxBytes:32768,validate,run,
    tool:{type:'function',function:{name,description,parameters:{type:'object',additionalProperties:false,properties,required:Object.keys(properties)}}}
  });
  const sections=['schedule','assets','progress','actions'];
  const registry=createRegistry([
    entry('query_local_state','read','仅查询当前玩家可见的已登记资料，不推断未知项。',{section:{type:'string',enum:sections}},
      a=>need(exact(a,['section'])&&sections.includes(a.section),'ACTION_ARGUMENTS'),
      (r,a)=>({stateRevision:r.stateRevision,section:a.section,coverage:'registered-only',
        rows:a.section==='actions'?(r.registeredActions??(p.participant?[]:actions(r.state))):rows(r.state).filter(row=>row.section===a.section)})),
    entry('prepare_action','proposal','只预演一项明确要求的行动。不得用询价、否定、未授权或不明确的目标代替玩家选择。',{
      actionId:{type:'string',enum:[...new Set(playerActions.map(a=>a.actionId))]},
      targetId:{type:'string',enum:[...new Set(playerActions.map(a=>a.targetId))]}
    },playerCommand,(r,args)=>{
      if(p.participant){
        const row=r.registeredActions?.find(x=>x.actionId===args.actionId&&x.targetId===args.targetId);
        if(!row||row.reason)throw Object.assign(Error('ACTION_PRECONDITION'),{
          code:'ACTION_PRECONDITION',reason:row?.reason??'当前没有可核实的行动资格。',status:409});
      }
      return prepare(r,rule,args);
    })
  ]);
  const opportunity=createOpportunity(p,rule,clockText,legacyDirectorHash);
  return Object.freeze({...(p.participant?{needsParticipant:true}:{}),rule,initial,validate,rows,actions,registry,hash:hash(p),...(opportunity?{opportunity}:{})});
}
