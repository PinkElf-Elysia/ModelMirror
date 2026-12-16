import {AsyncLocalStorage} from 'node:async_hooks';
import {hash,keys,need} from '../../agent-core/contracts.mjs';
import {validateRequest} from '../../agent-core/actions/transport.mjs';
import {parseResult} from '../../agent-core/actions/protocol.mjs';
import {recordOperation,transition} from '../../agent-core/managed/ledger.mjs';

// No parameters: a narrator may refer the frozen utterance, never replace it.
export const referral={type:'function',function:{name:'request_action_review',
  description:'若玩家正在要求办理实际行动，只转交本次原话。无需复述、拆分、计价或宣告执行。问询与普通交谈直接作答。',
  parameters:{type:'object',additionalProperties:false,properties:{},required:[]}}};

// Retrieve only the unfinished story for this ordinal. Branches keep the
// committed event prefix but no active requests or executable tickets.
export function pendingStory(s){
  const turn=s.turns.length+1,m=s.managed;
  if(!m)return null;
  const e=m.events.at(-1);
  if(e?.forTurn===turn){
    const input=m.operations[e.operationId]?.result.input??e.label;
    return {kind:'receipt',input,turn,number:e.stateRevision};
  }
  for(const [op,row] of Object.entries(m.operations)){
    const r=row.result;
    if(r.status==='narrate'&&r.route.turn===turn)return {kind:'chat',input:r.input,turn,op,...r.route};
  }
  return null;
}

// The archive may need a text receipt even though the native assistant has
// already answered. Scope the local replay to the current async send only.
export function createRelay(){
  const slot=new AsyncLocalStorage();
  return {run:(context,fn)=>slot.run(context,fn),current:()=>slot.getStore()};
}

export async function chatReview(s,data,port,rules,messages,explain){
  const {input,operationId:op}=data,turn=s.turns.length+1;
  need(!s.managed.review&&!pendingStory(s),'ACTION_REVIEW_PENDING');
  need(typeof input==='string'&&input.trim()&&input.length<=2000,'ACTION_INPUT');
  const tools=[referral];
  const request=validateRequest({messages,tools,tool_choice:'auto'},tools);
  const parsed=parseResult(await port.dispatch(s,op,request,2),tools);
  const requestHash=hash({kind:'chat',data});
  if(parsed.kind==='final'){
    const result={status:'narrate',input,route:{turn,inputHash:hash(messages),replyHash:hash(parsed.receipt.text)}};
    return {ledger:recordOperation(s.managed,op,requestHash,result),result};
  }
  keys(parsed.args,[]);
  const model=await explain();
  const out=await transition({ledger:s.managed,sessionId:s.id,turnCount:s.turns.length,rules,model,kind:'propose',data});
  // Record only the outer operation. The intermediate assistant and the
  // interpreter stay in their private stage files, never in story history.
  out.result.referral={name:parsed.name,callId:parsed.callId,inputHash:hash(input)};
  const {operations,...updated}=out.ledger;
  return {ledger:recordOperation({...updated,operations:s.managed.operations},op,requestHash,out.result),result:out.result};
}
