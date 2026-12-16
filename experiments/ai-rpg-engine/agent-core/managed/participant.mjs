import {bounded,clone,hash,id,keys,need} from '../contracts.mjs';
import {actionKey,eventKey} from './disclosure.mjs';
import {clockText} from './rules.mjs';
import {checkDirectShape,directVersion} from './direct-pack.mjs';

export const participantVersion='managed-participant/1';
export const participantInstruction=[
  '只为给定人物决定是否愿意参与当前这一件事。目标是本人考虑的偏好，不能推断他人的意愿或未见事实。',
  '仅用 evidence 中的本人见闻，在 choices 中选一个 id。意愿不代表已执行。不得发出动作、台词或追加要求。',
  '只返回一个 JSON 对象，含 choice 和 basis。basis 恰好列出本次给定的全部见闻 ref，不可重复。'
].join('\n');

const valid=x=>need(x,'PARTICIPANT_CONFIG');
const intact=x=>need(x,'PARTICIPANT_STALE');
const short=s=>typeof s==='string'&&s.trim()&&s.length<=150;
const blocked=reason=>{throw Object.assign(Error('PARTICIPANT_REQUIRED'),{code:'PARTICIPANT_REQUIRED',status:409,reason});};
const args=({actionId,targetId})=>({actionId,targetId});
const status=row=>row?.answer?.choice??row?.phase??'unasked';
const messages={
  unknown:'本次询问的结果还未核实。不能据此办理，也不会重新询问。',
  invalid:'这次答复缺少可核对的依据。未取得有效决定。',
  unasked:'尚未表态',ready:'已经看过，可以再问一次。'
};

// One bounded negotiation per registered offer. The card supplies identities,
// action keys, timing, policy and copy. No player text is interpreted here.
function timedPolicy(p,d,w){
  const actions=new Map(p.actions.map(a=>[actionKey(a),a]));
  valid(d&&w&&!p.offer&&id(d.actor)&&d.actor!=='player'&&Object.hasOwn(p.actors,d.actor)&&
    ['fixed','task'].includes(d.mode)&&short(d.goal)&&short(d.ask)&&short(d.subject)&&
    new Set([d.offer,d.inspect,d.exchange]).size===3);
  const offer=actions.get(d.offer),inspect=actions.get(d.inspect),exchange=actions.get(d.exchange);
  const activates=e=>e.kind==='stage'&&e.id===w.stage&&e.to===w.open;
  const isOpen=a=>a&&!a.reserved&&!a.afterOffer&&a.requires.some(c=>c.kind==='stage'&&c.id===w.stage&&c.is===w.open);
  const before=offer?.requires.find(c=>c.kind==='stage'&&c.id===w.stage)?.is;
  valid(before&&![w.open,w.closed].includes(before)&&
    offer.effects.some(activates)&&isOpen(inspect)&&isOpen(exchange)&&
    exchange.effects.some(e=>e.kind==='stage'&&e.id===w.stage&&![w.open,w.closed,before].includes(e.to))&&
    inspect.effects.every(e=>e.kind==='advance'||(e.kind==='stage'&&e.id!==w.stage))&&
    inspect.effects.filter(e=>e.kind==='advance').length===1);
  // Only these two commands may respectively start and complete this agreement.
  for(const a of p.actions)for(const e of a.effects)if(e.kind==='stage'&&e.id===w.stage){
    if(activates(e))valid(a===offer);
    else if(a!==exchange)valid(!a.requires.some(c=>c.kind==='stage'&&c.id===w.stage&&[w.open,w.closed].includes(c.is)));
  }
  const labels=d.labels;
  valid(labels&&Object.keys(labels).length===3);
  valid(['accept','decline','inspect'].every(k=>short(labels?.[k]))&&
    ['accept','inspect','decline'].includes(d.first)&&['accept','decline'].includes(d.second));
  return {offer,inspect,exchange};
}

