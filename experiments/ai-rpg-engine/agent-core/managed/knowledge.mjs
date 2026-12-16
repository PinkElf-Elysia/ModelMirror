import {clone,hash,need} from '../contracts.mjs';
import {actionKey,eventKey,present} from './disclosure.mjs';
import {clockText} from './rules.mjs';
import {speakerBrief} from './speech.mjs';

// Only verified prefixes enter this projection. The source map stays local:
// a speaker must not infer other actions from global ordinals or identifiers.
const at=e=>({event:eventKey(e),number:e.stateRevision,at:clockText(e.end)});
function select(rows,turn) {
  const recent=rows.filter(x=>x.turn===turn);
  const topics=new Set(recent.map(x=>x.topic));
  // Prefer recent events without reversing the excerpts of a single event.
  const prior=rows.filter(x=>x.turn!==turn).sort((a,b)=>b.source.observed.number-a.source.observed.number);
  const related=prior.filter(x=>topics.has(x.topic));
  const required=[...recent,...related];
  if(required.length>12)return {items:[],blocked:true};
  return {items:[...required,...prior.filter(x=>!topics.has(x.topic))].slice(0,12),blocked:false};
}

function direct(f,e,state,definition) {
  if(f.expiry&&!e.changes.some(c=>c.expiry))return null;
  if(f.held&&state.holders[f.held]!=='player')return null;
  const fact={source:'亲见',text:f.text};
  if(f.timed)fact.time=clockText(e.end);
  if(f.deadline){
    const change=e.changes.find(c=>c.group==='arrivals'&&c.key===f.deadline);
    need(change,'DISCLOSURE_ARRIVAL');
    fact.time=clockText(definition.deadlines[f.deadline].at)+' 约定 · '+change.to;
  }
  return fact;
}
function shared(part,e){
  const {source,text}=part,seen=clockText(e.end);
  const time=part.type==='document'?'记录 '+part.at+' · 见到凭据 '+seen:
    part.type==='quote'?'看到引语 '+seen:'听到说法 '+seen;
  return {source,text,time};
}

export function createKnowledge(rules,definition,profile,styles) {
  const {observers}=clone(profile), people=clone(styles);
  const {disclosures}=rules;
  return function knowledgeAt(ledger,turn,through=ledger.events.length,decisionActor=null) {
    need(Number.isSafeInteger(through)&&through>=0&&through<=ledger.events.length,'DISCLOSURE_REVISION');
    need(Number.isSafeInteger(turn)&&turn>=1,'MANAGED_TURN');
    const state=rules.initial(),memory=new Map(people.map(s=>[s.id,[]]));
    const history=[],current=[];
    function remember(e,id,topic,fact,origin){
      const source={observed:at(e),origin};
      const entries=memory.get(id),key=hash([id,topic,fact,source]);
      if(!entries.some(x=>x.key===key))entries.push({turn:e.forTurn,topic,fact,source,key});
    }
    for(const e of ledger.events){
      if(e.forTurn>turn||e.stateRevision>through)break;
      for(const c of e.changes)(c.group==='clock'?state:state[c.group])[c.key]=c.after;
      const action=actionKey(e.action);
      // Presence and held items are checked at observation, not at retrieval.
      for(const o of observers){
        if(!present(state,o.when))continue;
        for(const f of o.facts){
          if(f.after!==action)continue;
          const fact=direct(f,e,state,definition);
          if(fact)remember(e,o.id,f.topic??action,fact,{kind:'direct',...at(e)});
        }
      }
      if(!e.disclosure)continue;
      const {mark,preview,parts}=disclosures.describe(e.action,state,ledger.events.slice(0,e.stateRevision-1),ledger.voices.lines,e.forTurn);
      need(hash(mark)===hash(e.disclosure),'DISCLOSURE_HISTORY');
      const {recipient,kind,topic}=mark,visible=kind!=='seal'&&kind!=='deliver';
      if(kind==='deliver')remember(e,recipient,topic,{source:'亲收',text:'收到一份尚未展开的封套。',time:'收到 '+clockText(e.end)},
        {kind:'envelope',...at(e)});
      if(visible)for(const part of parts){
        remember(e,recipient,topic,shared(part,e),
          {kind:part.type,key:part.origin??eventKey(e),number:part.number??null,turn:part.turn??null});
      }
      // Player readback concerns only their own prior disclosures. Do not
      // export the source map or the hidden utterance context to the client.
      history.push({...preview,turn:e.forTurn,number:e.stateRevision,at:clockText(e.end)});
      if(e.forTurn===turn)current.push({kind,recipient:preview.recipient,...(visible?{parts:preview.parts}:{})});
    }
    const readable=[],options=[],blocked=[];
    for(const person of people){
      const o=observers.find(row=>row.id===person.id);
      if(!present(state,o.when))continue;
      const chosen=select(memory.get(o.id),turn);
      if(chosen.blocked){blocked.push(person.name);continue;}
      const known=chosen.items.map(x=>x.fact);
      readable.push({name:person.name,known});
      // Decision tasks may revisit a witnessed offer from a completed story.
      // Keep the fresh-observation rule for ordinary speech.
      if(turn<2||!known.length||(decisionActor!==o.id&&!chosen.items.some(x=>x.turn===turn)))continue;
      const brief={...speakerBrief(person,{name:o.name,known}),disclosure:true};
      const links=chosen.items.map((x,i)=>({ref:'k'+(i+1),key:x.key,...x.source}));
      options.push({id:o.id,brief,links});
    }
    return {observers:readable,options,history,current,blocked};
  };
}
