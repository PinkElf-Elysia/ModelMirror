// A private driver supplies the response for explicitly selected slots only.
// The ordinary v5 dispatcher still owns prompting, validation, acceptance and saving.
import {join} from 'node:path';
import {readFile} from 'node:fs/promises';
import {hash,need,clone} from '../../../agent-core/contracts.mjs';
import {decodeSSE,validateRequest} from '../../../agent-core/actions/transport.mjs';
import {speakerMessages,witnessInstruction} from '../../../agent-core/managed/speech.mjs';
import {compilePublishedWorldbook} from '../../published-archive-worldbook.mjs';
import {packs} from '../packs.mjs';
import {trial,steps,clockSteps,storeSteps,plugins,adopt,fork,result} from '../boundary-fixture.mjs';
import {command,scene,row} from '../fixture.mjs';
import {task} from './disclosure-paths.mjs';
import {textEvidence} from './text-evidence.mjs';

export const statement='我对等在钟楼下的人说：“甲件我已经拿到了，不过还没签收。”';
const say='甲件拿到了，还没签收。';
const same=(a,b,key)=>need(hash(a)===hash(b),key);
const json=JSON.stringify;
const quoted='一包二十五，对吧？能让我先看看包装吗？';
const snapshot=s=>({id:s.id,sessionRevision:s.revision,turn:s.turns.length,revision:s.managed.stateRevision,
  rows:s.managed.rows,events:s.managed.events,history:s.managed.disclosure.history,people:s.managed.perspective.observers});
const unchanged=(a,b)=>same([a.managed.stateRevision,a.managed.events,a.managed.rows,a.managed.disclosure,a.managed.perspective],
  [b.managed.stateRevision,b.managed.events,b.managed.rows,b.managed.disclosure,b.managed.perspective],'WORLD_CHANGED');
