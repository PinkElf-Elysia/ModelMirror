import {bounded, clone, hash, need, validateBinding} from '../contracts.mjs';
import {prepare,verifyProposal} from '../actions/rules.mjs';
import {continuation, parseResult} from '../actions/protocol.mjs';

const format = 'rpg-managed-session/1';
const digest = ({digest:_, ...ledger}) => hash(ledger);
const seal = row => ({...row,digest:digest(row)});
const allowed=['query_local_state','prepare_action'];

export function initialize(binding,preset,rules) {
  validateBinding(binding);
  if(rules.needsParticipant)need(rules.disclosures&&rules.participant,'PARTICIPANT_CONFIG');
  return seal({format,binding:clone(binding),preset,state:rules.initial(),stateRevision:0,
    review:null,events:[],operations:{},...(rules.opportunity?{decision:null}:{}),...(rules.participant?{intents:[]}:{})});
}

// Replay a prefix at a story boundary. Local actions never fabricate chat turns.
// The next successful story consumes the events for that ordinal. Failed sends
// leave the ordinal untouched, including after restart.
export function atTurn(ledger,rules,turn) {
  let state=rules.initial(), revision=0;
  const current=[];
  for(const event of ledger.events) {
    if(event.forTurn>turn) break;
    for(const c of event.changes) {
      const dst=c.group==='clock'||c.group==='place'?state:state[c.group];
      need(Object.hasOwn(dst,c.key) && dst[c.key]===c.before,'MANAGED_HISTORY');
      dst[c.key]=c.after;
    }
    revision++;
    if(event.forTurn===turn) current.push(event);
  }
  return {state,revision,current};
}

// For communication, pin both the normal rule estimate and the exact
// provenance available before the event. A receipt never grants by itself.
function checkedProposal(r,rules,action,after,ledger,turn) {
  if(rules.opportunity?.isReserved(action)){
    const d=ledger.decision;
    need(d&&d.ticket.turn===turn&&['review','accepted'].includes(d.phase),'OPPORTUNITY_STALE');
    const offer=rules.opportunity.proposal(r,d);
    need(hash(offer.action)===hash(action),'OPPORTUNITY_STALE');
    return offer;
  }
  const p=prepare(r,rules.rule,action);
  const bound=rules.disclosures.bind(p,after,ledger.events.slice(0,r.stateRevision),ledger.voices.lines,turn);
  return rules.participant?rules.participant.bind(ledger,r,turn,bound):bound;
}

export function verifyLedger(ledger,rules,binding,turnCount,sessionId=null) {
  need(ledger?.format===format && ledger.digest===digest(ledger) &&
    hash(ledger.binding)===hash(binding),'MANAGED_BINDING');
  need(Array.isArray(ledger.events) && ledger.stateRevision===ledger.events.length,'MANAGED_HISTORY');
  let state=rules.initial(),previous=1,decisionBase=null;
  if(rules.needsParticipant)need(rules.disclosures&&rules.participant,'PARTICIPANT_CONFIG');
  const states=rules.participant?[state]:null;
  if(states)need(Array.isArray(ledger.intents)&&ledger.intents.length<=2,'PARTICIPANT_STALE');
  else need(!Object.hasOwn(ledger,'intents'),'MANAGED_HISTORY');
  for(const [index,e] of ledger.events.entries()) {
    need(e.stateRevision===index+1 && Number.isSafeInteger(e.forTurn) &&
      e.forTurn>=previous && e.forTurn<=turnCount+1 && hash(state)===e.beforeHash,'MANAGED_HISTORY');
    const out=rules.rule.evaluate(state,e.action);
    need(e.ruleVersion===rules.rule.version && e.start===state.clock && e.end===out.state.clock &&
      hash(out.changes)===hash(e.changes) && out.result.label===e.label &&
      hash(out.state)===e.afterHash,'MANAGED_HISTORY');
    if(rules.engine){
      const r={id:e.sessionId,binding,state,stateRevision:index};
      const ticket=rules.engine.review(r,e.plan.origin,e.plan.choice);
      need(!ticket.engine.options.length&&ticket.proposal.hash===e.proposalHash&&
        hash(e.action)===hash(ticket.proposal.action)&&hash(e.steps)===hash(out.result.steps),'MANAGED_HISTORY');
    }
    if(rules.disclosures){
      const r={id:e.sessionId,binding,state,stateRevision:index};
      const p=checkedProposal(r,rules,e.action,out.state,ledger,e.forTurn);
      need((p.participant===undefined&&!Object.hasOwn(e,'participant'))||
        (typeof p.participant==='string'&&p.participant===e.participant),'PARTICIPANT_STALE');
      need(e.proposalHash===p.hash&&hash(e.disclosure??null)===hash(p.disclosure??null),'DISCLOSURE_HISTORY');
    }
    state=out.state;previous=e.forTurn;
    states?.push(state);
    if(ledger.decision?.ticket?.revision===index+1)decisionBase=state;
  }
  need(hash(state)===hash(ledger.state),'MANAGED_STATE');
  if(states)rules.participant.verify(ledger,states,turnCount,sessionId);
  if(rules.opportunity)rules.opportunity.verify(ledger,decisionBase,turnCount);
  else need(!Object.hasOwn(ledger,'decision'),'MANAGED_HISTORY');
  if(ledger.review){
    const p=ledger.review.proposal;
    need(p.stateRevision===ledger.stateRevision,'ACTION_STALE');
    if(rules.engine)rules.engine.check({id:sessionId,binding,state,stateRevision:ledger.stateRevision},ledger.review);
    if(rules.disclosures){
      const r={id:sessionId,binding,state,stateRevision:ledger.stateRevision};
      const out=verifyProposal(r,rules.rule,p);
      need(hash(p)===hash(checkedProposal(r,rules,p.action,out.state,ledger,turnCount+1)),'DISCLOSURE_STALE');
    }
  }
}

