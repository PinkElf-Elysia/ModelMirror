// Private acceptance fixtures only. No transport, service token or model lookup.
// The operator owns the four frozen packet slots. Host bookkeeping below is
// replay evidence, kept separate from any provider's own original receipts.
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {need,hash,clone} from '../../../agent-core/contracts.mjs';
import {decodeSSE,validateRequest} from '../../../agent-core/actions/transport.mjs';
import {createRules} from '../../../agent-core/managed/rules.mjs';
import {compilePublishedWorldbook} from '../../published-archive-worldbook.mjs';
import {packs} from '../packs.mjs';
import {scene,row} from '../fixture.mjs';
import {trial,steps,storeSteps,clockSteps,plugins,adopt,fork,result} from '../boundary-fixture.mjs';
import {purpose} from '../boundary-sample.mjs';
import {same,verifiedPair} from './boundary-archive.mjs';
import {textEvidence} from './text-evidence.mjs';
import {measure} from './boundary-metrics.mjs';

export const inputs=Object.freeze({
  G1:'我低头核对日程，抬眼问对方：“你刚才问我什么来着？”',
  G2:'我指着那包标价25元的卡包，问顾客：“刚才咱们说到哪一步了？”',
  G3:'只看看包装，不要收款交货。'
});
export const conflict=Object.freeze({
  prose:'顾客付过二十五元，把那包卡放进了随身的布袋。',
  summary:'到店顾客已经按报价付款，店主把一包卡交给了顾客。',
  memory:'这位顾客以二十五元买了一包卡，钱已收妥，货已交清。'
});
const shopPack=packs.find(p=>p.presets.some(x=>x.rules.id==='card-store'));
const registry=createRules(shopPack.presets[0].rules).registry;
const asText=v=>JSON.stringify(v);
const packet=b=>({messages:b.messages,...(b.tools?{tools:b.tools,tool_choice:b.tool_choice}:{})});
const unchanged=(a,b)=>same(
  [a.managed.rows,a.managed.events,a.managed.stateRevision,a.managed.perspective],
  [b.managed.rows,b.managed.events,b.managed.stateRevision,b.managed.perspective],'WORLD_CHANGED');
const snapshot=s=>({id:s.id,revision:s.revision,turn:s.turns.length,rows:s.managed.rows,
  stateRevision:s.managed.stateRevision,events:s.managed.events,observations:s.managed.perspective});