export function createParticipant(definition,rule,knowledge){
  const p=clone(definition),d=p.participant,w=p.window;
  const direct=d?.kind==='direct';
  let exchange,inspect;
  if(direct){
    valid(id(d.actor)&&d.actor!=='player'&&Object.hasOwn(p.actors,d.actor)&&
      short(d.ask)&&short(d.subject)&&short(d.labels?.accept)&&short(d.labels?.decline));
    exchange=checkDirectShape(p).perform;
  }else ({exchange,inspect}=timedPolicy(p,d,w));
  const labels=d.labels,requestKey=direct?d.request:d.offer;
  const minutes=direct?null:inspect.effects.find(e=>e.kind==='advance').minutes;
  const name=p.actors[d.actor];
  const byKey=k=>k===actionKey(exchange)?'accept':!direct&&k===d.inspect?'inspect':null;
  function stage(ledger){
    const rows=ledger.intents,latest=rows.at(-1);
    if(status(latest)==='inspect'&&ledger.events.some(e=>e.stateRevision>latest.ticket.revision&&actionKey(e.action)===d.inspect))
      return 'ready';
    return status(latest);
  }
  function publicView(ledger){
    if(!ledger.events.some(e=>actionKey(e.action)===requestKey))return null;
    const phase=stage(ledger),values=ledger.state.stages;
    const state=direct
      ?values.use==='done'?'completed':values.session==='open'?'active':'ended'
      :values[w.stage]===w.open?'active':values[w.stage]===w.closed?'expired':'completed';
    const history=ledger.intents.map(x=>({turn:x.ticket.turn,at:clockText(x.ticket.clock),
      phase:status(x),text:labels[status(x)]??messages[status(x)],source:x.ticket.sources.map(s=>s.number)}));
    const potential=state==='active'&&['ready','unasked'].includes(phase);
    let reason=null;
    if(potential){
      try{rule.evaluate(ledger.state,args(exchange));}
      catch(error){
        // Ineligible on the host side is neither assent nor a refusal.
        if(!error.reason&&!['STATE_INITIAL_VALUE_REQUIRED','STATE_INSUFFICIENT','STATE_BOUND_EXCEEDED','STATE_NUMBER_OVERFLOW'].includes(error.code))throw error;
        reason=error.reason??'目前不满足办理条件。';
      }
    }
    const next=state==='active'&&(phase==='accept'?exchange:phase==='inspect'?inspect:null);
    return {name,subject:d.subject,ask:d.ask,mode:d.mode,phase,state,history,
      ...(direct?{kind:'direct'}:{minutes,until:clockText(w.at)}),
      text:state==='ended'?'本场已经结束。':state==='expired'?'本次条件已经失效。':state==='completed'?'双方已确认并办理。':labels[phase]??messages[phase],
      canAsk:potential&&!reason,reason,next:next?args(next):null};
  }

  function freeze(ledger,session,turn,operationId){
    const phase=stage(ledger),again=phase==='ready';
    need(publicView(ledger)?.canAsk&&turn>1,'PARTICIPANT_UNAVAILABLE');
    const revision=ledger.stateRevision;
    // The next question is bound to *observed* evidence, even if the
    // original story turn is now outside the active history window.
    const observed=knowledge(ledger,turn,revision,d.actor).options.find(item=>item.id===d.actor);
    need(observed,'PARTICIPANT_NO_SOURCE');
    const sources=[],evidence=[];
    for(const key of again?[d.offer,d.inspect]:[requestKey]){
      const events=ledger.events.filter(e=>actionKey(e.action)===key);
      need(events.length===1,'PARTICIPANT_NO_SOURCE');
      const evt=events[0],index=observed.links.findIndex(l=>l.origin.kind==='direct'&&l.origin.event===eventKey(evt));
      need(index>=0,'PARTICIPANT_NO_SOURCE');
      const link=observed.links[index];
      sources.push({key:link.key,number:evt.stateRevision,event:eventKey(evt)});
      evidence.push({...observed.brief.known[index],ref:'k'+(evidence.length+1)});
    }
    // Check executable preconditions before considering either policy.
    const choices=[];
    for(const choice of direct||again?['accept','decline']:['accept','inspect','decline']){
      if(choice!=='decline'){
        try{rule.evaluate(ledger.state,args(choice==='accept'?exchange:inspect));}
        catch(e){if(e.code==='ACTION_PRECONDITION')continue;throw e;}
      }
      choices.push({id:choice,label:labels[choice],...(choice==='inspect'?{minutes}:{})});
    }
    const fixed=direct?d.answer:again?d.second:d.first;
    const selected=choices.some(c=>c.id===fixed)?fixed:'decline';
    const input=direct?{name,subject:d.subject,scope:d.allow,now:clockText(ledger.state.clock),evidence,choices}:
      {name,goal:d.goal,subject:d.subject,now:clockText(ledger.state.clock),until:clockText(w.at),evidence,choices};
    const request={messages:[{role:'system',content:participantInstruction},{role:'user',content:JSON.stringify(input)}]};
    bounded(request,{bytes:8192,depth:7});
    const frame={version:direct?directVersion:participantVersion,session,turn,operationId,revision,clock:ledger.state.clock,
      actor:d.actor,mode:d.mode,sources,inputHash:hash(request),previous:ledger.intents.at(-1)?.key??null};
    const ticket={...frame,stamp:hash([frame,ledger.binding,ledger.state])};
    const dispatch=d.mode==='task'&&choices.length>1;
    const required=evidence.map(x=>x.ref);
    function resolve(answer,unknown=false){
      let result;
      if(unknown||direct&&fixed==='unknown'){
        intact(dispatch||direct&&fixed==='unknown');
        result={phase:'unknown',answer:null};
      }else if(!dispatch){
        result={phase:'decided',answer:{choice:selected,basis:required}};
      }else{
        try{
          bounded(answer,{bytes:512,depth:3});
          keys(answer,['choice','basis']);
          const {choice,basis}=answer;
          need(choices.some(c=>c.id===choice)&&Array.isArray(basis)&&basis.length===required.length&&
            new Set(basis).size===basis.length&&required.every(v=>basis.includes(v)),'PARTICIPANT_RESPONSE');
          result={phase:'decided',answer:clone(answer)};
        }catch{result={phase:'invalid',answer:null};}
      }
      return {ticket,...result,key:hash([ticket,result])};
    }
    return {request:dispatch?request:null,resolve};
  }

  function verify(ledger,states,turnCount,sessionId){
    const rows=ledger.intents;
    intact(Array.isArray(rows)&&rows.length<=(direct?1:2));
    for(const [i,row] of rows.entries()){
      const {ticket:t}=row,rev=t?.revision;
      intact(t&&Number.isSafeInteger(t.turn)&&t.turn>1&&t.turn<=turnCount+1&&short(t.operationId)&&
        short(t.session)&&Number.isSafeInteger(rev)&&rev>0&&rev<states.length&&
        ledger.events[rev-1].forTurn<=t.turn&&(!ledger.events[rev]||ledger.events[rev].forTurn>=t.turn)&&
        (!i||rev>rows[0].ticket.revision&&t.turn>=rows[0].ticket.turn&&t.operationId!==rows[0].ticket.operationId));
      const prefix={...ledger,state:states[rev],stateRevision:rev,events:ledger.events.slice(0,rev),intents:rows.slice(0,i)};
      const task=freeze(prefix,t.session,t.turn,t.operationId);
      intact(hash(row)===hash(task.resolve(row.answer,row.phase==='unknown')));
      // Branches inherit facts, never executable operation handles.
      if(sessionId===t.session){
        const outcome=ledger.operations[t.operationId]?.result;
        intact(outcome?.phase===status(row)&&outcome.status===(row.phase==='unknown'?'unconfirmed':row.phase));
      }
    }
  }
  function restriction(ledger,key){
    const required=byKey(key);
    if(!required)return null;
    const current=publicView(ledger);
    if(current?.state!=='active')return '这项安排目前无效。';
    if(current.phase===required)return null;
    if(current.phase==='decline')return name+'已婉拒。';
    if(['unknown','invalid'].includes(current.phase))return current.text;
    return required==='inspect'?'对方尚未提出这项要求。':'还没有取得'+name+'对当前条件的同意。';
  }
  function filterActions(ledger,rows){
    return rows.map(row=>{
      if(row.reason)return row;
      const reason=restriction(ledger,actionKey(row));
      return reason?{...args(row),label:row.label,reason}:row;
    });
  }
  // Bind the exact choice to the proposal. A later choice cannot retroactively
  // authorize this event, even when both occurred in one narrative turn.
  function bind(ledger,r,turn,proposal){
    const key=actionKey(proposal.action);
    if(!byKey(key))return proposal;
    const prefix={...ledger,state:r.state,events:ledger.events.slice(0,r.stateRevision),
      intents:ledger.intents.filter(x=>x.ticket.revision<=r.stateRevision&&x.ticket.turn<=turn)};
    const reason=restriction(prefix,key);
    if(reason)blocked(reason);
    const {hash:_,...base}=proposal;
    const body={...base,participant:prefix.intents.at(-1).key};
    return {...body,hash:hash(body)};
  }
  return Object.freeze({freeze,verify,actions:filterActions,bind,view:publicView});
}
