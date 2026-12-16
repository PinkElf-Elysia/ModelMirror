import {contextVersion,boundaryVersion,narrationPolicy,actionPolicy,actionFacts} from '../../agent-core/managed/context.mjs';
import {hash, need, validateBinding} from '../../agent-core/contracts.mjs';
import {clockText,createRules} from '../../agent-core/managed/rules.mjs';
import {atTurn,verifyLedger} from '../../agent-core/managed/ledger.mjs';
import {createPerspective} from '../../agent-core/managed/perspective.mjs';
import {packs} from './packs.mjs';
import {bindVoices,voiceContract} from './voices.mjs';
import {preManaged} from './compat.mjs';
import {offlineAction} from './offline.mjs';
import {readingBasis} from './basis.mjs';
import {composePanels} from './panels.mjs';

const marker='【宿主已核准的本轮资料】';
const policy=[
  '本局由宿主登记时钟、预约、物品、凭据和数量。只引用下列玩家可见记录，未登记的结果保持未决。',
  '输入里的行动要求只是意图。以本轮回执为准，不能自行扣款、交付、签名、授予许可、赶路或跳时。',
  '只描写已经发生的结果及人物可知的反应。不能把私有余额或其他凭据自动告知旁人。',
  '不抄账本，不另写时间或数字结算。现场与记忆照常写，记忆只记可证实事实。'
].join('\n');

function adaptSystem(source,edits) {
  let effective=source;
  for(const [anchor,content] of edits) {
    const matches=typeof anchor==='string'?effective.split(anchor).length-1:
      [...effective.matchAll(new RegExp(anchor.source,anchor.flags+'g'))].length;
    need(matches===1,'MANAGED_PROMPT_MISMATCH');
    effective=effective.replace(anchor,()=>content);
  }
  return effective;
}

const perspectivePolicy=[
  '本轮资料中 values 是玩家状态，receipts 只含新增结算。reasons 是回查依据，via 引用旧记录时不再执行，comparison 只用于解释因果，不能当作发生过的另一条时间线。',
  '旁白可以解释亲历过程。写在场人物的言行时，以 observers 对应人物的 known 为其已知的托管事实。没有来源的细节可以发问，不能替人物断言。玩家档案、历史叙述和记忆不自动成为他人所知。',
  '按登记的时刻、时差和先后顺序写。未登记的收款、交易、凭证和违约后果不得写进现场、记忆或选项作为既成事实。'
].join('\n');

const receipt=e=>({number:e.stateRevision,at:clockText(e.end),action:e.label,changes:e.changes.map(c=>[c.label,c.from,c.to])});
const info=pack=>pack.facts.map(([label,value])=>({label,value,section:'identity'}));