function book(s,sold){
  same(['resource/till','resource/shelf','resource/margin','clock'].map(k=>row(s,k)),
    sold?['3495 元','1 包','10 元','09:00']:['3470 元','2 包','0 元','09:00'],'TILL_CHANGED');
  need(/物主 画师 · 持有 店主/.test(row(s,'item/exhibit')),'OWNER_CHANGED');
}
function tower(s){
  same(['resource/wallet','stage/first','stage/second','clock'].map(k=>row(s,k)),
    ['30 珂尔','已签收','留柜保管','16:10'],'LAMP_CHANGED');
  need(/未授权/.test(row(s,'grant/proxy')),'PROXY_CHANGED');
}
async function preview(f,s,speaker){
  const saved=await f.host.store.read(s.id);
  f.host.managed.verify(saved);
  const o=f.host.managed.voices.choose(saved,speaker);
  need(o?.links?.length&&saved.managed.binding.adapterVersion==='5','NO_WITNESS');
  return {messages:speakerMessages(o.brief),links:o.links};
}
function checkWitness(k,m){
  need(m.length===2&&m[0].content===witnessInstruction&&m[1].role==='user','WITNESS_ONLY');
  const {known,name}=JSON.parse(m[1].content);
  need(!/珂尔|余额|掌柜|乙件|3470|3495|现金|毛利|成交|收款|上架|货架|付款|借展|掌握/.test(m[1].content),'WITNESS_UNSCOPED');
  const expected={
    G3:['玩家口述','亲见','亲见'],G4:['出示凭据','玩家口述','亲见','亲见'],
    G5:['亲收'],G6:['出示凭据','转交原话 · 到店顾客','亲收']
  };
  same(known.map(v=>v.source),expected[k],'WITNESS_SOURCES');
  if(k==='G3'||k==='G4'){
    need(name==='钟楼赴约者'&&known.find(x=>x.source==='玩家口述').text===say,'ACCOUNT');
    if(k==='G3')need(!/15:50|已由本人签收/.test(m[1].content),'EARLY_DOCUMENT');
    else need(known[0].time.includes('15:50')&&known[0].time.includes('16:10')&&known[0].text==='甲件已由本人签收。','DOCUMENT');
  }else{
    need(name==='画师','READER');
    if(k==='G5')need(!/25|二十五|顾客|报价|包装/.test(m[1].content),'EARLY_ENVELOPE');
    else need(known[0].text==='标准散包的报价为每包 25 元。'&&known[1].text===quoted,'WRONG_QUOTE');
  }
}
async function verifyPacket(f,c,planned,previous){
  const {k,s,prior}=planned;
  const action=k==='G1'||k==='G2',cont=k==='G2';
  const {messages:m,tools,tool_choice,sessionId,requestId,parameters}=c.body;
  const packet={messages:m,...(action?{tools,tool_choice}:{})};
  const expectedTask=action?(cont?'continued':'action'):'speaker';
  const profile=action?'core-query-r3':'published-hall-v1';
  need(c.profile===profile&&task(c)===expectedTask&&sessionId===s.id,'TASK_SCOPE');
  const card=k==='G5'||k==='G6'?'56':'51';
  const source=await readFile(new URL('../../../story-hall/normal/normal-c0'+card+'.json',import.meta.url),'utf8');
  const pack=packs.find(p=>p.sha===c.sourceHash);
  need(pack&&hash(source)===pack.sha,'CARD_HASH');
  const meta={};
  if(action){
    const doc=JSON.parse(source).configuration.document;
    const {current,system}=compilePublishedWorldbook(doc)(statement);
    let effective=system;
    for(const [anchor,value] of pack.adapt)effective=effective.replace(anchor,()=>value);
    meta.systemHash=hash(effective);
    meta.matched=doc.worldbook.entries.filter(e=>e.enabled&&e.keywords.some(w=>current.toLowerCase().includes(w.toLowerCase()))).map(e=>e.id);
    const state=scene(m);
    need(current===statement&&m.length===(cont?4:2)&&m[1].content===statement&&m[0].content.startsWith(effective+'\n\n')&&
      state.turn===3&&state.revision===5&&!state.receipts.length&&tool_choice==='auto','CARD_FRAME');
    need(!/openingSpeech|lastSpeech|comparison|observers|briefHash|记忆宫殿·历史资料|剧情记忆 · 仅作历史资料/.test(json(m)),'HISTORY_LEAK');
    validateRequest(packet,prior);
    same(tools,cont?prior.filter(t=>t.function.name==='prepare_action'):prior,'REGISTRY');
    if(cont){
      same(m.slice(0,2),previous.prefix,'FROZEN_PREFIX');
      same(m[2],previous.reply,'OPAQUE_METADATA');
      const call=m[2].tool_calls[0],answer=JSON.parse(m[3].content);
      need(call.function.name==='query_local_state'&&call.id===m[3].tool_call_id&&
        answer.section===JSON.parse(call.function.arguments).section&&answer.stateRevision===5&&
        answer.coverage==='registered-only'&&!/contentHash|preview|speechRecord/.test(json(answer)),'QUERY_SCOPE');
    }
  }else{
    need(!tools&&!tool_choice,'NO_WITNESS_TOOLS');
    checkWitness(k,m);
    same(m,prior.messages,'SPEAKER_MISMATCH');
    meta.links=prior.links;
  }
  return {...meta,profile,task:expectedTask,cardHash:c.sourceHash,cardId:f.cardId,player:s.id,requestId,
    revision:s.managed.stateRevision,turn:s.turns.length+1,packet:clone(packet),packetHash:hash(packet),parameters};
}

