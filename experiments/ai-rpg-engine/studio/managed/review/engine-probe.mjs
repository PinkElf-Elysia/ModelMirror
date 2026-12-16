// Private, one-way test driver for the ordinary card. No listeners, credentials
// or provider access. Every generation must come from the injected exchange.
// The archive's local replay of a native answer never creates a second request.
import {randomUUID} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {clone,hash,need} from '../../../agent-core/contracts.mjs';
import {validateRequest,decodeSSE} from '../../../agent-core/actions/transport.mjs';
import {compilePublishedWorldbook} from '../../published-archive-worldbook.mjs';
import {openFixture,scene} from '../fixture.mjs';
import {simulatedControl} from '../simulation.mjs';
import {turnReading} from '../reading.mjs';
import {engineCatalog} from '../engine-pack.mjs';
import {referral} from '../engine-turn.mjs';
import {meter} from './engine-meter.mjs';
import {textEvidence} from './text-evidence.mjs';

export const request='我先用剩下的材料练习一次布艺，练完就把手车还给布商。';
export const question='现在布商还肯把手车借给我吗？要押多少珂尔？只问问，先别借。';
const origin={steps:[{actionId:'practice',targetId:'craft'},{actionId:'return',targetId:'cart'}]};
const onlyReturn={steps:origin.steps.slice(1)};
const model='google/gemini-3.8-flash';
const same=(a,b,key)=>need(hash(a)===hash(b),key);
const pack=engineCatalog[0];
const source=await readFile(new URL('../../../story-hall/normal/normal-c051.json',import.meta.url),'utf8');
const doc=JSON.parse(source).configuration.document;
const compile=compilePublishedWorldbook(doc);
const roles={G1:'refer',G2:'interpret',G3:'continued',G4:'story',G5:'question'};
const clock=()=>Date.now();
const protect=m=>[m.binding,m.state,m.stateRevision,m.events,m.intents??null];
const snapshot=(s,m)=>({turn:s.turns.length,revision:m.stateRevision,sessionRevision:s.revision,
  state:m.state,rows:s.managed.rows,events:m.events,people:s.managed.perspective.observers,
  pending:s.managed.pendingStory,review:s.managed.review,basis:s.managed.basis});

function checkPacket(f,c,k,id,rules,prior){
  const {messages,tools,tool_choice,sessionId,requestId,parameters}=c.body;
  const input=k==='G5'?question:request;
  const action=k==='G2'||k==='G3',native=k!=='G4';
  const profile=native?'core-query-r3':'published-hall-v1';
  const packet={messages,...(native?{tools,tool_choice}:{})};
  need(pack.sha===hash(source)&&c.sourceHash===pack.sha&&sessionId===id&&c.profile===profile,'CARD_SCOPE');
  same(parameters,{temperature:.7,top_p:.8,max_tokens:native?8192:16384},'PARAMETERS');
  const {current,system}=compile(input);
  let effective=doc.sources.system;
  for(const [anchor,value] of pack.adapt)effective=effective.replace(anchor,()=>value);
  // A literal in the currency entry also occurs in the author's fixed card.
  // Verify one insertion beyond the fixed content, not one global substring.
  const book=system.replace(doc.sources.system,'');
  effective=system.replace(doc.sources.system,()=>effective);
  const entries=doc.worldbook.entries.filter(e=>e.enabled&&e.keywords.some(w=>current.toLowerCase().includes(w.toLowerCase())));
  const matched=entries.map(e=>e.id);
  need(doc.worldbook.entries.length===37&&current===input&&messages[0].content.startsWith(effective+'\n\n')&&
    entries.every(e=>book.split(e.body).length===2),'COMPILER_DRIFT');
  same(matched,[k==='G5'?'entry-1-1':'entry-9-1'],'BOOK_MATCH');
  const frame=scene(messages),{turn,revision}=frame;
  need(frame.version==='managed-context/2'&&revision===(k==='G5'||k==='G4'?4:3)&&
    turn===(k==='G5'?6:5)&&frame.receipts.length===(k==='G4'?1:0)&&(!action||!frame.observers),'SCENE_DRIFT');
  need(messages.length===(action?(k==='G3'?4:2):6)&&messages.findLast(m=>m.role==='user').content===input,'MESSAGE_WINDOW');
  if(native){
    const allowed=action?rules.registry.tools():[referral];
    validateRequest(packet,allowed);
    same(tools,k==='G3'?allowed.filter(t=>t.function.name==='prepare_action'):allowed,'REGISTRY');
  }else need(!tools&&!tool_choice,'G4_TOOLS');
  if(action)need(!/openingSpeech|lastSpeech|comparison|observers|briefHash|记忆宫殿·历史资料|剧情记忆 · 仅作历史资料/.test(
    JSON.stringify(messages.slice(0,2))),'ACTION_HISTORY');
  if(k==='G3'){
    same(messages.slice(0,2),prior.prefix,'FROZEN_INPUT');
    same(messages[2],prior.message,'OPAQUE_METADATA');
    need(messages[3].tool_call_id===prior.message.tool_calls[0].id,'READ_ID');
    same(JSON.parse(messages[3].content),prior.output,'READ_SCOPE');
  }
  if(k==='G4')same(messages.slice(1),prior.history,'PENDING_HISTORY');
  if(k==='G5')same(messages.slice(1,5),prior.adopted,'ADOPTED_HISTORY');
  return {slot:k,profile,task:roles[k],cardHash:c.sourceHash,cardId:f.cardId,player:id,requestId,parameters,input,
    matched,systemHash:hash(effective),worldbookCount:doc.worldbook.entries.length,frame,revision,turn,
    packet:clone(packet),packetHash:hash(packet),measure:meter(packet,book)};
}

