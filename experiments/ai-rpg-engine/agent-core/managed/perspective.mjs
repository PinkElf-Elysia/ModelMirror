import {bounded,clone,need} from '../contracts.mjs';
import {clockText} from './rules.mjs';
import {atTurn} from './ledger.mjs';

// Rules and visibility are reviewed content. A model, player claim, previous
// reply or memory entry can never add a source to either projection.
const key=a=>a.actionId+'/'+a.targetId;
const ref=e=>({number:e.stateRevision,action:e.label,at:clockText(e.end)});
const text=x=>typeof x==='string' && !!x.trim() && x.length<=160;
const check=ok=>need(ok,'MANAGED_PERSPECTIVE_INVALID');

export function createPerspective(rules,definition,profile) {
  bounded(profile,{bytes:16384,depth:8});
  const p=clone(profile), actions=new Map(definition.actions.map(a=>[key(a),a]));
  const stage=([k,...values])=>values.length>0 && Object.hasOwn(definition.stages,k) &&
    values.every(v=>Object.hasOwn(definition.stages[k].values,v));
  const isActive=(s,[k,...values])=>values.includes(s.stages[k]);
  check(Array.isArray(p.focus)&&p.focus.length<=4&&new Set(p.focus).size===p.focus.length);
  for(const k of p.focus)check(Object.hasOwn(definition.stages,k));
  check(Array.isArray(p.delays)&&p.delays.every(k=>actions.get(k)?.effects.every(e=>e.kind==='advance')));
  check(Array.isArray(p.observers)&&p.observers.length<=8);
  for(const role of p.observers) {
    check(text(role.name)&&Array.isArray(role.when)&&stage(role.when));
    check(Array.isArray(role.facts)&&role.facts.length<=12);
    for(const f of role.facts){
      check(actions.has(f.after)&&text(f.text));
      // Only the arrival, never the entire clock history, can be made visible.
      if(f.deadline)check(actions.get(f.after).effects.some(e=>e.kind==='arrive'&&e.id===f.deadline));
      if(f.held)check(Object.hasOwn(definition.items,f.held));
    }
  }
  // Re-evaluate the original route without a declared discretionary delay.
  // If another action becomes illegal the comparison is indeterminate.
  function alternative(events,id,tail) {
    let state=rules.initial();
    try {
      for(const e of events)if(!p.delays.includes(key(e.action)))state=rules.rule.evaluate(state,e.action).state;
      // Keep all later actions, including later waits. A different arrival
      // can invalidate an opportunity that only exists after closure.
      for(const e of tail)state=rules.rule.evaluate(state,e.action).state;
    } catch(error) {
      if(error.code!=='ACTION_PRECONDITION')throw error;
      return null;
    }
    return state.arrivals[id];
  }
  function reasons(events) {
    const reasons=[];
    for(const field of p.focus) {
      const related=events.filter(e=>e.changes.some(c=>c.group==='stages'&&c.key===field));
      if(!related.length)continue;
      const c=related.at(-1).changes.findLast(x=>x.group==='stages'&&x.key===field);
      reasons.push({topic:c.label,result:c.to,via:related.slice(-2).map(ref)});
    }
    for(const [id,d] of Object.entries(definition.deadlines)) {
      const end=events.findIndex(e=>e.changes.some(c=>c.group==='arrivals'&&c.key===id));
      if(end<0)continue;
      const route=events.slice(0,end+1), arrival=events[end].changes.find(c=>c.group==='arrivals'&&c.key===id);
      const row={topic:d.label,result:arrival.to,via:[ref(events[end])]};
      const delays=route.filter(e=>p.delays.includes(key(e.action)));
      const at=delays.length?alternative(route,id,definition.window?events.slice(end+1):[]):null;
      if(definition.window&&delays.length&&at===null){
        row.via=[...delays.slice(-2).map(ref),...row.via];
        row.comparison='不可比较。省去等候后，后续行动将不再满足原有条件。';
      }else if(at!==null && at<arrival.after) {
        const names=[...new Set(delays.map(e=>e.label))].join('、');
        row.via=[...delays.slice(-2).map(ref),...row.via];
        row.comparison='若省去「'+names+'」共 '+(arrival.after-at)+' 分钟，其余行动不变，抵达时间为 '+clockText(at)+'。';
      }
      reasons.push(row);
    }
    return reasons;
  }
  // This object can be passed to a character task on its own. No row values,
  // event labels, receipts, session identifiers, prompts or history are copied.
  function observations(state,events) {
    return p.observers.filter(o=>isActive(state,o.when)).map(o=>{
      const known=[];
      for(const f of o.facts) {
        const observed=events.findLast(e=>key(e.action)===f.after);
        if(!observed||f.expiry&&!observed.changes.some(c=>c.expiry))continue;
        if(f.held) {
          const change=events.slice(0,observed.stateRevision).flatMap(e=>e.changes)
            .findLast(c=>c.group==='holders'&&c.key===f.held);
          if((change?.after??definition.items[f.held].holder)!=='player')continue;
        }
        const fact={source:'亲见',text:f.text};
        if(f.deadline) {
          const change=observed.changes.find(c=>c.group==='arrivals'&&c.key===f.deadline);
          fact.time=clockText(definition.deadlines[f.deadline].at)+' 约定 · '+change.to;
        }
        known.push(fact);
      }
      return {name:o.name,known};
    });
  }
  return (ledger,turn)=>{
    need(Number.isSafeInteger(turn)&&turn>=1,'MANAGED_TURN');
    const {state,revision}=atTurn(ledger,rules,turn);
    const events=ledger.events.slice(0,revision);
    const view={reasons:reasons(events),observers:observations(state,events)};
    bounded(view,{bytes:16384,depth:8});
    return view;
  };
}
