import {bounded,clone,hash,id,keys,need} from '../contracts.mjs';
import {clockText} from './rules.mjs';

export const disclosureVersion='managed-disclosure/1';
export const actionKey=a=>a.actionId+'/'+a.targetId;
export const eventKey=e=>hash([e.sessionId,e.operationId,e.stateRevision,e.forTurn,e.proposalHash]);
const valid=ok=>need(ok,'DISCLOSURE_CONFIG');
const small=(v,n)=>typeof v==='string'&&v.length<=n&&v.trim()===v&&v.length>0&&!/[<>\p{C}\p{Zl}\p{Zp}]/u.test(v);
const fail=reason=>{throw Object.assign(Error('DISCLOSURE_SOURCE'),{code:'DISCLOSURE_SOURCE',status:409,reason});};
function one(rows){
  if(!rows.length)fail('缺少可核对的记录。请先完成对应手续或采用发言并续写。');
  if(rows.length!==1)fail('有多份可能的来源，请先澄清要转交哪一份。');
  return rows[0];
}
export const present=(state,[stage,...allowed])=>allowed.includes(state.stages[stage]);

// The rule pack owns the words and the list of shareable fields. A proposal
// carries a commitment to a prefix, never a writable message or a path.
export function createDisclosures(definition,profile,styles){
  bounded(profile,{bytes:32768,depth:9});
  const {observers,routes}=clone(profile);
  const actors=new Map(styles.map(a=>[a.id,a.name]));
  const actions=new Map(definition.actions.map(a=>[actionKey(a),a]));
  valid(actors.size===styles.length&&styles.length<=8&&new Set(actors.values()).size===styles.length);
  valid(Array.isArray(observers)&&observers.length===actors.size&&
    new Set(observers.map(o=>o.id)).size===actors.size);
  for(const o of observers){
    valid(id(o.id)&&actors.has(o.id)&&o.name===actors.get(o.id)&&definition.actors[o.id]===o.name&&small(o.name,40)&&
      Array.isArray(o.when)&&o.when.length>=2&&o.when.slice(1).every(v=>Object.hasOwn(definition.stages[o.when[0]]?.values??{},v)));
    for(const f of o.facts)valid(actions.has(f.after)&&small(f.text,160));
  }
  // Direct agreements read the actor's own observation of a confirmed
  // request. They have no transfer routes and cannot import outside claims.
  if(definition.participant?.kind==='direct'){
    const d=definition.participant,o=observers[0];
    valid(profile.kind==='direct'&&Array.isArray(routes)&&routes.length===0&&observers.length===1&&
      o.id===d.actor&&hash(o.when)===hash(['session','open'])&&o.facts.length===2&&
      [d.request,d.allow].every(k=>o.facts.filter(f=>f.after===k).length===1));
    for(const f of o.facts)keys(f,['after','text','timed']);
  }else valid(Array.isArray(routes)&&routes.length>0&&routes.length<=16);
  const routesByAction=new Map(),reserved=new Set();
  for(const route of routes){
    keys(route,['stage','recipient','topic','send','claim','proof','speaker','deliver','open']);
    const {stage,recipient,topic,send,claim,proof,speaker,deliver,open}=route;
    valid(actors.has(recipient)&&id(topic)&&!reserved.has(stage)&&definition.stages[stage]?.initial==='idle');
    reserved.add(stage);
    valid((claim!==undefined)!==(proof!==undefined));
    if(claim!==undefined)valid(small(claim,160)&&!speaker&&!deliver&&!open);
    if(proof!==undefined){
      keys(proof,['after','text']);
      valid(actions.has(proof.after)&&small(proof.text,160));
    }
    if(speaker!==undefined)valid(actors.has(speaker)&&speaker!==recipient&&proof&&deliver);
    valid((deliver===undefined&&open===undefined)||(actions.has(deliver)&&actions.has(open)));
    const steps=deliver?[[send,'seal','idle','sealed'],[deliver,'deliver','sealed','delivered'],[open,'open','delivered','shared']]:
      [[send,claim?'tell':'show','idle','shared']];
    for(const [key,kind,from,to] of steps){
      const a=actions.get(key),effect=a?.effects[0];
      valid(a&&!routesByAction.has(key)&&a.effects.length===1&&effect.kind==='stage'&&
        effect.id===stage&&effect.to===to&&a.requires.some(c=>c.kind==='stage'&&c.id===stage&&c.is===from));
      routesByAction.set(key,{route,kind,recipient:observers.find(o=>o.id===recipient)});
    }
  }
  for(const route of routes)if(route.proof)valid(!routesByAction.has(route.proof.after));
  for(const a of actions.values()){
    // A claim is not a permission, nor a back door into an unrelated effect.
    if(!routesByAction.has(actionKey(a)))valid(![...a.requires,...a.effects].some(c=>c.kind==='stage'&&reserved.has(c.id)));
  }
  for(const o of observers)for(const f of o.facts)valid(!routesByAction.has(f.after));

  function content(route,events,lines,turn){
    if(route.claim)return [{type:'claim',source:'玩家口述',text:route.claim}];
    const e=one(events.filter(e=>actionKey(e.action)===route.proof.after));
    const parts=[{type:'document',source:'出示凭据',text:route.proof.text,at:clockText(e.end),
      origin:eventKey(e),number:e.stateRevision}];
    if(route.speaker){
      // Only a public, completed line at the originating story boundary.
      // The original private brief, citation list and later replies stay put.
      const row=one(lines.filter(l=>l.speaker===route.speaker&&l.turn===e.forTurn&&l.turn<turn&&
        l.revision>=e.stateRevision&&l.revision<=events.length));
      need(row.name===actors.get(route.speaker)&&small(row.line,160)&&/^[a-f0-9]{64}$/.test(row.key),'DISCLOSURE_LINE');
      parts.push({type:'quote',source:'转交原话 · '+row.name,text:row.line,origin:row.key,turn:row.turn});
    }
    return parts;
  }

  // events is strictly the prefix *before* this operation. At reopening we
  // follow the sealed package, never the recipient's current surroundings.
  function describe(action,after,events,lines,turn){
    const hit=routesByAction.get(actionKey(action));
    if(!hit)return null;
    const {route,kind,recipient}=hit;
    if(kind!=='seal'&&!present(after,recipient.when))fail('接收者尚未在场，无法当面交接。');
    const {topic}=route,prior=[],delayed=kind==='deliver'||kind==='open';
    let at=events.length,when=turn;
    if(delayed){
      const sealed=one(events.filter(e=>actionKey(e.action)===route.send));
      at=sealed.stateRevision-1;when=sealed.forTurn;
      prior.push(eventKey(sealed));
      if(kind==='open'){
        const hand=one(events.filter(e=>actionKey(e.action)===route.deliver));
        need(hand.stateRevision>sealed.stateRevision,'DISCLOSURE_ORDER');
        prior.push(eventKey(hand));
      }
    }
    const parts=content(route,events.slice(0,at),lines,when);
    if(delayed)need(events[at].disclosure?.contentHash===hash(parts),'DISCLOSURE_CHANGED');
    const mark={kind,topic,recipient:recipient.id,prior,contentHash:hash(parts)};
    const preview={recipient:recipient.name,kind,parts:kind==='deliver'?[]:parts.map(({origin,...item})=>item)};
    return {mark,preview,parts};
  }
  function bind(proposal,after,events,lines,turn){
    const item=describe(proposal.action,after,events,lines,turn);
    if(!item)return proposal;
    const {hash:_,...p}=proposal;
    const stamped={...p,disclosure:item.mark};
    return {...stamped,hash:hash(stamped)};
  }
  function available(rules,ledger,turn){
    return rules.actions(ledger.state).map(row=>{
      if(row.reason||!routesByAction.has(actionKey(row)))return row;
      const action={actionId:row.actionId,targetId:row.targetId};
      const after=rules.rule.evaluate(ledger.state,action).state;
      try{
        const item=describe(action,after,ledger.events,ledger.voices.lines,turn);
        return {...row,preview:item.preview};
      }catch(error){
        if(error.code!=='DISCLOSURE_SOURCE')throw error;
        const {changes,...blocked}=row;
        return {...blocked,reason:error.reason};
      }
    });
  }
  return Object.freeze({bind,describe,available,hash:hash([disclosureVersion,observers,routes,styles])});
}
