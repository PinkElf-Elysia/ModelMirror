import {bounded,clone,hash,keys,need} from '../contracts.mjs';
import {prepare} from '../actions/rules.mjs';

// This string is part of already issued ticket and archive hashes.
export const legacyDirector=Object.freeze({
  version:'managed-opportunity/1',
  instruction:'你只选择一次后续机会。只根据给出的公开目标和场景，从 candidates 选一个 id 或不介入。'+
    '仅返回 JSON，选中时 choice 为该 id，basis 列出给定依据的 ref。不介入时 choice 为 null、basis 为空数组。不得新增条件、命令或改写已发生的事。'
});
export const opportunityVersion='managed-opportunity/2';
export const directorInstruction=[
  '你只选择一次后续机会。只根据给出的公开目标和场景，从 candidates 选一个 id 或不介入。不得新增条件、命令或改写已发生的事。',
  '只返回一个 JSON 对象，仅含 choice 和 basis 两个必填字段，不写代码围栏或其他文字。',
  '选中时，choice 为候选的 id。basis 必须是数组，完整列出本次 evidence 中的全部 ref，每个恰好一次，不得遗漏、重复或另造。',
  '不介入时，严格返回 {"choice":null,"basis":[]}。'
].join('\n');
export const isDirectorInstruction=text=>text===directorInstruction||text===legacyDirector.instruction;
const key=a=>a.actionId+'/'+a.targetId;
const args=a=>({actionId:a.actionId,targetId:a.targetId});
const valid=v=>need(v,'OPPORTUNITY_CONFIG');
const code=v=>typeof v==='string'&&/^[a-z][a-z0-9_-]{0,31}$/.test(v);
const short=s=>typeof s==='string'&&s.trim()&&s.length<=120;
const stale=v=>need(v,'OPPORTUNITY_STALE');
const byCost=(a,b)=>a.minutes-b.minutes;