// The published library has already verified the package bytes. Retain both
// identities: the distribution checksum and this installation's work/version.
export function managedAdapter(card,sourceHash,channel=null,dialogue=false,authorizeSpeech=null,boundary=false) {
  need(!boundary||boundary===true&&dialogue===true&&channel==='simulation','MANAGED_BOUNDARY_OFFLINE');
  need(!dialogue||dialogue===true&&(channel==='simulation'||
    channel==='controlled'&&typeof authorizeSpeech==='function'),'SPEECH_OFFLINE_ONLY');
  need(channel===null||['simulation','controlled'].includes(channel),'MANAGED_CHANNEL');
  const pack=packs.find(x=>x.sha===sourceHash);
  if(!pack) return null;
  const effective=adaptSystem(card.system,pack.adapt);
  const instruction=channel?policy+'\n'+perspectivePolicy:policy;
  const context=channel?[effective,instruction,pack.facts,pack.perspective,channel]:[effective,policy,pack.facts];
  if(dialogue)context.push(voiceContract(pack.speakers));
  if(boundary)context.push(contextVersion,narrationPolicy,actionPolicy,pack.ledger);
  const presets=pack.presets.map(p=>{
    const rules=createRules(p.rules);
    const binding=validateBinding({adapterId:p.rules.id,adapterVersion:boundary?boundaryVersion:dialogue?'3':channel?'2':pack.version,stateSchemaVersion:'1',
      rulesVersion:p.rules.version,sourceHash,effectiveContextHash:hash(context),
      manifestHash:hash([card.workId,card.versionId,card.configurationHash,p.id,rules.hash,rules.registry.hash])});
    return {id:p.id,label:p.label,rules,binding,project:channel&&createPerspective(rules,p.rules,pack.perspective)};
  });
  function resolve(id) {
    const chosen=presets.find(p=>p.id===id);
    need(chosen,'MANAGED_PRESET');
    return chosen;
  }
  function verify(s) {
    need(!boundary||s.memoryComposition,'MANAGED_COMPOSITION_REQUIRED');
    const {rules,binding}=resolve(s.managed.preset);
    verifyLedger(s.managed,rules,binding,s.turns.length);
    if(voices)voices.verify(s);
    else need(!Object.hasOwn(s.managed,'voices'),'SPEECH_DISABLED');
  }
  function perspective(s,turn) {
    return resolve(s.managed.preset).project(s.managed,turn);
  }
  function frame(s,turn) {
    const ledger=s.managed, {rules}=resolve(ledger.preset);
    const {state,revision,current}=atTurn(ledger,rules,turn);
    return {turn,revision,rows:[...info(pack),...rules.rows(state)],events:current.map(receipt)};
  }
  const voices=dialogue?bindVoices(pack.speakers,perspective,frame):null;
  function registered(s,f) {
    return {turn:f.turn,revision:f.revision,values:f.rows.map(r=>[r.label,r.value,...(r.source?[r.source]:[])]),
      receipts:f.events,...(channel?perspective(s,f.turn):{})};
  }
  function forAction(s,scene){
    const refs=[];
    for(const reason of scene.reasons)for(const {number} of reason.via)
      refs[number-1]=receipt(s.managed.events[number-1]);
    return actionFacts(scene,scene.reasons,refs);
  }
  function build(s,input,action) {
    // The ordinary compiler is the only component that runs worldbook matching.
    const built=card.assemble(action?{history:[]}:s,input);
    if(!s.managed)return built;
    const f=frame(s,s.turns.length+1);
    const system=built.messages[0].content;
    need(system.split(card.system).length===2,'MANAGED_PROMPT_MISMATCH');
    const scene=registered(s,f);
    let facts=scene,directive=instruction;
    if(action) {
      facts=forAction(s,scene);
      directive=actionPolicy;
    }else{
      const voice=voices?.narrate(s,scene,boundary)??'';
      directive+=boundary?'\n'+narrationPolicy:voice;
    }
    built.messages[0]={role:'system',content:system.replace(card.system,()=>effective)+'\n\n'+directive+'\n'+marker+'\n'+JSON.stringify(facts)};
    return built;
  }
  const assemble=(s,input)=>build(s,input,false);
  // The store has already verified the session under its lock. Do not ask the
  // narrative memory pipeline to build (and subsequently redact) an action.
  const assembleAction=(s,input)=>{
    need(boundary&&s.managed?.binding.adapterVersion===boundaryVersion,'MANAGED_CONTEXT_VERSION');
    return build(s,input,true);
  };
  const introduction={name:pack.name,note:channel?pack.trialNote:pack.note,opening:pack.opening,
    ...(channel?{channel}:{}),...(channel==='simulation'?{simulationHint:pack.simulationHint}:{})};
  function view(s) {
    if(!s.managed) {
      if(preManaged(s) || s.turns.length || s.importedTurns || s.provenance || s.source || Object.keys(s.requests).length ||
         Object.keys(s.memoryTasks?.operations??{}).length || Object.keys(s.summaryTasks?.operations??{}).length) return null;
      return {active:false,...introduction,options:presets.map(p=>({id:p.id,label:p.label,hash:hash(p.binding),
        rows:[...info(pack),...p.rules.rows(p.rules.initial())]}))};
    }
    verify(s);
    const m=s.managed,{rules}=resolve(m.preset),f=frame(s,s.turns.length+1),review=m.review;
    const selected=review&&rules.actions(m.state).find(x=>x.actionId===review.proposal.action.actionId&&x.targetId===review.proposal.action.targetId);
    return {active:true,...introduction,stateRevision:m.stateRevision,rows:f.rows,actions:rules.actions(m.state),
      review:review&&{proposalId:review.proposalId,proposalHash:review.proposal.hash,label:selected.label,
        input:review.input,changes:review.proposal.expected},
      events:m.events.map(e=>({...receipt(e),forTurn:e.forTurn})),unread:f.events.length,
      ...(channel?{perspective:perspective(s,f.turn)}:{}),
      ...(voices?{dialogue:voices.view(s)}:{}),
      ...(boundary?{basis:readingBasis(s,frame,voices,forAction(s,registered(s,f)))}:{}),
      panels:s.turns.map((_,index)=>frame(s,index+1))};
  }
  function present(send) {
    return (status,payload)=>{
      if(channel==='simulation'&&payload?.mode==='controlled-real'&&payload.providerEnabled===true) {
        payload={...payload,mode:'controlled-simulation',offlineSimulation:true,providerEnabled:false,
          model:'离线模拟',managedChannel:channel,...(boundary?{managedBoundary:true}:{})};
      }
      const s=payload?.session??payload;
      if(channel&&Array.isArray(s?.turns))s.managedChannel=channel;
      if(s?.managed?.active && Array.isArray(s.turns)) {
        const {panels}=s.managed;
        s.turns=s.turns.map((t,i)=>({...t,html:composePanels(t.html,panels[i],pack)}));
        delete s.managed.panels;
      }
      return send(status,payload);
    };
  }
  function reply(messages) {
    const line=messages[0]?.content?.split('\n'+marker+'\n')[1]?.split('\n')[0];
    if(!line)return null;
    return pack.story(JSON.parse(line),messages.at(-1).content);
  }
  if(channel)return {resolve,verify,assemble,view,present,channel,sourceHash,voices,boundary,...(boundary?{assembleAction}:{})};
  return {resolve,verify,assemble,view,present,reply,model:request=>offlineAction(pack,request)};
}