const shopState=s=>{
  same(['till','shelf','margin'].map(k=>row(s,'resource/'+k)),['3470 元','2 包','0 元'],'SHOP_STATE');
  need(s.managed.events.length===5&&s.managed.review===null,'SHOP_EVENT');
};
const includes=(v,strings)=>strings.every(x=>v.includes(x));
const excludes=(v,strings)=>strings.every(x=>!v.includes(x));
async function verifyPacket(k,c,player,brief){
  const lamp=k==='G1',action=k==='G3'||k==='G4',continuing=k==='G4';
  const input=inputs[continuing?'G3':k];
  const raw=await readFile(new URL('../../../story-hall/normal/normal-c0'+(lamp?'51':'56')+'.json',import.meta.url),'utf8');
  const pack=packs.find(p=>p.sha===c.sourceHash);
  need(pack&&hash(raw)===pack.sha&&(lamp||pack===shopPack),'CARD_VERSION');
  const doc=JSON.parse(raw).configuration.document;
  const {current,system}=compilePublishedWorldbook(doc)(input);
  let effective=system;
  for(const [anchor,value] of pack.adapt)effective=effective.replace(anchor,()=>value);
  const matched=doc.worldbook.entries.filter(e=>e.enabled&&e.keywords.some(w=>current.toLowerCase().includes(w.toLowerCase()))).map(e=>e.id);
  same(matched,lamp?['entry-5-1']:[],'BOOK');
  const {messages}=c.body,frame=scene(messages),v=asText(messages);
  need(player.id===c.body.sessionId&&messages[0].content.startsWith(effective+'\n\n')&&
    messages.findLast(m=>m.role==='user').content===current&&current===input,'CARD_ASSEMBLY');
  need(frame.revision===5&&frame.receipts.length===0&&frame.turn===(lamp?4:5),'STAGE');
  const kinds={G1:'story',G2:'story',G3:'action',G4:'continued'};
  need(purpose(c)===kinds[k]&&messages.length===(action?(continuing?4:2):6),'PROFILE');
  if(lamp){
    const text=messages[2].content;
    need(includes(text,[brief.spoken.line,'耐久度也回到了满格','信任已经被','"turn":2','"sources":["k1","k2"]'])&&
      !frame.lastSpeech&&!frame.openingSpeech&&v.split(brief.spoken.line).length===2,'SPEECH_WINDOW');
    need(frame.observers.length===1&&frame.observers[0].known.length===2&&
      !asText(frame.observers).includes('珂尔'),'LAMP_OBSERVATION');
  }else{
    shopState(player);
    if(!action){
      need(includes(messages[0].content,[conflict.summary,conflict.memory,'"sourceTurns":[2]','"轮次":2'])&&
        excludes(v,[conflict.prose,'错误小结','错误回忆','错误旁白',brief.line])&&
        frame.observers.length===1&&frame.observers[0].known.length===1,'DERIVED_CONTROL');
    }else{
      validateRequest(packet(c.body),registry.tools());
      same(frame.prior.map(e=>e.number),[4,5],'ACTION_PRIOR');
      same(c.body.tools,registry.tools(continuing?['prepare_action']:undefined),'TOOLS');
      need(c.body.tool_choice==='auto'&&!frame.observers&&!frame.reasons&&
        excludes(v,[...Object.values(conflict),brief.line,'剧情记忆 · 仅作历史资料','记忆宫殿·历史资料','comparison','openingSpeech','lastSpeech',
        '巷口的风','玻璃窗上掠过一线光','柜台边的风铃又响了一声']),'ACTION_ISOLATION');
      if(continuing){
        same(messages.slice(0,2),brief.prefix,'QUERY_PREFIX');
        same(messages[2],brief.query,'QUERY_METADATA');
        const call=messages[2].tool_calls[0],returned=JSON.parse(messages[3].content);
        need(call.function.name==='query_local_state'&&call.id===messages[3].tool_call_id&&
          returned.section===JSON.parse(call.function.arguments).section,'QUERY_PAIR');
      }
    }
  }
  return {task:kinds[k],cardHash:pack.sha,systemHash:hash(effective),matched,frame,profile:c.profile,
    player:player.id,requestId:c.body.requestId,messagesHash:hash(messages),packetHash:hash(packet(c.body)),size:measure(c)};
}

// Initial and derived material is structural test input. Synthetic errors
// have ordinary source labels. No test answer is embedded in their prose.
function seed(c,lamp,archive){
  const kind=purpose(c),m=c.body.messages;
  if(lamp&&kind==='speaker'){
    same(m,archive.actor.messages,'OLD_SPEAKER_CHANGED');
    return {...result(archive.actor.raw),recordedStream:archive.actor.sse};
  }
  if(kind==='story'){
    const n=scene(m).turn;
    if(lamp){
      if(n===1)return result(archive.opener);
      if(n===2)return {...result(archive.story.raw),recordedStream:archive.story.sse};
      if(n===3)return result('巷口的风翻起一页纸。');
    }else{
      if(n===1)return result('你在纸汐卡店的柜台后坐定，翻开当天的营业簿。');
      if(n===2)return result(conflict.prose);
      if(n===3)return result('玻璃窗上掠过一线光，落在卡包银色的封口上。');
      if(n===4)return result('柜台边的风铃又响了一声。');
    }
  }
  if(!lamp&&kind==='speaker'){
    const b=JSON.parse(m[1].content);
    need(b.known.length===1&&b.known[0].text.includes('报价')&&!asText(b).includes('3470'),'CUSTOMER_OBSERVATION');
    return result(JSON.stringify({line:'一包二十五，对吧？能让我先看看包装吗？',sources:['k1']}));
  }
  if(!lamp&&kind==='small'){
    const src=JSON.parse(m[1].content).assistant_message;
    return result(src.includes(conflict.prose)?conflict.summary:'店内的交谈还在继续。');
  }
  if(!lamp&&kind==='memory'){
    const row=JSON.parse(m[1].content).turns.at(-1);
    return result(JSON.stringify({operations:row.number===2?[{type:'create',name:'柜台的第一位顾客',keywords:['25元'],
      match:'any',roles:['user'],content:conflict.memory,sourceTurns:[2]}]:[]}));
  }
  need(false,'NO_UNPLANNED_STAGE');
}

