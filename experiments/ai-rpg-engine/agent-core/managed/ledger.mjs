import {bounded, clone, hash, need, validateBinding} from '../contracts.mjs';
import {verifyProposal} from '../actions/rules.mjs';
import {continuation, parseResult} from '../actions/protocol.mjs';

const format = 'rpg-managed-session/1';
const digest = ({digest:_, ...ledger}) => hash(ledger);
const seal = row => ({...row,digest:digest(row)});
const allowed=['query_local_state','prepare_action'];

export function initialize(binding,preset,rules) {
  validateBinding(binding);
  return seal({format,binding:clone(binding),preset,state:rules.initial(),stateRevision:0,
    review:null,events:[],operations:{}});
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
      const dst=c.group==='clock'?state:state[c.group];
      need(Object.hasOwn(dst,c.key) && dst[c.key]===c.before,'MANAGED_HISTORY');
      dst[c.key]=c.after;
    }
    revision++;
    if(event.forTurn===turn) current.push(event);
  }
  return {state,revision,current};
}

export function verifyLedger(ledger,rules,binding,turnCount) {
  need(ledger?.format===format && ledger.digest===digest(ledger) &&
    hash(ledger.binding)===hash(binding),'MANAGED_BINDING');
  need(Array.isArray(ledger.events) && ledger.stateRevision===ledger.events.length,'MANAGED_HISTORY');
  let state=rules.initial(),previous=1;
  for(const [index,e] of ledger.events.entries()) {
    need(e.stateRevision===index+1 && Number.isSafeInteger(e.forTurn) &&
      e.forTurn>=previous && e.forTurn<=turnCount+1 && hash(state)===e.beforeHash,'MANAGED_HISTORY');
    const out=rules.rule.evaluate(state,e.action);
    need(e.ruleVersion===rules.rule.version && e.start===state.clock && e.end===out.state.clock &&
      hash(out.changes)===hash(e.changes) && out.result.label===e.label &&
      hash(out.state)===e.afterHash,'MANAGED_HISTORY');
    state=out.state;previous=e.forTurn;
  }
  need(hash(state)===hash(ledger.state),'MANAGED_STATE');
  if(ledger.review) need(ledger.review.proposal.stateRevision===ledger.stateRevision,'ACTION_STALE');
}

// Keep provenance of adopted events but never inherit executable operations,
// unresolved proposals, or events beyond the chosen turn.
export function forkLedger(ledger,rules,turn) {
  const {state,revision}=atTurn(ledger,rules,turn);
  return seal({...ledger,state,stateRevision:revision,events:clone(ledger.events.slice(0,revision)),
    review:null,operations:{},...(ledger.voices?{voices:{draft:null,
      lines:clone(ledger.voices.lines.filter(line=>line.turn<=turn))}}:{})});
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
  const choices=rules.actions(r.state).map(({actionId,targetId,label})=>({actionId,targetId,label}));
  let request={messages:[
    {role:'system',content:'仅解释一项明确行动。询价、否定、多个行动或目标不明时先澄清。没有执行权限。可选行动 '+JSON.stringify(choices)},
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

export async function transition({ledger,rules,sessionId,turnCount,kind,data,model}) {
  const r={id:sessionId,binding:ledger.binding,state:ledger.state,stateRevision:ledger.stateRevision};
  const op=data.operationId;
  let next={...ledger},result;
  if(kind==='propose') {
    need(!ledger.review,'ACTION_REVIEW_PENDING');
    if(Object.hasOwn(data,'input')) result=await interpret(r,rules,data.input,model);
    else {
      try {
        result={status:'review',proposal:toolRun(rules.registry,r,'prepare_action',data.action,{}),trace:[]};
      } catch(error) {
        const reason=refusal(error);
        if(!reason) throw error;
        result={status:'blocked',reason,trace:[]};
      }
    }
    if(result.status==='review') {
      next.review={proposalId:op,proposal:result.proposal,input:data.input??null};
      result={status:'review',proposalId:op,trace:result.trace};
    }
    result.input=data.input??null;
  } else {
    const review=ledger.review, p=review?.proposal;
    need(review && review.proposalId===data.proposalId && p.hash===data.proposalHash,'ACTION_STALE');
    next.review=null;
    if(kind==='cancel') result={status:'cancelled',proposalId:review.proposalId};
    else {
      need(kind==='confirm','ACTION_UNSUPPORTED');
      const out=verifyProposal(r,rules.rule,p);
      const event={operationId:op,sessionId,proposalId:review.proposalId,proposalHash:p.hash,
        action:p.action,label:out.result.label,ruleVersion:p.ruleVersion,forTurn:turnCount+1,
        start:r.state.clock,end:out.state.clock,
        beforeHash:p.stateHash,afterHash:hash(out.state),stateRevision:r.stateRevision+1,changes:out.changes};
      next={...next,state:out.state,stateRevision:event.stateRevision,events:[...ledger.events,event]};
      result={status:'executed',receipt:event,input:review.input};
    }
  }
  return {ledger:recordOperation(next,op,hash({kind,data}),result),result};
}