// Keep provenance of adopted events but never inherit executable operations,
// unresolved proposals, or events beyond the chosen turn.
export function forkLedger(ledger,rules,turn) {
  const {state,revision}=atTurn(ledger,rules,turn);
  return seal({...ledger,state,stateRevision:revision,events:clone(ledger.events.slice(0,revision)),
    ...(rules.participant?{intents:clone(ledger.intents.filter(d=>d.ticket.turn<=turn))}:{}),
    ...(rules.opportunity?{decision:ledger.decision?.ticket.turn<=turn?clone(ledger.decision):null}:{}),
    review:null,operations:{},...(ledger.voices?{voices:{draft:null,
      lines:clone(ledger.voices.lines.filter(line=>line.turn<=turn))}}:{})});
}

// Eligibility has to match the local desk, including required sources.
// Never send preview excerpts, message bodies or citation links to a tool.
export function availableActions(rules,ledger,turn) {
  const rows=rules.disclosures?rules.disclosures.available(rules,ledger,turn):rules.actions(ledger.state);
  return rules.participant?rules.participant.actions(ledger,rows):rows;
}
export function queryScope(rules,ledger,turn,sessionId) {
  const r={id:sessionId,binding:ledger.binding,state:ledger.state,stateRevision:ledger.stateRevision};
  if(rules.disclosures)r.registeredActions=availableActions(rules,ledger,turn)
    .map(({preview,...choice})=>choice);
  return r;
}

function toolRun(registry,r,name,args,counts) {
  const result=registry.execute(name,args,r,{allowed,counts});
  counts[name]=(counts[name]??0)+1;
  return result.output;
}

