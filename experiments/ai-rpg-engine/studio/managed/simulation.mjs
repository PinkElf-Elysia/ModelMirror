// Controlled *simulation* for an isolated local hall. No global fetch or
// provider credentials. Only the final, scoped gateway is simulated.
import {randomUUID} from 'node:crypto';
import {engineCatalog} from './engine-pack.mjs';
import {engineAssistant,engineVoice} from './engine-fixture.mjs';
import {engineStory} from './engine-story.mjs';
import {hash,need} from '../../agent-core/contracts.mjs';
import {simulatedWire} from '../../agent-core/actions/transport.mjs';
import {packs} from './packs.mjs';
import {directCards,fixtureStory,fixtureWitness} from './consent/catalog.mjs';
import {smallMessages,largeMessages} from '../../plugins/auto-summary-v2.mjs';
import {isDirectorInstruction} from '../../agent-core/managed/opportunity.mjs';
import {participantInstruction} from '../../agent-core/managed/participant.mjs';
import {participantPack,participantReply,participantWitness} from './participant-packs.mjs';
import {evolutionPack} from './evolution-packs.mjs';
import {selectorReply,evolutionWitness,evolutionStory} from './evolution-fixture.mjs';
import {disclosurePack} from './disclosure-packs.mjs';
import {witnessReply,disclosureStory} from './disclosure-fixture.mjs';
import {speakerInstruction,witnessInstruction} from '../../agent-core/managed/speech.mjs';
import {simulatedSpeech} from './voice-fixture.mjs';
import {offlineAction} from './offline.mjs';
import {SUMMARY_INSTRUCTION} from '../summary-state.mjs';
import {COMPRESSION_INSTRUCTION} from '../summary-compression.mjs';
import {MEMORY_INSTRUCTION} from '../memory-task-state.mjs';

const pin=(id,max_tokens,dialogue)=>({model:'google/gemini-3.8-flash',name:dialogue?'第三轮 · 离线模拟':'第二轮 · 离线模拟',
  selectionId:'simulation-'+id,selectionRevision:'sim-v2',available:true,contextLength:1048576,
  parameters:{temperature:0.7,top_p:0.8,max_tokens}});

const small=smallMessages({})[0].content,large=largeMessages('',[])[0].content;
function reply(pack,messages,boundary,disclosure,evolution,participant,engine) {
  const system=messages[0].content;
  if(boundary&&system===small)return '离线小总结 · 本轮谈话作为历史资料保留。';
  if(boundary&&system===large)return '离线大总结 · 已合并此前的场景记录。';
  if(pack.scenes&&system===witnessInstruction)return fixtureWitness(pack,JSON.parse(messages[1].content));
  if(participant&&system===participantInstruction)return participantReply(JSON.parse(messages[1].content));
  if(participant&&system===witnessInstruction){
    const brief=JSON.parse(messages[1].content);
    return participantWitness(brief)??evolutionWitness(brief);
  }
  if(evolution&&isDirectorInstruction(system))return selectorReply(JSON.parse(messages[1].content));
  if(evolution&&system===witnessInstruction)return evolutionWitness(JSON.parse(messages[1].content));
  if(disclosure&&system===witnessInstruction)return witnessReply(JSON.parse(messages[1].content));
  if(engine&&system===speakerInstruction)return engineVoice(JSON.parse(messages[1].content));
  if(system===speakerInstruction)return simulatedSpeech(JSON.parse(messages[1].content));
  if(system===SUMMARY_INSTRUCTION||system===COMPRESSION_INSTRUCTION)return '离线摘要样例。';
  if(system===MEMORY_INSTRUCTION)return '{"operations":[]}';
  const frame=system.split('【宿主已核准的本轮资料】\n')[1]?.split('\n')[0];
  if(!frame)return '离线演示：开局档案与当前输入已送达本地会话。';
  if(engine)return engineStory(pack,JSON.parse(frame),messages.at(-1).content);
  if(pack.scenes)return fixtureStory(pack,JSON.parse(frame));
  if(evolution){
    const scene=JSON.parse(frame),story=evolutionStory(pack,scene,messages.at(-1).content);
    return pack.describeDecision?.(scene,story)??story;
  }
  if(disclosure)return disclosureStory(pack,JSON.parse(frame),messages.at(-1).content);
  return pack.story(JSON.parse(frame),messages.at(-1).content,boundary);
}