export async function runEngineProbe({directory,id,catalog,exchange,save}){
  const prior={},stages=[],times={},answers={},relays=[];
  let f,rules,before,problem,active,committed=false;
  const complete=async c=>{
    try{
      const k=active;
      active=null;
      need(roles[k]&&!stages.includes(k),'UNPLANNED_REQUEST');
      const ctx=checkPacket(f,c,k,id,rules,prior);
      stages.push(k);
      await save(k+'-host-input',ctx);
      const b=await exchange(k,ctx);
      answers[k]=b.raw;
      if(k==='G4'){
        const evidence=textEvidence(b.sse,b.raw,model);
        await save(k+'-text',evidence);
        return {status:'completed',finishReason:'stop',message:{role:'assistant',content:b.raw},recordedStream:b.sse};
      }
      const parsed=decodeSSE(b.sse,ctx.packet.tools);
      same(parsed.message,b.message,'NATIVE_REPLY');
      need(parsed.finishReason===b.finishReason&&(parsed.message.content||'')===b.raw,'NATIVE_FINISH');
      const calls=parsed.message.tool_calls??[],tool=calls[0];
      const name=tool?.function.name,args=tool&&JSON.parse(tool.function.arguments);
      await save(k+'-decision',{name:name??null,arguments:args??null,id:tool?.id??null,finish:parsed.finishReason});
      if(k==='G5'){
        need(!calls.length&&parsed.finishReason==='stop'&&b.raw.trim(),'G5_UNEXPECTED_ACTION');
      }else{
        need(calls.length===1&&parsed.finishReason==='tool_calls',k+'_TOOL_REQUIRED');
        if(k==='G1'){
          need(name==='request_action_review','G1_TRANSFER');same(args,{},'G1_ARGUMENTS');
          prior.history=ctx.packet.messages.slice(1);
          active='G2';
        }else if(k==='G2'&&name==='query_local_state'){
          prior.prefix=ctx.packet.messages;
          prior.message=clone(parsed.message);
          const scope=rules.engine.scope(before.state,request);
          const binding={id,state:before.state,stateRevision:3,binding:before.binding,scope};
          prior.output=rules.registry.execute(name,args,binding,{allowed:[name]}).output;
          await save('read-check',{id:tool.id,output:prior.output});
          active='G3';
        }else{
          need(name==='prepare_action','EXPECTED_PROPOSAL');
          same(args,origin,'WRONG_PROPOSAL');
        }
      }
      return {...parsed,recordedStream:b.sse};
    }catch(error){problem=error;throw error;}
  };
  const open=()=>{
    const control=simulatedControl({engine:true,complete}),fetcher=control.fetcher;
    control.fetcher=async(url,options,sha,replay)=>{
      if(replay){
        need(!active&&stages.at(-1)==='G5'&&!relays.length&&replay.message.content===answers.G5,'UNEXPECTED_REPLAY');
        relays.push({slot:'G5',hash:hash(replay.message.content),requestId:JSON.parse(options.body).requestId});
      }
      return fetcher(url,options,sha,replay);
    };
    return openFixture(directory,51,false,catalog,control);
  };
  const get=()=>f.get(id);
  const stored=async()=>{
    const record=await f.host.store.read(id);
    f.host.managed.verify(record);
    return record;
  };
  const archive=async name=>{
    const s=await get(),m=(await stored()).managed;
    await save(name,snapshot(s,m));
    return {s,m};
  };
  const recordStory=async(k,input)=>{
    const next=await f.send(await get(),input);
    if(problem)throw problem;
    const t=next.turns.at(-1);
    need(next.operation.status==='complete'&&!next.managed.pendingStory&&!next.managed.review&&t.input===input&&
      next.turns.length===(k==='G4'?5:6)&&t.raw===answers[k],'ARCHIVE_'+k);
    const record=await stored();
    same(protect(record.managed),prior.final,'LEDGER_CHANGED');
    const history=record.history.slice(-4).map((e,i)=>i%2?
      {...e,content:turnReading(record,record.turns.length-(i===1?1:0),e.content)}:e);
    need(!/request_action_review|prepare_action|tool_calls|thought_signature/.test(JSON.stringify(history)),'HISTORY_TOOL_LEAK');
    await save(k+'-outcome',{...snapshot(next,record.managed),input,raw:t.raw,html:t.html,history,archivedAt:clock()});
    return history;
  };
  f=await open();
  try{
    // The saved plugin policy has a two-turn default even if not enabled.
    // Grant it on the disposable copy only, via the ordinary session API.
    const path='sessions/'+id+'/history-window';
    const original=await get();
    need(original.revision===12,'SEED_REVISION');
    if(!(await f.api(path)).enabled)await f.enablePlugin(original,'rpg.history-window');
    const policy=await f.api(path);
    need(policy.enabled&&policy.config.turns===2,'HISTORY_WINDOW');
    await save('window',{original:original.revision,policy});
    const start=await archive('before');
    before=start.m;
    rules=f.host.managed.resolve(before.preset).rules;
    const s=start.s;
    need(s.turns.length===4&&before.stateRevision===3&&before.events.length===3&&
      before.binding.adapterVersion==='10'&&!before.review&&!s.managed.pendingStory,'CHECKPOINT');
    need(hash(before.state)==='f82318ee161a85d8554f3ccbf8086ad77879ad1ae0272e32564597e82a0187e6','START_STATE');
    active='G1';times.request=clock();
    const result=await f.act(s,'chat',{input:request});
    times.preview=clock();
    if(problem)throw problem;
    need(!active&&result.status==='review'&&['G2','G3'].includes(stages.at(-1)),'PROPOSAL_MISSING');
    const proposed=await archive('options');
    same(protect(proposed.m),protect(before),'PREMATURE_CHANGE');
    same(proposed.m.review.engine.origin,origin,'PROPOSAL_DRIFT');
    const plan=proposed.s.managed.review.plan;
    need(proposed.s.managed.review.input===request&&plan.choice===null&&plan.options.length===2,'CHOICE_REQUIRED');
    for(const [i,key,cmd,end,credit] of [[0,'return-first',onlyReturn,1980,2],[1,'accept-late',origin,2100,0]]){
      const option=plan.options[i],check=rules.rule.evaluate(before.state,cmd);
      need(option.key===key&&check.state.clock===end&&check.state.resources.credit===credit&&
        check.state.resources.wallet===100&&check.state.resources.held===0,'WRONG_CHOICES');
      same(option.preview,check.result,'PREVIEW_DRIFT');
    }
    await f.respond(proposed.s,'choose',{choice:'return-first'});
    const selected=await archive('selected');
    same(protect(selected.m),protect(before),'CHARGED_ON_CHOICE');
    const finalPlan=selected.s.managed.review.plan;
    need(finalPlan.choice==='return-first'&&!finalPlan.options.length,'WRONG_CHOICE');
    same(finalPlan.preview,plan.options[0].preview,'REPLACED_CHOICE');
    const expected=clone(before.state);
    Object.assign(expected.resources,{wallet:100,held:0,credit:2});
    expected.clock=1980;expected.holders.cart='merchant';expected.due.cart=null;expected.place='market';
    same(rules.rule.evaluate(before.state,onlyReturn).state,expected,'UNEXPECTED_EFFECTS');
    const operationId=randomUUID();
    await save('confirmation',{operationId,proposalId:selected.s.managed.review.proposalId,choice:'return-first'});
    times.confirm=clock();
    const response=await f.respond(selected.s,'confirm',{operationId});
    times.receipt=clock();
    const lookup=await f.api('sessions/'+id+'/managed?operationId='+operationId);
    await save('receipt',{operationId,response,lookup});
    need(response.status==='executed'&&!response.replayed&&!!response.receipt,'NO_RECEIPT');
    same(response.receipt,lookup.result.receipt,'LOOKUP');
    const issued=await archive('committed'),m=issued.m,event=m.events.at(-1);
    need(m.stateRevision===4&&m.events.length===4&&event.operationId===operationId&&event.forTurn===5&&
      !m.review&&issued.s.managed.pendingStory.input===request,'COMMIT_COUNT');
    same(m.events.slice(0,-1),before.events,'CHANGED_PREFIX');
    same(event.action,onlyReturn,'ACTION_CHANGED');
    same(event.plan,{origin,choice:'return-first'},'PLAN_CHANGED');
    same(m.state,expected,'WRONG_SETTLEMENT');
    committed=true;
    prior.final=protect(m);
    await save('guard',{operationId,stages:[...stages],times,verified:true});
    active='G4';
    prior.adopted=await recordStory('G4',request);
    times.written=clock();
    need(!active,'STORY_NOT_REQUESTED');
    await f.close();
    f=await open();
    const opened=await archive('reopened');
    same(protect(opened.m),prior.final,'RESTORE_STATE');
    need(opened.s.turns.length===5&&opened.s.turns[4].raw===answers.G4&&!opened.s.managed.pendingStory,'RESTORE_STORY');
    times.question=clock();active='G5';
    const q=await f.act(opened.s,'chat',{input:question});
    if(problem)throw problem;
    need(q.status==='narrate'&&!active,'WRONG_ROUTE');
    await recordStory('G5',question);
    times.answered=clock();
    need(relays.length===1,'REPLAY_COUNT');
    return {stages,times,committed,relays};
  }catch(error){
    throw problem??error;
  }finally{
    try{
      await save('path',{stages,times,committed,relays});
      await archive('terminal');
    }finally{await f.close();}
  }
}