// The same port accepts a native read followed by one proposal, or just a
// proposal. Never executes an action on the assistant's authority.
export async function interpret(r,rules,input,model) {
  need(typeof input==='string' && !!input.trim() && input.length<=2000,'ACTION_INPUT');
  const registry=rules.registry, counts={}, trace=[];
  if(rules.engine?.scope)r.scope=rules.engine.scope(r.state,input);
  const choices=(r.scope?.actions??(rules.participant?r.registeredActions.filter(a=>!a.reason):rules.actions(r.state))).map(({actionId,targetId,label,quantity})=>({actionId,targetId,label,...(quantity?{quantity}:{})}));
  let request={messages:[
    {role:'system',content:(rules.engine?'只按最后一句的明确授权和顺序转交一至四步，包含后续条件由前一步满足的步骤。否定、询价、假设、授权不足或不明确时先澄清。不得确认执行。可选行动 ':'仅解释一项明确行动。询价、否定、多个行动或目标不明时先澄清。没有执行权限。可选行动 ')+JSON.stringify(choices)},
    {role:'user',content:input}],tools:registry.tools(),tool_choice:'auto'};
  for(let stage=0;stage<2;stage++) {
    const result=await model(clone(request));
    bounded(result,{bytes:32768,depth:12});
    const parsed=parseResult(result,request.tools);
    if(parsed.kind==='final') return {status:'clarify',reason:parsed.receipt.text.slice(0,240),trace};
    const {name,args,callId,message}=parsed;
    need(!trace.some(row=>row.callId===callId),'NATIVE_CALL');
    trace.push({callId,name,args:clone(args)});
    let output;
    try{output=toolRun(registry,r,name,args,counts);}
    catch(error) {
      const reason=refusal(error);
      if(!reason) throw error;
      trace.at(-1).error=error.code;
      return {status:'blocked',reason,trace};
    }
    if(name==='prepare_action') return {status:'review',proposal:output,trace};
    trace.at(-1).result=output;
    request=continuation(request,message,output,registry.tools(['prepare_action']));
  }
  need(false,'NATIVE_TOOL_LIMIT');
}

function refusal(error) {
  return error.reason||({STATE_INITIAL_VALUE_REQUIRED:'初值未设定，无法结算',STATE_INSUFFICIENT:'可用数量或余额不足',
    STATE_BOUND_EXCEEDED:'已达上限',STATE_NUMBER_OVERFLOW:'数值超出范围',ACTION_ALREADY_DONE:'已经完成'})[error.code];
}

export function recordOperation(ledger,id,requestHash,result) {
  need(!Object.hasOwn(ledger.operations,id),'STATE_OPERATION_COLLISION');
  return seal({...ledger,operations:{...ledger.operations,[id]:{requestHash,result:clone(result)}}});
}

// A durable unknown result is written before the optional dispatch. Even if
// the caller loses the final response, the opportunity cannot be redrawn.
export function beginOpportunity({ledger,rules,sessionId,turnCount,data}) {
  const chooser=rules.opportunity;
  need(chooser&&!ledger.decision,'OPPORTUNITY_UNAVAILABLE');
  need(!ledger.review&&!ledger.voices?.draft&&turnCount>0,'OPPORTUNITY_STALE');
  const op=data.operationId,requestHash=hash({kind:'explore',data});
  const r={id:sessionId,state:ledger.state,stateRevision:ledger.stateRevision,binding:ledger.binding};
  const frame=chooser.freeze(r,ledger.events,turnCount+1,op,data.goal);
  function finish(answer,unknown=false) {
    const d={ticket:frame.ticket,phase:'unknown',answer:null};
    let review=null,result={status:'unconfirmed',reason:'选择结果未核实。机会已保留原编号，不会重发。可以继续剧情。'};
    if(!unknown){
      try {d.answer=chooser.validateChoice(frame,frame.dispatch?answer:frame.fixed);}
      catch(e){
        if(!frame.dispatch)throw e;
        d.phase='invalid';
        result={status:'invalid',reason:'未取得合规的选择，原有安排不变。'};
      }
      if(d.answer?.choice===null){
        d.phase='none';
        result={status:'none',reason:'保持原有安排，未新增行动。'};
      }else if(d.answer){
        d.phase='review';
        review={proposalId:op,proposal:chooser.proposal(r,d),input:null};
        result={status:'review',proposalId:op,trace:[]};
      }
    }
    return {ledger:recordOperation({...ledger,decision:d,review},op,requestHash,result),result};
  }
  return {request:frame.dispatch?clone(frame.request):null,finish};
}

// Decisions constrain this transaction; they are not speech or world events.
export function beginParticipant({ledger,rules,sessionId,turnCount,data}) {
  need(rules.participant&&!ledger.review&&!ledger.voices?.draft,'PARTICIPANT_UNAVAILABLE');
  const op=data.operationId,requestHash=hash({kind:'ask-participant',data});
  const task=rules.participant.freeze(ledger,sessionId,turnCount+1,op);
  function finish(answer,unknown=false){
    const row=task.resolve(answer,unknown);
    const next={...ledger,intents:[...ledger.intents,row]};
    const view=rules.participant.view(next);
    const result={status:row.phase==='unknown'?'unconfirmed':row.phase==='invalid'?'invalid':'decided',
      reason:view.text,phase:view.phase};
    return {ledger:recordOperation(next,op,requestHash,result),result};
  }
  return {request:task.request,finish};
}

