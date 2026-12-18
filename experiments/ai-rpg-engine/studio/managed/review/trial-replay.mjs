// Local counterexample only. Read and cross-check the R1 samples, then
// exercise a different, isolated R2 session with simulated transport. This
// never submits the new prompts to the model that wrote the old answers.
import {mkdtemp,readFile,realpath,writeFile} from 'node:fs/promises';
import {isAbsolute,join,relative} from 'node:path';
import {hash,need} from '../../../agent-core/contracts.mjs';
import {decodeSSE} from '../../../agent-core/actions/transport.mjs';
import {openFixture,row,scene} from '../fixture.mjs';
import {simulatedControl} from '../simulation.mjs';
import {packs} from '../packs.mjs';
import {textEvidence} from './text-evidence.mjs';

const [src,dest]=process.argv.slice(2);
need(src&&dest&&isAbsolute(src)&&isAbsolute(dest),'REPLAY_PATHS');
const input=await realpath(src),output=await realpath(dest);
const distance=relative(input,output);
need(isAbsolute(distance)||distance==='..'||/^\.\.[/\\]/.test(distance),'SEPARATE_REPLAY_OUTPUT');
const read=async file=>JSON.parse(await readFile(join(input,file+'.json'),'utf8'));
const initial=await read('baseline'),report=await read('result'),checkpoint=await read('settled');
const equal=(a,b,code)=>need(hash(a)===hash(b),code);
need(report.mode==='real'&&report.calls.map(c=>c.slot).join()==='A1,B1,C1'&&
  initial.sourceHash===packs[0].sha&&checkpoint.events.length===5,'REPLAY_SAMPLE');
