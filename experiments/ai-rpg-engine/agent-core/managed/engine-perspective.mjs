import {bounded,need} from '../contracts.mjs';
import {clockText} from './rules.mjs';
import {keyOf} from './engine-domains.mjs';

// Event-derived observations are rebuilt at the sub-step boundary. A reference
// never transports the private costs or the text of later commands.
export function enginePerspective(rules){
  const d=rules.definition,profiles=d.profiles??{};
  for(const [k,o] of Object.entries(profiles)){
    need(Object.hasOwn(d.actors,k)&&typeof o.style==='string'&&o.style.trim(),'ENGINE_ACTOR');
    if(o.present)need(Object.hasOwn(d.stages,o.present.stage)&&
      Object.hasOwn(d.stages[o.present.stage].values,o.present.is),'ENGINE_PRESENCE');
  }
  for(const a of d.actions)for(const k of Object.keys(a.seen??{}))need(Object.hasOwn(profiles,k),'ENGINE_ACTOR');
  return (ledger,turn)=>{
    need(Number.isSafeInteger(turn)&&turn>=1,'MANAGED_TURN');
    const known=new Map(Object.keys(profiles).map(k=>[k,[]]));
    const latest=new Map(),stages=rules.initial().stages;
    for(const e of ledger.events){
      if(e.forTurn>turn)break;
      for(const [i,step] of e.steps.entries()){
        const command=rules.index.get(keyOf(step));
        const via={number:e.stateRevision,step:i+1,at:clockText(step.end),action:step.label};
        for(const change of e.changes.filter(c=>c.step===i+1)){
          if(change.group==='stages')stages[change.key]=change.after;
          if(change.group==='resources'&&d.relations[change.key]){
            latest.set(change.key,{topic:change.label,result:change.to,via:[via]});
          }
        }
        for(const [k,line] of Object.entries(command.seen??{})){
          const filter=profiles[k].present;
          if(filter&&stages[filter.stage]!==filter.is)continue;
          const text=line+(step.late===null?'':step.late?'逾期归还。':'按期归还。');
          const list=known.get(k);
          list.push({source:'亲见 · '+e.stateRevision+'.'+(i+1),text,time:via.at});
          if(list.length>12)list.shift();
        }
      }
    }
    const observers=[...known].filter(([,facts])=>facts.length).map(([k,facts])=>({name:d.actors[k],known:facts}));
    return bounded({observers,reasons:[...latest.values()]},{bytes:32768,depth:8});
  };
}