export async function transition({ledger,rules,sessionId,turnCount,kind,data,model}) {
  const r={id:sessionId,binding:ledger.binding,state:ledger.state,stateRevision:ledger.stateRevision};
  if(rules.needsParticipant)need(rules.disclosures&&rules.participant,'PARTICIPANT_CONFIG');
  const op=data.operationId;
  let next={...ledger},result;
  if(kind==='propose') {
    need(!ledger.review,'ACTION_REVIEW_PENDING');
    if(Object.hasOwn(data,'input')) result=await interpret(queryScope(rules,ledger,turnCount+1,sessionId),rules,data.input,model);
    else {
      try {
        result={status:'review',proposal:toolRun(rules.registry,rules.participant?queryScope(rules,ledger,turnCount+1,sessionId):r,'prepare_action',rules.engine&&!Object.hasOwn(data.action??{},'steps')?{steps:[data.action]}:data.action,{}),trace:[]};
      } catch(error) {
        const reason=refusal(error);
        if(!reason) throw error;
        result={status:'blocked',reason,trace:[]};
      }
    }
    if(result.status==='review'&&rules.disclosures) {
      try {
        const p=result.proposal;
        const out=verifyProposal(r,rules.rule,p);
        result.proposal=checkedProposal(r,rules,p.action,out.state,ledger,turnCount+1);
      } catch(error) {
        if(!['DISCLOSURE_SOURCE','PARTICIPANT_REQUIRED'].includes(error.code))throw error;
        result={status:'blocked',reason:error.reason,trace:result.trace};
      }
    }
    if(result.status==='review') {
      const ticket=rules.engine?rules.engine.review(r,result.proposal.action):{proposal:result.proposal};
      next.review={proposalId:op,...ticket,input:data.input??null};
      result={status:'review',proposalId:op,trace:result.trace};
    }
    result.input=data.input??null;
  } else {
    const review=ledger.review, p=review?.proposal;
    need(review && review.proposalId===data.proposalId && p.hash===data.proposalHash,'ACTION_STALE');
    if(rules.engine)rules.engine.check(r,review,kind==='confirm');
    next.review=null;
    if(p.opportunity){
      need(ledger.decision?.phase==='review'&&ledger.decision.ticket.stamp===p.opportunity,'OPPORTUNITY_STALE');
      next.decision={...ledger.decision,phase:kind==='cancel'?'cancelled':'accepted'};
    }
    if(kind==='choose'){
      need(rules.engine&&review.engine.options.length&&review.engine.options.some(x=>x.key===data.choice),'ACTION_STALE');
      next.review={proposalId:op,input:review.input,...rules.engine.review(r,review.engine.origin,data.choice)};
      result={status:'review',proposalId:op,trace:[],input:review.input};
    }else if(kind==='cancel') result={status:'cancelled',proposalId:review.proposalId};
    else {
      need(kind==='confirm','ACTION_UNSUPPORTED');
      const out=verifyProposal(r,rules.rule,p);
      if(rules.disclosures)need(hash(p)===hash(checkedProposal(r,rules,p.action,out.state,ledger,turnCount+1)),'DISCLOSURE_STALE');
      const event={operationId:op,sessionId,proposalId:review.proposalId,proposalHash:p.hash,
        ...(p.disclosure?{disclosure:p.disclosure}:{}),...(p.participant?{participant:p.participant}:{}),
        ...(rules.engine?{steps:out.result.steps,plan:{origin:review.engine.origin,choice:review.engine.choice}}:{}),
        action:p.action,label:out.result.label,ruleVersion:p.ruleVersion,forTurn:turnCount+1,
        start:r.state.clock,end:out.state.clock,
        beforeHash:p.stateHash,afterHash:hash(out.state),stateRevision:r.stateRevision+1,changes:out.changes};
      next={...next,state:out.state,stateRevision:event.stateRevision,events:[...ledger.events,event]};
      result={status:'executed',receipt:event,input:review.input};
    }
  }
  return {ledger:recordOperation(next,op,hash({kind,data}),result),result};
}
