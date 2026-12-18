import assert from 'node:assert/strict';
import test from 'node:test';
import {mkdtemp,readFile,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {hash} from '../../agent-core/contracts.mjs';
import {createRules} from '../../agent-core/managed/rules.mjs';
import {createMemoryBudget} from '../published-memory-budget.mjs';
import {packs} from './packs.mjs';
import {simulatedControl} from './simulation.mjs';
import {trialTransport} from './trial-transport.mjs';
import {managedAdapter} from './adapter.mjs';

const card='hall-'+hash('trial').slice(0,48),adapter={sourceHash:packs[0].sha,channel:'simulation'};
async function setup(t,limit=2) {
  const calls=[],cfg=simulatedControl({observe:x=>calls.push(x),limit});
  const directory=await mkdtemp(join(tmpdir(),'managed-port-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const budget=await createMemoryBudget({directory,limit,cardId:card});
  const selection=structuredClone(cfg.managedTrial.story);
  const s={id:'trial-session',revision:1,managed:{digest:'test'},modelState:{current:selection}};
  const tools=createRules(packs[0].presets[0].rules).registry.tools();
  const input={messages:[{role:'system',content:'任务'},{role:'user',content:'领取甲件'}],tools,tool_choice:'auto'};
  const port=()=>trialTransport(cfg,adapter,card).actions(budget);
  return {calls,cfg,s,input,port,budget,directory};
}
test('trial only accepts host-bound, separate profiles and explicit admission for non-simulated traffic',async t=>{
  const {cfg,s,input,budget,calls}=await setup(t);
  const scope=cfg.managedTrial;
  assert.throws(()=>trialTransport({...cfg,fetcher:null},adapter,card),/DISABLED/);
  assert.throws(()=>trialTransport({...cfg,baseURL:'https://example.invalid/'},adapter,card),/ENDPOINT/);
  assert.throws(()=>trialTransport(cfg,{...adapter,sourceHash:hash('unknown')},card),/DISABLED/);
  assert.throws(()=>trialTransport({...cfg,managedTrial:{...scope,native:scope.story}},adapter,card),/PIN/);
  const gated={...cfg,baseURL:'http://127.0.0.1:19311/',managedTrial:{...scope,channel:'controlled'}};
  const open=()=>trialTransport(gated,{...adapter,channel:'controlled'},card);
  assert.throws(open,/ENDPOINT/);
  gated.managedTrial.authorize=()=>false;
  gated.fetcher=(url,o,sha)=>cfg.fetcher(new URL(url.pathname+url.search,cfg.baseURL),o,sha);
  const trial=open();
  await assert.rejects(trial.actions(budget).dispatch(s,'denied',input,0),/APPROVAL_REQUIRED/);
  await assert.rejects(trial.control.fetcher(new URL('/api/rpg/v1/chat/completions?profile=published-hall-v1',gated.baseURL),
    {method:'POST',body:JSON.stringify(scope.story)}),/APPROVAL_REQUIRED/);
  assert.equal(calls.length,0);
  assert.equal((await budget.status()).remaining,2);
});
test('tool and story share a real budget ledger, stale model selection and repeated requests do not consume it',async t=>{
  const {s,input,port,budget,calls,cfg,directory}=await setup(t);
  const first=port();
  const result=await first.dispatch(s,'abc',input,0);
  assert.equal(result.message.tool_calls[0].function.name,'query_local_state');
  assert.equal(await first.pending(s.id,'abc'),true);
  assert.equal(await first.pending('other','abc'),false);
  await assert.rejects(port().dispatch(s,'abc',input,0),/ALREADY_RESERVED/);
  const nativeResult=await readFile(join(directory,'published/slot-1/managed-result.json'),'utf8');
  assert(!nativeResult.includes(cfg.serviceToken));
  assert.equal(JSON.parse(nativeResult).receipt.requestId,calls[0].body.requestId);
  const [lease]=await budget.reserve(hash('story'),s.id,[{stageId:'story',purpose:'story'}]);
  await budget.dispatched(lease,hash('story-id'),hash('body'));
  await assert.rejects(first.dispatch(s,'other',input,0),/BUDGET_EXHAUSTED/);
  s.modelState.current.selectionRevision='stale';
  await assert.rejects(first.dispatch(s,'wrong',input,0),/SELECTION_CHANGED/);
  assert.equal(calls.length,1);
  assert.equal((await budget.status()).used,2);
});
test('lost, forged or truncated native replies remain claimed after restart',async t=>{
  for(const failure of ['timeout','message','stream','model','secret']){
    const {s,input,port,cfg,calls,budget}=await setup(t);
    const sim=cfg.fetcher;
    cfg.fetcher=async(...args)=>{
      const response=await sim(...args);
      if(args[1].method==='GET')return response;
      if(failure==='timeout')throw Error('lost response');
      const value=await response.json();
      if(failure==='message')value.message.tool_calls[0].id='mismatch';
      if(failure==='stream'){value.sse=value.sse.replace('[DONE]','');value.receipt.sseHash=hash(value.sse);}
      if(failure==='model')value.receipt.actualModel='unknown';
      if(failure==='secret')value.meta=cfg.serviceToken;
      return Response.json(value);
    };
    await assert.rejects(port().dispatch(s,'abc',input,0),/UNCONFIRMED/);
    assert(await port().pending(s.id,'abc'));
    await assert.rejects(port().dispatch(s,'abc',input,0),/ALREADY_RESERVED/);
    assert.equal(calls.length,1);
    assert.equal((await budget.status()).used,1);
  }
});
test('a controlled speaker needs separate admission and a matching story grant before dispatch',async t=>{
  const {cfg,s,calls}=await setup(t);
  assert.throws(()=>managedAdapter({},adapter.sourceHash,'controlled',true),/SPEECH_OFFLINE_ONLY/);
  const scope={...cfg.managedTrial,channel:'controlled',dialogue:true,authorize:()=>true};
  const gated={...cfg,baseURL:'http://127.0.0.1:19311/',managedTrial:scope};
  const a={...adapter,channel:'controlled',voices:{}};
  const task={selection:scope.story,stageId:'managed-speaker',purpose:'story',sessionId:s.id,
    requestId:hash('actor'),messages:[{role:'user',content:'facts'}]};
  let sent=0,granted;
  const run=()=>trialTransport(gated,a,card).stories({async execute(){sent++;return {dispatched:true};}}).execute(task);
  assert.equal((await run()).failureCode,'MANAGED_APPROVAL_REQUIRED');
  scope.authorizeSpeech=()=>false;
  assert.equal((await run()).dispatched,false);
  scope.authorizeSpeech=x=>{granted=x;return true;};
  scope.authorize=()=>false;
  assert.equal((await run()).dispatched,false);
  assert.equal(sent,0);
  scope.authorize=x=>x===granted;
  assert.equal((await run()).dispatched,true);
  const {selection,sessionId,requestId,messages}=task;
  const {selectionId,selectionRevision,parameters}=selection;
  assert.equal(granted.requestHash,hash({sessionId,requestId,selectionId,selectionRevision,parameters,messages}));
  assert.equal(granted.cardId,card);
  assert.equal(granted.stageId,'managed-speaker');
  assert.equal(sent,1);
  assert.equal(calls.length,0);
});