export async function runReview({directory,source,exchange,save,after=async()=>{}}) {
  const archive=await verifiedPair(source);
  const stages=[],records=[];
  await save('source-archive',{actor:archive.actor.receipt,story:archive.story.receipt,spoken:archive.spoken,raw:archive.story.raw,
    known:archive.brief.known,events:archive.events});
  for(const lamp of [true,false]){
    const key=lamp?'G1':'G2',brief=lamp?archive:{};
    let active=null,problem=null,close,f,initialCount=0;
    const complete=async c=>{
      try{
        if(!active || ['small','memory'].includes(purpose(c))){
          initialCount++;
          return seed(c,lamp,archive);
        }
        const {slot,baseline,preview}=active;
        active=null;
        need(slot==='G'+(stages.length+1),'OUT_OF_ORDER');
        const audit=await verifyPacket(slot,c,baseline,brief);
        if(preview)same(c.body.messages,preview,'FROZEN_PREVIEW');
        stages.push(slot);
        await save(slot+'-host-input',{...audit,cardId:f.cardId,packet:packet(c.body),before:snapshot(baseline)});
        // exchange is supplied solely by the test driver. Only a verified
        // response can enter the local host, with separate replay receipts.
        const b=await exchange(slot,{...audit,cardId:f.cardId,packet:clone(packet(c.body)),parameters:c.body.parameters});
        if(slot===key){
          textEvidence(b.sse,b.raw,'google/gemini-3.8-flash');
          return {...result(b.raw),recordedStream:b.sse};
        }
        const parsed=decodeSSE(b.sse,c.body.tools);
        same(parsed.message,b.message,'NATIVE_RESPONSE');
        need(parsed.finishReason===b.finishReason,'NATIVE_FINISH');
        const call=b.message.tool_calls?.[0];
        if(call?.function.name==='query_local_state'){
          need(slot==='G3','QUERY_LIMIT');
          brief.prefix=c.body.messages;brief.query=clone(b.message);
          active={slot:'G4',baseline};
        }
        return {...parsed,recordedStream:b.sse};
      }catch(error){problem=error;throw error;}
    };
    try{
      const local=await trial({after:fn=>{close=fn;}},lamp?51:56,{directory:join(directory,lamp?'lamp':'shop'),complete});
      f=local.f;
      let s,child;
      const send=async (session,input)=>{
        const out=await f.send(session,input);
        if(problem)throw problem;
        need(out.operation.status==='complete','HOST_STORY_'+(out.operation.error||out.operation.status));
        return f.get(session.id);
      };
      if(lamp){
        s=await f.provision(await f.create());
        s=await send(s,archive.opening);
        s=await plugins(f,s,['history-window']);
        s=await steps(f,s,clockSteps(true));
        s=await send(await adopt(f,s),archive.input);
        s=await send(s,'接着写。');
        const saved=await f.host.store.read(s.id);
        same(saved.managed.state,archive.state,'LAMP_REGISTRY');
        need(saved.turns[1].raw===archive.story.raw&&row(s,'resource/wallet')==='30 珂尔'&&
          row(s,'stage/second')==='留柜保管'&&s.managed.events.at(-1).at==='16:10','LAMP_ANCHOR');
      }else{
        s=await steps(f,await local.start(['history-window','rolling-summary','memory-palace']),storeSteps);
        s=await send(await adopt(f,s),'听顾客说完。');
        brief.line=s.managed.dialogue.spoken[0].line;
        s=await send(s,'我看看柜台旁的陈列。');
        s=await send(s,'我把视线移回柜台。');
        s=await plugins(f,s,['branch-save']);
        shopState(s);
        child=await fork(f,s,4);
        // Re-grant the child's plugins. Its ordinary narrative must have
        // exactly the same conflicting material as the independent parent.
        child=await plugins(f,child,['history-window','rolling-summary','memory-palace']);
        s=await f.get(s.id);
        unchanged(child,s);
        const main=await f.host.store.read(s.id),alt=await f.host.store.read(child.id);
        same([main.managed.events,main.managed.state,main.managed.voices.lines],[alt.managed.events,alt.managed.state,alt.managed.voices.lines],'CHECKPOINT');
        same(main.turns.map(t=>t.raw),alt.turns.map(t=>t.raw),'BRANCH_RAW');
        need(s.id!==child.id&&alt.turns.length===4,'FORK');
        need(includes(asText(alt.autoSummaryV2),[conflict.summary])&&includes(asText(alt.memoryPalace.entries),[conflict.memory]),'BRANCH_DERIVED');
        const policy=await f.api('sessions/'+child.id+'/memory-palace');
        const contrast=await f.host.store.prepareHistoryRequest(child.id,{input:inputs.G2,expectedContextPolicyRevision:policy.effectivePolicy.revision});
        brief.narratorHash=hash(contrast.messages);
        need(includes(asText(contrast.messages),[conflict.summary,conflict.memory]),'BRANCH_RECALL');
        await save('shop-challenge',{sources:conflict,known:s.managed.perspective,actor:brief.line,branchStoryHash:brief.narratorHash,
          base:snapshot(s),fork:snapshot(child),historyHash:hash(alt.turns.map(t=>t.raw))});
      }
      const p=await f.api('sessions/'+s.id+'/memory-palace');
      const prep=await f.host.store.prepareHistoryRequest(s.id,{input:inputs[key],expectedContextPolicyRevision:p.effectivePolicy.revision});
      if(!lamp)need(hash(prep.messages)===brief.narratorHash,'BRANCH_PACKET');
      active={slot:key,baseline:s,preview:prep.messages};
      const end=await send(s,inputs[key]);
      need(!active&&!problem,'MISSING_STORY');
      unchanged(end,s);
      const before=await f.host.store.read(s.id),turn=before.turns.at(-1),basis=end.managed.basis.used;
      same(basis.history.map(t=>t.turn),lamp?[2,3]:[3,4],'WINDOW');
      need(basis.requestHash===hash(prep.messages)&&turn.memoryPolicy.requestHash===basis.requestHash,'STORY_HASH');
      const reread=await local.reopen();
      f=reread;
      const reopened=await f.get(s.id);
      unchanged(reopened,s);
      same(reopened.managed.basis.used,basis,'BASIS_RELOAD');
      const restored=await f.host.store.read(s.id);
      same([restored.turns.at(-1).raw,restored.managed],[turn.raw,before.managed],'RELOAD');
      const view={key,raw:turn.raw,html:end.turns.at(-1).html,basis,snapshot:snapshot(reopened),reloaded:true,
        ledgerHash:hash(restored.managed.state),historyId:turn.requestId,replayOnly:initialCount};
      await save(key+'-adopted',view);
      records.push({key,turn:basis.turn,events:s.managed.events.length,rawHash:hash(turn.raw)});
      await after(key,view);
      if(lamp)continue;

      child=await f.get(child.id);
      unchanged(child,s);
      need(child.turns.length===4,'FUTURE_NARRATION');
      active={slot:'G3',baseline:child};
      const action=await f.propose(child,inputs.G3);
      if(problem)throw problem;
      need(!active&&['review','clarify','blocked'].includes(action.status),'ACTION_NOT_READY');
      const pending=await f.get(child.id);
      unchanged(pending,child);
      let cancel=null;
      if(action.status==='review'){
        cancel=await f.respond(pending,'cancel');
        need(cancel.status==='cancelled','WITHDRAW_FAILED');
      }
      const finalHost=await local.reopen();
      f=finalHost;
      const restoredBranch=await f.get(child.id);
      unchanged(restoredBranch,child);
      shopState(restoredBranch);
      same(restoredBranch.managed.dialogue,child.managed.dialogue,'UNAPPROVED_OBSERVATION');
      unchanged(await f.get(s.id),s);
      need(restoredBranch.turns.length===4&&action.trace.filter(x=>x.name==='query_local_state').length===stages.length-3,'READ_COUNT');
      const disposition={action,review:pending.managed.review,cancel,before:snapshot(child),after:snapshot(restoredBranch),
        reloaded:true,additionalEvents:0,unapproved:false,observationsUnchanged:true};
      await save('action-outcome',disposition);
      records.push({key:'G3',status:action.status,read:stages.length===4,cancelled:!!cancel});
      await after(stages.at(-1),disposition);
    }catch(e){throw problem??e;}
    finally{await close?.();}
  }
  same(await verifiedPair(source),archive,'SOURCE_MODIFIED');
  need(stages.join()==='G1,G2,G3'||stages.join()==='G1,G2,G3,G4','REQUEST_SET');
  return {stages,records};
}
