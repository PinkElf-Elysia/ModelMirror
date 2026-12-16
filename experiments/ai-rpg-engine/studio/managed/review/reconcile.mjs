// Receipt-only restore. No dispatch, tool feedback, proposal or confirmation path.
import {cp,mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {hash,need} from '../../../agent-core/contracts.mjs';
import {visibleText} from '../../../harness/measurement.mjs';
import {textEvidence} from './text-evidence.mjs';
import {openFixture,scene} from '../fixture.mjs';

const base='C:/tmp/mm-rpg-managed-phase2-r1/gemini-v1';
const dir=join(base,'real-live-01');
const read=async name=>JSON.parse(await readFile(join(dir,name+'.json'),'utf8'));
const report=await read('result'), cleanup=await read('cleanup'), audit=await read('dispatch-audit');
need(report.mode==='real'&&report.error.code==='TEXT_TRUNCATED'&&report.actions.length===5&&
  report.calls.map(c=>c.slot).join()==='A1,B1,C1'&&cleanup.credentialDirectoryRemoved&&cleanup.localTokenRemoved,'TRIAL_ONLY');
const same=(a,b,code)=>need(hash(a)===hash(b),code);
need(audit.length===3&&audit.every(a=>a.status==='succeeded'),'AUDIT');
const stats=[];
for(const c of report.calls){
  const k=c.slot;
  const {raw,sse,receipt:r,message}=await read(k+'-response');
  const sent=await read(k+'-upstream'), request=await read(k+'-request');
  same(r,c.receipt,'EXPECTED_RECEIPT');
  need(r.status==='complete'&&r.dispatched===true&&!r.error&&r.retries===0&&r.requestId===request.requestId&&
    r.sessionId===report.sessionId&&r.requestHash===hash(request)&&r.rawHash===hash(raw)&&r.sseHash===hash(sse)&&
    r.actualModel===report.limits.model&&r.actualModel===r.requestedModel&&audit.some(a=>a.id===r.runId),'BINDING');
  same(sent.messages,request.messages,'UPSTREAM_MESSAGES');
  same(sent.tools??[],request.tools??[],'UPSTREAM_TOOLS');
  same(sent.provider.only,['google-ai-studio'],'ENDPOINT');
  need(!sent.provider.allow_fallbacks&&sent.max_tokens===c.maxTokens,'MODEL_STRATEGY');
  const frames=sse.split(/\r?\n/).filter(l=>l.startsWith('data:')&&l.slice(5).trim()!=='[DONE]').map(l=>JSON.parse(l.slice(5)));
  const metered=frames.filter(f=>f.usage);
  need(metered.length===1&&metered[0].usage.cost>0&&metered[0].usage.cost<=c.cap,'USAGE');
  if(k!=='C1'){
    same(hash(message),r.messageHash,'MESSAGE_HASH');
    const tool=message.tool_calls[0];
    const trace=report[k[0]].result.trace[0];
    need(tool.id===trace.callId&&tool.function.name===trace.name,'TOOL_PAIR');
    same(JSON.parse(tool.function.arguments),trace.args,'TOOL_ARGS');
  }
  stats.push({slot:k,usd:metered[0].usage.cost,tokens:r.usage,elapsedMs:c.elapsedMs});
}
const {raw,sse,receipt}=await read('C1-response');
const stream=textEvidence(sse,raw,receipt.actualModel);
const request=await read('C1-request');
const snapshot=await read('settled');
same(snapshot.events,report.actions.map(a=>a.receipt),'SETTLED');
need(snapshot.events.length===5&&snapshot.stateRevision===5&&!snapshot.review,'CHECKPOINT');
const catalog=await read('host/local-catalog');
const review=await mkdtemp(join(base,'offline-replay-'));
const host=join(review,'host');
await cp(join(dir,'host'),host,{recursive:true,errorOnExist:true,force:false});
const open=()=>openFixture(host,51,true,catalog);
let f=await open();
const id=report.sessionId;
const state=async()=>(await f.host.store.read(id)).managed;
const assemble=async input=>{
  const m=await f.api('sessions/'+id+'/memory-palace');
  return (await f.host.store.prepareHistoryRequest(id,{input,expectedContextPolicyRevision:m.effectivePolicy.revision})).messages;
};
try{
  const s=await f.get(id);
  need(s.turns.length===1&&s.managed.unread===5&&s.managed.active,'REPLAY_ONLY');
  same(await state(),snapshot,'NO_CHANGE');
  const input=report.inputs.C;
  const messages=await assemble(input);
  same(messages,request.messages,'MATCH_PAID_INPUT');
  same(scene(messages),report.assembly.C.frame,'FROZEN_FRAME');
  let replays=0;
  f.host.managed.model=()=>{throw Error('NO_MODEL');};
  f.host.managed.reply=issued=>{
    need(++replays===1,'REPLAY_ONCE');
    same(issued,messages,'ACTUAL_STORY_INPUT');
    return raw;
  };
  const adopted=await f.send(s,input);
  need(replays===1&&adopted.operation.status==='complete'&&adopted.turns.length===2&&
    adopted.turns[1].raw===raw&&adopted.managed.unread===0,'IDENTICAL_REPLAY');
  same(await state(),snapshot,'REPLAY_CHANGED_STATE');
  const turn=adopted.turns[1];
  const panels=text=>[...text.matchAll(/<summary[^>]*>(.*?)<\/summary>/gis)].map(m=>visibleText(m[1]));
  const prose=visibleText(raw.split(/<details\b/i)[0]);
  const story={han:(prose.match(/\p{Script=Han}/gu)||[]).length,rawPanels:panels(raw),displayPanels:panels(turn.html),
    rawHash:hash(raw),displayHash:hash(turn.html),requestId:receipt.requestId,localReplayId:turn.requestId,
    rows:adopted.managed.rows,raw,prose,html:turn.html};
  same(story.displayPanels,['现场与日程','五界往来账','记忆'],'PANEL_ORDER');
  for(const r of story.rows)need(visibleText(turn.html).includes(r.value),'DISPLAY_ROW');
  await f.close();
  f=await open();
  const restored=await f.get(id);
  same(await state(),snapshot,'RELOAD_STATE');
  need(restored.turns[1].html===turn.html&&restored.turns[1].raw===raw&&restored.managed.unread===0,'RELOAD_STORY');
  const next=await assemble('继续。'), frame=scene(next);
  need(frame.receipts.length===0&&frame.revision===5&&next.at(-2).content===raw,'NO_REDELIVERY');
  same(frame.values,report.assembly.C.frame.values,'RELOAD_PROJECTION');
  const reload={state:snapshot.state,turnCount:restored.turns.length,receipts:frame.receipts,remaining:restored.managed.unread,
    previousRawHash:hash(next.at(-2).content),next};
  const result={recovery:'verified-saved-stream-only',stream,replays,additionalCalls:0,additionalActions:0,
    stats,costUSD:stats.reduce((sum,r)=>sum+Math.round(r.usd*1e9),0)/1e9,story,reload,ledgerHash:hash(snapshot)};
  await writeFile(join(review,'verified.json'),JSON.stringify(result,null,2),{flag:'wx'});
  console.log(JSON.stringify({review,stream,stats,total:result.costUSD,han:story.han,panels:story.displayPanels,
    state:reload.state,receipts:reload.receipts,remaining:reload.remaining}));
}finally{await f.close();}
