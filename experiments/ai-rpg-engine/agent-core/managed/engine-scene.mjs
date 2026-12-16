import {bounded,need} from '../contracts.mjs';
import {keyOf} from './engine-domains.mjs';
import {clockText} from './rules.mjs';

export const engineVersion='10';
export const sceneVersion='managed-context/2';
const group={resources:'resource',holders:'item',stages:'stage',grants:'grant',arrivals:'deadline',due:'lease'};
const field=c=>group[c.group]?group[c.group]+'/'+c.key:c.key;
const ref=(e,step,i)=>({number:e.stateRevision,step:i+1,at:clockText(step.end),action:step.label});
const take=r=>[r.label,r.value,...(r.source?[r.source]:[])];
const count=arr=>Buffer.byteLength(JSON.stringify(arr));
const validate=ok=>need(ok,'ENGINE_SCOPE');

// Topic aliases identify candidate rows, never permissions or arithmetic.
// Cap only optional context. Required rows either fit or abort assembly.
export function sceneSelector(core){
  const d=core.definition,focus=d.focus??[];
  const registered=core.rows(core.initial()),fields=new Set(registered.map(r=>r.key));
  const readable=new Set(['clock']);
  if(d.place)readable.add('place');
  const dependencies=new Map();
  for(const a of d.actions){
    const set=new Set(),add=(group,id)=>set.add(group+'/'+id);
    for(const e of [...a.requires,...a.effects,...(a.extra??[])]){
      const k=e.id;
      switch(e.kind){
        case 'stage':add('stage',k);break;
        case 'holder':case 'access':{
          add('item',k);
          for(const [id,g] of Object.entries(d.grants))if(g.item===k)add('grant',id);
          break;
        }
        case 'grant':add('grant',k);break;
        case 'stock':case 'delta':case 'restore':add('resource',k);break;
        case 'before':case 'arrive':add('deadline',k);break;
        case 'purchase':add('resource',e.wallet);add('resource',k);break;
        case 'reserve':case 'release':{
          const l=d.leases[k];add('lease',k);add('item',k);
          for(const id of [l.wallet,l.reserve,l.credit])add('resource',id);
          break;
        }
        case 'train':case 'promote':{
          const s=d.skills[k];
          for(const id of [s.rank,s.progress,s.slots])add('resource',id);
          add('stage',s.certificate);break;
        }
      }
    }
    for(const id of set){validate(fields.has(id));readable.add(id);}
    dependencies.set(keyOf(a),set);
  }
  for(const t of focus){
    validate(Array.isArray(t.aliases)&&t.aliases.every(x=>typeof x==='string'&&x.trim()));
    validate((t.actions??[]).every(x=>dependencies.has(x)));
    validate((t.places??[]).every(p=>d.place&&Object.hasOwn(d.place.values,p)));
    for(const k of [...(t.keys??[]),...(t.optional??[])]){validate(fields.has(k));readable.add(k);}
    for(const k of t.actors??[]){validate(Object.hasOwn(d.actors,k));}
  }
  function scope(state,input='',events=[],optionalBytes=420){
    const required=new Set(['clock']),possible=new Set(),participants=new Set(),matched=new Set();
    if(d.place)required.add('place');
    function addCommand(k){
      const a=core.index.get(k);validate(a);
      matched.add(k);
      for(const id of dependencies.get(k))required.add(id);
      for(const id of Object.keys(a.seen??{}))participants.add(id);
    }
    for(const t of focus){
      const active=t.aliases.some(alias=>input.includes(alias));
      if(active){
        for(const k of t.actions??[])addCommand(k);
        for(const k of t.keys??[])required.add(k);
        for(const id of t.actors??[])participants.add(id);
      }
      if(active||t.places?.includes(state.place))for(const k of t.optional??[])possible.add(k);
    }
    for(const [k,due] of Object.entries(state.due)){
      if(due===null)continue;
      const l=d.leases[k];
      required.add('lease/'+k);required.add('item/'+k);required.add('resource/'+l.reserve);
      participants.add(d.items[k].owner);
      if([...matched].some(a=>core.index.get(a).effects.some(e=>['advance','nextMorning'].includes(e.kind))))addCommand(l.returnAction+'/'+k);
    }
    for(const e of events){
      for(const step of e.steps)addCommand(keyOf(step));
      for(const c of e.changes)required.add(field(c));
    }
    const rows=core.rows(state),query=rows.filter(r=>readable.has(r.key)&&(required.has(r.key)||possible.has(r.key)));
    const selected=rows.filter(r=>required.has(r.key));
    validate(required.size===selected.length&&selected.every(r=>readable.has(r.key)));
    const optional=[],omitted=new Set();
    for(const row of query){
      if(required.has(row.key)||!possible.has(row.key))continue;
      if(count([...optional,row].map(take))<=optionalBytes)optional.push(row);
      else omitted.add(row.section);
    }
    const actions=d.actions.map(a=>({actionId:a.actionId,targetId:a.targetId,label:a.label,...(a.quantity?{quantity:a.quantity}:{})}));
    return {actions,query,selected:[...selected,...optional],required,participants,matched,omitted:[...omitted]};
  }
  function project({state,input,events,revision,turn,receipts,identities,perspective,action=false}){
    const current=events.filter(e=>e.forTurn===turn);
    const s=scope(state,input,current);
    const needed=new Set(s.required),prior=[];
    // Keep only the last relevant step per matter, never the neighbouring
    // parts of a combined action or a discarded alternative.
    for(const e of current)for(const c of e.changes)needed.delete(field(c));
    const touched=new Set();
    for(let i=events.length-1;i>=0&&prior.length<4;i--){
      const e=events[i];
      if(e.forTurn>=turn||e.stateRevision>revision)continue;
      for(const c of [...e.changes].reverse()){
        const k=field(c);
        if(!needed.delete(k)||k==='clock'||k==='place'||prior.length>=4)continue;
        const key=e.stateRevision+'.'+c.step;
        if(!touched.has(key)){
          prior.unshift(ref(e,e.steps[c.step-1],c.step-1));touched.add(key);
        }
      }
    }
    const procedures=[];
    for(const k of s.matched){
      const a=core.index.get(k),terms={action:a.label};
      const minutes=a.effects.filter(e=>e.kind==='advance').reduce((n,e)=>n+e.minutes,0);
      if(minutes)terms.minutes=minutes;
      const buy=a.extra?.find(e=>e.kind==='purchase');
      if(buy)terms.unitPrice=buy.price+' '+d.resources[buy.wallet].unit;
      if(a.closeMinute!==undefined)terms.closes=clockText(a.closeMinute);
      if(a.quantity)terms.quantity=a.quantity;
      try{core.single(state,{actionId:a.actionId,targetId:a.targetId});}
      catch(error){terms.blockedNow=error.reason||error.code;}
      procedures.push(terms);
    }
    const names=new Set([...s.participants].map(id=>d.actors[id]));
    const observers=perspective.observers.filter(o=>names.has(o.name)).map(o=>({name:o.name,known:o.known.slice(-3)}));
    const scene={version:sceneVersion,turn,revision,values:[...identities,...s.selected.map(take)],receipts,prior,
      ...(procedures.length?{procedures}:{}),
      ...(!action&&observers.length?{observers}:{}),...(s.omitted.length?{query:s.omitted}:{})};
    return bounded(scene,{bytes:32768,depth:12});
  }
  return {scope,project};
}