export function simulatedControl({limit=100,observe=()=>{},complete=null,dialogue=false,boundary=false,disclosure=false,evolution=false,participant=false,agreement=false,engine=false}={}) {
  if(engine){
    need(engine===true&&!agreement&&!participant&&!evolution&&!disclosure,'ENGINE_OFFLINE_ONLY');
    boundary=true;
  }
  if(agreement){
    need(agreement===true&&!participant&&!evolution&&!disclosure,'CONSENT_OFFLINE_ONLY');
    boundary=true;
  }
  const catalog=engine?engineCatalog:agreement?directCards():packs;
  if(participant)evolution=true;
  if(evolution)disclosure=true;
  if(disclosure)boundary=true;
  if(boundary)dialogue=true;
  const story=pin('story',16384,dialogue),native=pin('native',8192,dialogue);
  if(boundary)story.name=native.name='第四轮 · 离线模拟';
  if(disclosure)story.name=native.name='第五轮 · 离线模拟';
  if(evolution)story.name=native.name='第六轮 · 离线模拟';
  if(participant)story.name=native.name='第七轮 · 离线模拟';
  if(agreement)story.name=native.name='第八轮 · 离线模拟';
  if(engine)story.name=native.name='浮城与卡店 · 离线模拟';
  const serviceToken='fixture-'+randomUUID();
  return {limit,serviceToken,enabled:true,baseURL:'http://127.0.0.1:1/',
    managedTrial:{channel:'simulation',story,native,dialogue,boundary,...(engine?{engine:true}:{}),...(disclosure?{disclosure:true}:{}),...(evolution?{evolution:true}:{}),...(participant?{participant:true}:{}),...(agreement?{agreement:true}:{}),sources:catalog.map(p=>p.sha)},
    async fetcher(url,options,sourceHash,replay=null){
      const original=catalog.find(p=>p.sha===sourceHash);
      const profilePack=original&&disclosure?disclosurePack(original):original;
      const timed=profilePack&&evolution?evolutionPack(profilePack):profilePack;
      const pack=participant&&timed?participantPack(timed):timed;
      const profile=url.searchParams.get('profile'), tools=profile==='core-query-r3';
      const selected=tools?native:story;
      need(pack&&url.origin==='http://127.0.0.1:1'&&options.redirect==='error'&&
        (tools||profile==='published-hall-v1')&&options.headers.Authorization==='Bearer '+serviceToken,'SIMULATION_SCOPE');
      if(options.method==='GET'){
        need(url.pathname==='/api/rpg/v1/models','SIMULATION_ROUTE');
        return Response.json({models:[selected]});
      }
      need(options.method==='POST'&&url.pathname==='/api/rpg/v1/'+(tools?'scene/':'')+'chat/completions','SIMULATION_ROUTE');
      const b=JSON.parse(options.body);
      need(b.selectionId===selected.selectionId&&b.selectionRevision===selected.selectionRevision&&
        hash(b.parameters)===hash(selected.parameters)&&tools===!!b.tools,'SIMULATION_SELECTION');
      const call={profile,body:structuredClone(b),sourceHash};
      if(replay)need(engine&&!tools&&replay.finishReason==='stop','ENGINE_REPLAY');
      else await observe(call);
      let result=replay??await complete?.(call);
      if(!result&&engine&&tools)result=engineAssistant(pack,b);
      if(!result && tools) {
        const user=b.messages.findLast(m=>m.role==='user');
        result=await offlineAction(pack,{...b,messages:[b.messages[0],user,...b.messages.slice(b.messages.indexOf(user)+1)]});
        const tool=result.message.tool_calls?.[0];
        if(tool)tool.extra_content={google:{thought_signature:'simulated-opaque-signature'}};
      }
      result??={status:'completed',finishReason:'stop',message:{role:'assistant',content:reply(pack,b.messages,boundary,disclosure,evolution,participant,engine)}};
      const {message,finishReason}=result;
      // A local verifier may supply an already checked, archived SSE response.
      // The receipt always belongs to this simulated request, never the archive.
      const raw=message.content||'',sse=result.recordedStream??simulatedWire(result);
      const receipt={gateway:'rpg_scoped',sessionId:b.sessionId,requestId:b.requestId,
        selectionId:b.selectionId,selectionRevision:b.selectionRevision,requestedModel:selected.model,
        actualModel:selected.model,parameters:b.parameters,status:'complete',httpStatus:200,
        error:null,dispatched:true,retries:0,requestHash:hash(b),rawHash:hash(raw),sseHash:hash(sse)};
      // Model a terminal text receipt exactly as the archive's evidence
      // reader expects. A complete transport with incomplete text is a failure.
      if(engine&&!tools&&(['length','content_filter'].includes(finishReason)||finishReason==='stop'&&!raw.trim()))
        return Response.json({raw,sse,receipt:{...receipt,status:'failed_or_unknown',error:'rpg_incomplete_output'}},{status:502});
      return Response.json(tools?{raw,sse,message,finishReason,receipt:{...receipt,messageHash:hash(message)}}:{raw,sse,receipt});
    }};
}