equal(checkpoint.events,report.actions.map(a=>a.receipt),'CHECKPOINT_CHANGED');
const replies=[],receipts=[];
for(const step of report.calls){
  const {slot}=step;
  const req=await read(slot+'-request');
  const {raw,sse,message,receipt:r,finishReason}=await read(slot+'-response');
  equal(r,step.receipt,'RECEIPT_CHANGED');
  need(r.status==='complete'&&r.dispatched===true&&r.retries===0&&r.sessionId===report.sessionId&&
    r.requestId===req.requestId&&hash(req)===r.requestHash&&hash(raw)===r.rawHash&&hash(sse)===r.sseHash&&
    r.actualModel===report.limits.model&&r.requestedModel===r.actualModel,'REPLAY_BINDING');
  const user=report.inputs[slot[0]];
  equal(req.messages.slice(1).map(m=>m.content),[initial.input,initial.raw,user],'REPLAY_HISTORY');
  let result;
  if(slot==='C1'){
    textEvidence(sse,raw,r.actualModel);
    result={status:'completed',finishReason:'stop',message:{role:'assistant',content:raw}};
  }else{
    result=decodeSSE(sse,req.tools);
    need(result.finishReason===finishReason&&finishReason==='tool_calls'&&hash(message)===r.messageHash&&
      hash(result.message)===r.messageHash,'REPLAY_TOOL');
  }
  replies.push({result:{...result,recordedStream:sse},user,tools:req.tools??[],original:r.requestHash});
  receipts.push({slot,originalRequestHash:r.requestHash,replyHash:hash(result.message),streamHash:r.sseHash,
    originalSystemBytes:Buffer.byteLength(req.messages[0].content)});
}
const dir=await mkdtemp(join(output,'counterexample-'));
const calls=[];
const simulated=simulatedControl({observe:c=>calls.push(c),complete:({body})=>{
  if(calls.length===1)return {status:'completed',finishReason:'stop',message:{role:'assistant',content:initial.raw}};
  if(calls.length===5)return; // New readback uses the normal authored simulation.
  const sample=replies[calls.length-2];
  need(sample&&body.messages.at(-1).content===sample.user&&hash(body)!==sample.original,'REPLAY_INPUT');
  equal(body.tools??[],sample.tools,'REPLAY_SCOPE');
  equal(body.messages.slice(1).map(m=>m.content),[initial.input,initial.raw,sample.user],'HISTORY_DRIFT');
  const system=body.messages[0].content;
  const projection=scene(body.messages);
  Object.assign(receipts[calls.length-2],{trialSystemBytes:Buffer.byteLength(system),
    causeAndWitnessBytes:Buffer.byteLength(JSON.stringify({reasons:projection.reasons,observers:projection.observers}))});
  return sample.result;
}});
const open=()=>openFixture(join(dir,'host'),51,false,undefined,simulated);
let f=await open();
try{
  let s=await f.provision(await f.create());
  s=await f.send(s,initial.input);
  need(s.operation.status==='complete'&&hash(s.turns[0].raw)===hash(initial.raw),'REPLAY_OPENING');
  await f.enablePlugin(s,'rpg.history-window');
  const denied=await f.propose(await f.get(s.id),report.inputs.A);
  s=await f.get(s.id);
  need(denied.status==='blocked'&&denied.trace[0].error==='ACTION_PRECONDITION'&&
    !s.managed.review&&!s.managed.stateRevision,'AUTHORIZATION');
  s=await f.run(s,report.inputs.B);
  for(const e of checkpoint.events.slice(1))s=await f.run(s,e.action);
  const ledger=async()=> (await f.host.store.read(s.id)).managed;
  const pick=events=>events.map(({action,changes,end,afterHash,forTurn})=>({action,changes,end,afterHash,forTurn}));
  equal(pick((await ledger()).events),pick(checkpoint.events),'SETTLEMENT_DRIFT');
  const before=(await ledger()).digest;
  s=await f.send(s,report.inputs.C);
  const original=replies[2].result.message.content;
  need(s.operation.status==='complete'&&hash(s.turns.at(-1).raw)===hash(original),'REPLY_DRIFT');
  const frame=scene(calls[3].body.messages);
  need(frame.receipts.length===5&&/等候.*10 分钟.*16:00/.test(frame.reasons.at(-1).comparison)&&
    /迟到 10 分钟/.test(frame.reasons.at(-1).result),'REPLAY_REASON');
  const observer=JSON.stringify(frame.observers);
  need(/一盏纸灯/.test(observer)&&!/乙件|另一盏|寄修|珂尔|等候|收条|凭据/.test(observer),'WITNESS_DRIFT');
  await f.close();
  f=await open();
  s=await f.send(await f.get(s.id),'核对上次赴约的经过和手里的纸灯。');
  const messages=calls.at(-1).body.messages;
  need(calls.length===5&&s.operation.status==='complete'&&hash(messages.at(-2).content)===hash(original),'REPLAY_READBACK');
  equal(scene(messages),{...frame,turn:3,receipts:[]},'EVIDENCE_DRIFT');
  need((await ledger()).digest===before&&/未授权/.test(row(s,'grant/proxy'))&&
    /掌柜/.test(row(s,'item/second'))&&row(s,'resource/wallet')==='30 珂尔','STATE_DRIFT');
  const prose=original.split('<details')[0];
  const result={mode:'offline-counterexample',realCalls:0,reusedOriginalStreams:true,recorded:receipts,simulatedRequests:calls.length,
    historyRetainsOriginal:true,ledgerUnchangedAfterStory:true,remainingReceipts:s.managed.unread,
    denial:denied.trace[0].error,localEvents:s.managed.events.length,readback:scene(messages),
    originalProse:{han:prose.match(/[\u3400-\u9fff]/gu)?.length??0,
      conflictingTimeWords:prose.includes('一刻钟')&&prose.includes('十分钟'),asksAboutSecondLamp:prose.includes('另一盏')}};
  await writeFile(join(dir,'verified.json'),JSON.stringify(result,null,2)+'\n',{flag:'wx'});
  console.log(dir,JSON.stringify({mode:result.mode,realCalls:0,localEvents:result.localEvents,original:result.originalProse}));
}finally{await f.close();}