// Trusted declarations are bound to the preset. The selector never supplies
// executable arguments, time costs, text to publish, or observation rules.
export function createOpportunity(p,rule,clockText,legacyDirectorHash=null){
  const restricted=p.actions.filter(x=>x.reserved||x.afterOffer);
  if(!p.offer){valid(!restricted.length);return null;}
  const o=p.offer,w=p.window;
  const all=new Map(p.actions.map(a=>[key(a),a]));
  valid(w&&['b','c'].includes(p.mode)&&short(o.scene)&&all.has(o.trigger)&&
    Object.hasOwn(p.stages,o.stage)&&w.stage!==o.stage&&
    Array.isArray(o.goals)&&o.goals.length>0&&o.goals.length<=8&&
    Array.isArray(o.candidates)&&o.candidates.length>0&&o.candidates.length<=4);
  const candidates=new Map(),reserved=new Set(),destinations=new Set();
  const from=(a,id,v)=>a.requires.some(c=>c.kind==='stage'&&c.id===id&&c.is===v);
  for(const item of o.candidates){
    const open=all.get(item.activate),use=all.get(item.use);
    valid(code(item.id)&&!candidates.has(item.id)&&open?.reserved===true&&!open.afterOffer&&
      use?.afterOffer===true&&!use.reserved&&open.effects.length===1&&use.effects.length===2);
    const change=open.effects[0],time=use.effects.find(c=>c.kind==='advance');
    const used=use.effects.find(c=>c.kind==='stage'&&c.id===o.stage);
    valid(change.kind==='stage'&&change.id===o.stage&&time&&used&&
      from(open,w.stage,w.closed)&&from(open,o.stage,p.stages[o.stage].initial)&&
      from(use,o.stage,change.to)&&!destinations.has(change.to));
    destinations.add(change.to);
    reserved.add(item.activate);
    candidates.set(item.id,{open,use,minutes:time.minutes});
  }
  const follow=new Set(o.candidates.map(c=>c.use));
  valid(restricted.length===2*candidates.size&&follow.size===candidates.size&&reserved.size===candidates.size);
  for(const a of p.actions){
    for(const eff of a.effects)if(eff.kind==='stage'&&eff.id===o.stage){
      valid(reserved.has(key(a))||follow.has(key(a))&&!destinations.has(eff.to)&&eff.to!==p.stages[o.stage].initial);
    }
  }
  const goals=new Map(o.goals.map(g=>[g.id,g]));
  valid(goals.size===o.goals.length&&o.goals.every(g=>code(g.id)&&short(g.label)&&
    (g.prefer===undefined||candidates.has(g.prefer))&&(g.decline===undefined||g.decline===true&&!g.prefer)));

  function eligible(state,events){
    if(state.stages[w.stage]!==w.closed)return null;
    const arrival=events.find(e=>key(e.action)===o.trigger);
    const close=events.find(e=>e.changes.some(c=>c.expiry&&c.key===w.stage));
    if(!close||!arrival||close.stateRevision>arrival.stateRevision)return null;
    const available=[];
    for(const [id,{open,use,minutes}] of candidates){
      try{
        const next=rule.evaluate(state,args(open));
        rule.evaluate(next.state,args(use));
        available.push({id,title:open.label,action:use.label,minutes});
      }catch(e){
        if(e.code!=='ACTION_PRECONDITION')throw e;
      }
    }
    if(!available.length)return null;
    const facts=[{ref:'window',label:w.label,at:clockText(w.at)},
      {ref:'arrival',label:arrival.label,at:clockText(arrival.end)}];
    return {arrival,close,facts,available};
  }

  function freeze(r,events,turn,operationId,goalId){
    const context=eligible(r.state,events),goal=goals.get(goalId);
    need(context&&goal,'OPPORTUNITY_INELIGIBLE');
    const {arrival,close,facts,available}=context;
    const input={scene:o.scene,now:clockText(r.state.clock),goal:goal.label,evidence:facts,candidates:available};
    const legacy=legacyDirectorHash!==null&&r.binding.effectiveContextHash===legacyDirectorHash;
    const version=legacy?legacyDirector.version:opportunityVersion;
    const instruction=legacy?legacyDirector.instruction:directorInstruction;
    const request={messages:[{role:'system',content:instruction},{role:'user',content:JSON.stringify(input)}]};
    bounded(request,{bytes:8192,depth:6});
    const frame={version,mode:p.mode,session:r.id,turn,revision:r.stateRevision,
      operationId,goal:goalId,trigger:arrival.stateRevision,closure:close.stateRevision,inputHash:hash(request)};
    const ticket={...frame,stamp:hash([frame,r.binding,r.state,arrival.proposalHash,close.proposalHash])};
    const selected=available.find(c=>c.id===goal.prefer)??available.slice().sort(byCost)[0];
    // The prompt, the local comparison and the validator use the same frozen evidence.
    const required=Object.freeze(input.evidence.map(f=>f.ref));
    const fixed=goal.decline?{choice:null,basis:[]}:{choice:selected.id,basis:[...required]};
    return {ticket,request,available,required,fixed,dispatch:p.mode==='c'&&!goal.decline};
  }

  function validateChoice(frame,answer){
    bounded(answer,{bytes:512,depth:3});
    keys(answer,['choice','basis']);
    const {choice,basis}=answer;
    need(Array.isArray(basis)&& (choice===null?basis.length===0:
      frame.available.some(c=>c.id===choice)&&basis.length===frame.required.length&&
      new Set(basis).size===basis.length&&frame.required.every(ref=>basis.includes(ref))),'OPPORTUNITY_RESPONSE');
    if(!frame.dispatch)stale(hash(answer)===hash(frame.fixed));
    return clone(answer);
  }

  function proposal(r,d){
    const item=candidates.get(d.answer?.choice);
    stale(item&&d.ticket.session===r.id&&d.ticket.revision===r.stateRevision);
    const {hash:_,...value}=prepare(r,rule,args(item.open));
    const body={...value,opportunity:d.ticket.stamp};
    return {...body,hash:hash(body)};
  }

  // Reconstruct from the exact pre-decision prefix, never the latest state.
  // The normal ledger also verifies each event estimate, actor and binding.
  function verify(ledger,base,turnCount){
    const d=ledger.decision,events=ledger.events,review=ledger.review;
    const issued=events.filter(e=>reserved.has(key(e.action)));
    if(!d){
      stale(!issued.length&&!review?.proposal.opportunity&&(!review||!reserved.has(key(review.proposal.action))));
      return;
    }
    keys(d,['ticket','phase','answer']);
    const t=d.ticket;
    stale(base&&Number.isSafeInteger(t.turn)&&t.turn>1&&t.turn<=turnCount+1&&
      typeof t.operationId==='string'&&t.operationId.length>0&&t.operationId.length<=100&&
      events[t.revision-1]?.forTurn<=t.turn&&(!events[t.revision]||events[t.revision].forTurn>=t.turn));
    const r={id:t.session,state:base,stateRevision:t.revision,binding:ledger.binding};
    const frame=freeze(r,events.slice(0,t.revision),t.turn,t.operationId,t.goal);
    stale(hash(frame.ticket)===hash(t));
    if(d.phase==='unknown'||d.phase==='invalid')stale(frame.dispatch&&d.answer===null);
    else{
      validateChoice(frame,d.answer);
      stale(d.answer.choice===null?d.phase==='none':['review','cancelled','accepted'].includes(d.phase));
    }
    if(d.phase==='review'){
      stale(ledger.stateRevision===t.revision&&t.turn===turnCount+1&&review?.proposalId===t.operationId&&
        review.input===null&&hash(review.proposal)===hash(proposal(r,d)));
    }else stale(!review?.proposal.opportunity&&(!review||!reserved.has(key(review.proposal.action))));
    if(d.phase==='accepted'){
      const e=issued[0];
      stale(issued.length===1&&e.proposalId===t.operationId&&e.forTurn===t.turn&&e.sessionId===t.session&&
        e.stateRevision===t.revision+1&&key(e.action)===key(candidates.get(d.answer.choice).open)&&
        e.proposalHash===proposal(r,d).hash);
    }else stale(!issued.length);
  }

  function view(ledger){
    const d=ledger.decision;
    if(!d){
      if(!eligible(ledger.state,ledger.events))return null;
      return {phase:'available',scene:o.scene,goals:o.goals.map(({id,label})=>({id,label}))};
    }
    const {ticket,phase,answer}=d,chosen=candidates.get(answer?.choice);
    const base={scene:o.scene,phase,trigger:ticket.trigger,closure:ticket.closure,
      goal:goals.get(ticket.goal).label};
    // A declined draft is not a fact or material for a future generation.
    if(!['review','accepted'].includes(phase))return base;
    const used=phase==='accepted'&&ledger.events.slice(ticket.revision+1).some(e=>key(e.action)===key(chosen.use));
    return {...base,title:chosen.open.label,follow:chosen.use.label,minutes:chosen.minutes,used};
  }
  return Object.freeze({freeze,validateChoice,proposal,verify,view,isReserved:a=>reserved.has(key(a))});
}
