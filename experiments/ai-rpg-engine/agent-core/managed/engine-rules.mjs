import {clone,hash,keys,need} from '../contracts.mjs';
import {prepare,verifyProposal} from '../actions/rules.mjs';
import {createRegistry} from '../actions/registry.mjs';
import {sceneSelector} from './engine-scene.mjs';
import {clockText} from './rules.mjs';
import {compileDomains,denial,keyOf} from './engine-domains.mjs';

const exact=(value,fields)=>{
  keys(value,fields);
  need(Object.keys(value).length===fields.length,'ACTION_ARGUMENTS');
};
const maxSteps=4;
const commands=args=>{
  exact(args,['steps']);
  need(Array.isArray(args.steps)&&args.steps.length>0&&args.steps.length<=maxSteps,'ACTION_ARGUMENTS');
};
const command=({actionId,targetId})=>({actionId,targetId});
const entry=(name,effect,description,properties,validate,run)=>({
  name,effect,version:'2',maxCalls:1,maxBytes:32768,validate,run,
  tool:{type:'function',function:{name,description,parameters:{type:'object',additionalProperties:false,
    properties,required:Object.keys(properties)}}}
});

function totals(changes){
  const changed=new Map();
  for(const {group,key,label,from,to} of changes){
    const id=group+'/'+key;
    if(!changed.has(id))changed.set(id,{label,from,to});
    else changed.get(id).to=to;
  }
  return [...changed.values()];
}

export function createEngineRules(definition){
  const core=compileDomains(definition);
  const d=core.definition;
  function evaluate(state,args){
    commands(args);
    let current=state;
    const changes=[],steps=[],risks=[];
    for(const [i,step] of args.steps.entries()){
      let out;
      try{out=core.single(current,step);}
      catch(error){
        if(denial(error))error.reason='第 '+(i+1)+' 步 · '+denial(error)+'。整组未办理。';
        throw error;
      }
      steps.push(out.detail);
      for(const c of out.changes)changes.push({...c,step:i+1});
      for(const [k,due] of Object.entries(current.due)){
        if(due!==null&&current.clock<=due&&out.state.clock>due){
          const l=d.leases[k];
          risks.push({item:k,step:i+1,due,label:d.items[k].label,at:out.state.clock,
            effect:core.definition.resources[l.credit].label+'在迟还时降低一级，最低为零'});
        }
      }
      current=out.state;
    }
    const label=steps.map(s=>s.label).join(' → ');
    const ending=core.rows(current);
    const terms=ending.filter(r=>r.key.startsWith('lease/')&&steps.some(s=>s.late!==null&&'lease/'+s.targetId===r.key))
      .map(r=>r.label+' · '+r.value);
    return {state:current,changes,result:{label,steps,risks,terms,total:totals(changes),minutes:current.clock-state.clock}};
  }
  const rule={id:d.id,version:d.version,evaluate};
  function actions(s){
    return d.actions.map(a=>{
      const row={...command(a),label:a.label};
      try {return {...row,changes:core.single(s,command(a)).changes};}
      catch(e){if(!denial(e))throw e;return {...row,reason:denial(e)};}
    });
  }

  // A choice never supplies an edited sequence. Rebuild both options from
  // the original command and the same revision before issuing a new ticket.
  function review(r,origin,choice=null){
    const original=evaluate(r.state,origin),risk=original.result.risks[0];
    let action=origin,estimate=original,options=[];
    if(risk){
      const k=risk.item,l=d.leases[k];
      if(r.state.due[k]!==null){
        const alternative={steps:[{actionId:l.returnAction,targetId:k}]};
        try{
          const early=evaluate(r.state,alternative);
          if(!early.result.risks.length)options.push({key:'return-first',name:'优先归还，放下其余步骤',action:alternative,preview:early.result});
        }catch(error){if(!denial(error))throw error;}
      }
      options.push({key:'accept-late',name:'按原计划，接受逾期',action:origin,preview:original.result});
      if(choice!==null){
        const selected=options.find(x=>x.key===choice);
        need(selected,'ACTION_STALE');
        action=selected.action;estimate=evaluate(r.state,action);
      }
    }else need(choice===null,'ACTION_STALE');
    const waiting=!!risk&&choice===null;
    return {proposal:prepare(r,rule,action),engine:{origin:clone(origin),choice,
      preview:estimate.result,options:waiting?options.map(({key,name,preview})=>({key,name,preview})):[]}};
  }
  function check(r,reviewRow,confirm=false){
    const {engine,proposal}=reviewRow;
    verifyProposal(r,rule,proposal);
    need(engine&&hash({engine,proposal})===hash(review(r,engine.origin,engine.choice)),'ACTION_STALE');
    if(confirm)need(!engine.options.length,'ACTION_CHOICE_REQUIRED');
  }
  const one={type:'object',additionalProperties:false,required:['actionId','targetId'],properties:{
    actionId:{type:'string',enum:[...new Set(d.actions.map(a=>a.actionId))]},
    targetId:{type:'string',enum:[...new Set(d.actions.map(a=>a.targetId))]},
    quantity:{type:'integer',minimum:1,maximum:Math.max(1,...d.actions.map(a=>a.quantity?.max??1))}
  }};
  const sections=['schedule','assets','progress','inventory','relations','condition','skills','actions'];
  const registry=createRegistry([
    entry('query_local_state','read','只查本次任务可见的登记资料。其余资料未提供，不能由缺项推断没有。',{
      section:{type:'string',enum:sections}
    },a=>{exact(a,['section']);need(sections.includes(a.section),'ACTION_ARGUMENTS');},(r,a)=>{
      // Reading needs the host's explicit scene. A missed binding must never
      // fall back to the full state, even for an otherwise valid section.
      need(Array.isArray(r.scope?.actions)&&Array.isArray(r.scope.query),'ENGINE_SCOPE_REQUIRED');
      const candidates=a.section==='actions'?r.scope.actions.map(({changes,...x})=>x):
        r.scope.query.filter(row=>row.section===a.section);
      const rows=candidates.slice(0,24);
      return {stateRevision:r.stateRevision,section:a.section,rows,
        coverage:rows.length<candidates.length?'partial':rows.length?'scene-only':'no-visible-match'};
    }),
    entry('prepare_action','proposal','按玩家明确授权的原顺序提出一至四步行动，只在可指定数量的步骤填写数量。不得拆掉无法办理的步骤。仅预演。',{
      steps:{type:'array',minItems:1,maxItems:maxSteps,items:one}
    },commands,(r,args)=>{
      if(r.scope)for(const step of args.steps)need(step&&r.scope.actions.some(a=>keyOf(a)===keyOf(step)),'ACTION_UNSUPPORTED');
      return prepare(r,rule,args);
    })
  ]);
  return {...core,rule,actions,registry,engine:{review,check,...sceneSelector(core)}};
}