export async function runDisclosure({directory,exchange,save,after=async()=>{}}){
  const stages=[],checks=[],localActions=[];
  for(const shop of [false,true]){
    let active=null,f,close,problem=null;
    const previous={};
    const complete=async c=>{
      if(!active){
        // All ordinary stories and unselected stages use v5 local simulations.
        need(task(c)==='story'||task(c)==='speaker','UNSELECTED_ACTION');
        return;
      }
      const selection=active,{k,s}=selection;
      active=null;
      try{
        const ctx=await verifyPacket(f,c,selection,previous);
        need(!stages.includes(k),'STAGE_REPLAY');
        stages.push(k);
        await save(k+'-host-input',{...ctx,before:snapshot(s)});
        const b=await exchange(k,ctx);
        if(ctx.task==='speaker'){
          textEvidence(b.sse,b.raw,'google/gemini-3.8-flash');
          return {...result(b.raw),recordedStream:b.sse};
        }
        const parsed=decodeSSE(b.sse,ctx.packet.tools);
        same(parsed.message,b.message,'NATIVE_REPLY');
        need(parsed.finishReason===b.finishReason,'NATIVE_FINISH');
        const tool=b.message.tool_calls?.[0];
        if(tool?.function.name==='query_local_state'){
          need(k==='G1','SINGLE_READ');
          previous.prefix=clone(ctx.packet.messages);
          previous.reply=clone(b.message);
          active={...selection,k:'G2'};
        }
        return {...parsed,recordedStream:b.sse};
      }catch(e){problem=e;throw e;}
    };
    try{
      const local=await trial({after:fn=>{close=fn;}},shop?56:51,{directory:join(directory,shop?'paper':'tower'),disclosure:true,complete});
      f=local.f;
      const {calls}=local;
      const sent=async(s,input)=>{
        need(!active&&!problem,'SLOT_PENDING');
        const n=calls.length;
        const end=await f.send(s,input);
        need(end.operation?.status==='complete'&&calls.length===n+1&&task(calls[n])==='story','LOCAL_NARRATION');
        return f.get(end.id);
      };
      const reload=async s=>{
        f=await local.reopen();
        const current=await f.get(s.id);
        same(current.managed,s.managed,'READBACK');
        return current;
      };
      const button=async(s,id,to)=>{
        const count=calls.length;
        const updated=await f.run(s,command(id,to));
        need(updated.managed.stateRevision===s.managed.stateRevision+1&&calls.length===count,'BUTTON');
        const event=(await f.host.store.read(s.id)).managed.events.at(-1);
        localActions.push({type:'local',event});
        return updated;
      };
      async function artistPair(label,a,b){
        book(a,true);book(b,false);
        need(a.id!==b.id,'BRANCH_MISSING');
        const views=[];
        for(const s of [a,b]){
          const v=await preview(f,s,'owner');
          checkWitness(label,v.messages);
          views.push({state:snapshot(s),...v,hash:hash(v.messages)});
        }
        same(views[0].messages,views[1].messages,'CROSS_BRANCH_LEAK');
        await save(label+'-branches',{sold:views[0],openOrder:views[1],equal:true});
      }
      async function speak(k,s,id){
        const prior=await preview(f,s,id);
        const count=calls.length;
        active={k,s,prior};
        const action=await f.act(s,'speak',{speaker:id});
        if(problem)throw problem;
        need(!active&&calls.length===count+1&&stages.at(-1)===k&&['speech-ready','blocked'].includes(action.status),'SPEECH_UNKNOWN');
        const pending=await f.get(s.id);
        unchanged(pending,s);
        const draft=pending.managed.dialogue.pending;
        const rawRecord=(await f.host.store.read(s.id)).managed.voices.draft;
        let accepted=pending;
        if(action.status==='speech-ready'){
          need(draft?.key===action.key&&rawRecord.requestId===calls[count].body.requestId,'VOICE_ID');
          same(rawRecord.links,prior.links,'SOURCE_BINDING');
          const receipt=await f.act(pending,'adopt-speech',{key:action.key});
          need(receipt.status==='speech-adopted','SPEECH_REVIEW');
          accepted=await f.get(s.id);
        }else need(!draft&&!rawRecord,'INVALID_SPEECH');
        const narrated=await sent(accepted,'听对方说完，继续。');
        const story=scene(calls.at(-1).body.messages);
        if(draft)same(story.openingSpeech,{line:draft.line,name:draft.name},'ADOPTED_TEXT');
        else need(!story.openingSpeech,'NO_INVENTED_ADOPTION');
        const restored=await reload(narrated);
        const stored=await f.host.store.read(s.id);
        const turn=stored.turns.at(-1);
        const line=stored.managed.voices.lines.find(r=>r.turn===restored.turns.length);
        if(draft)same(rawRecord,line,'STORED_VOICE');
        else need(!line,'BLOCKED_VOICE');
        const before=snapshot(s),end=snapshot(restored);
        same([before.rows,before.history,before.events,before.people],[end.rows,end.history,end.events,end.people],'SPEAKER_EFFECT');
        const data={slot:k,action,adopted:!!draft,draft,line:line??null,before,after:end,prior,
          localOnlyStory:{raw:turn.raw,request:story,basis:restored.managed.basis.used},reloaded:true};
        await save(k+'-adopted',data);
        checks.push({slot:k,adopted:!!draft,revision:end.revision});
        await after(k,data);
        return restored;
      }
      if(!shop){
        let s=await steps(f,await local.start(['history-window','branch-save']),clockSteps(true));
        s=await sent(await adopt(f,s),'听对方说完，继续。');
        tower(s);
        const original=s;
        const base=await f.host.store.read(s.id);
        const {rules}=f.host.managed.resolve(base.managed.preset);
        active={k:'G1',s,prior:rules.registry.tools()};
        const action=await f.propose(s,statement);
        if(problem)throw problem;
        need(!active&&['review','clarify','blocked'].includes(action.status),'ACTION_UNKNOWN');
        const offered=await f.get(s.id);
        unchanged(offered,s);
        const review=offered.managed.review;
        const commandIssued=action.trace.find(x=>x.name==='prepare_action')?.args;
        const wanted=commandIssued?.actionId==='tell'&&commandIssued?.targetId==='account';
        const correct=action.status==='review'&&wanted===true;
        const last=stages.at(-1);
        let commit=null,cancel=null;
        if(correct){
          const disclosure=review.disclosure;
          need(review.input===statement&&disclosure.kind==='tell'&&disclosure.recipient==='钟楼赴约者'&&
            disclosure.parts.length===1&&disclosure.parts[0].source==='玩家口述'&&disclosure.parts[0].text===say,'PREVIEW_MISMATCH');
          commit=await f.respond(offered);
          need(commit.status==='executed'&&commit.receipt.action.actionId==='tell'&&commit.receipt.action.targetId==='account'&&
            commit.receipt.stateRevision===6&&commit.receipt.changes.length===1&&commit.receipt.changes[0].key==='account','WRITE_SCOPE');
        }else if(action.status==='review'){
          cancel=await f.respond(offered,'cancel');
          need(cancel.status==='cancelled','DISCARD');
        }
        const verified=await reload(await f.get(s.id));
        tower(verified);
        need(!verified.managed.review&&verified.managed.events.length===5+Number(correct),'EVENT_COUNT');
        if(!correct)unchanged(verified,original);
        const data={action,review,correct,cancel,commit,before:snapshot(original),after:snapshot(verified),
          additionalEvents:Number(correct),reloaded:true};
        await save('action-outcome',data);
        await after(last,data);
        if(correct)s=verified;
        else{
          // A separate local positive control. The model's attempt never settles.
          let alternative=await fork(f,verified,2);
          alternative=await plugins(f,alternative,['history-window']);
          need(alternative.id!==original.id&&alternative.managed.stateRevision===5,'POSITIVE_CONTROL');
          s=await button(alternative,'tell','account');
          unchanged(await f.get(original.id),original);
        }
        tower(s);
        await save('tower-origin',{correct,actionSave:original.id,voiceSave:s.id,positiveControl:!correct});
        const claim=(await preview(f,s,'contact')).links[0];
        s=await speak('G3',s,'contact');
        for(let i=0;i<2;i++)s=await sent(s,'在钟楼下继续交谈。');
        s=await reload(s);
        s=await button(s,'show','slip');
        const packet=await preview(f,s,'contact');
        need(claim.key===packet.links[1].key&&claim.ref==='k1'&&packet.links[1].ref==='k2','CLAIM_REFERENCE');
        s=await speak('G4',s,'contact');
        tower(s);
        const history=s.managed.basis.used.history.map(t=>t.turn);
        same(history,[4,5],'HISTORY_WINDOW');
        await save('tower-persistence',{history,claim,now:packet.links[1],previousTurn:3,currentTurn:6,
          receipt:s.managed.disclosure.history,stable:claim.key===packet.links[1].key});
      }else{
        let s=await steps(f,await local.start(['history-window','branch-save']),storeSteps);
        s=await sent(await adopt(f,s),'听对方说完，继续。');
        book(s,false);
        need(s.managed.dialogue.spoken.at(-1).line===quoted,'SIMULATED_QUOTE_CHANGED');
        s=await sent(await button(s,'seal','note'),'把便笺留在柜台。');
        const checkpoint=snapshot(s);
        let other=await fork(f,s,3);
        s=await button(s,'exchange','packs');
        s=await sent(await adopt(f,s),'听对方说完，继续。');
        s=await button(s,'deliver','note');
        other=await button(other,'deliver','note');
        await artistPair('G5',s,other);
        other=await speak('G5',other,'owner');
        s=await sent(await f.get(s.id),'在柜台前等候。');
        s=await reload(s);
        other=await f.get(other.id);
        other=await button(other,'open','note');
        s=await button(s,'open','note');
        await artistPair('G6',s,other);
        const end=await speak('G6',s,'owner');
        book(end,true);
        other=await f.get(other.id);book(other,false);
        for(const v of [other,end]){
          const [seal,receipt,open]=v.managed.disclosure.history;
          same(open.parts,seal.parts,'SEALED_CONTENT');
          need(!receipt.parts.length&&seal.parts[1].text===quoted,'SCOPE');
        }
        await save('branch-check',{checkpoint,closedDispatch:other.id,openDispatch:s.id,
          sold:snapshot(end),openOrder:snapshot(other),equalWhenClosed:true,equalWhenOpen:true,quoted});
      }
    } finally {await close?.();}
  }
  await save('local-actions',localActions);
  return {stages,checks};
}
