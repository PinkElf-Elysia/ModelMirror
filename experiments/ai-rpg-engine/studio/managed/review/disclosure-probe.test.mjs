// No provider, route, shared saves or secrets. Exercise the exact v5 request path.
import test from 'node:test';
import assert from 'node:assert/strict';
import {fileURLToPath} from 'node:url';
import {spawnSync} from 'node:child_process';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {createRules} from '../../../agent-core/managed/rules.mjs';
import {decodeSSE} from '../../../agent-core/actions/transport.mjs';
import {packs} from '../packs.mjs';
import {disclosurePack} from '../disclosure-packs.mjs';
import {runDisclosure,statement} from './disclosure-probe.mjs';

test('local review selects the explicit declarations without changing either legacy registry',()=>{
  const wire=fileURLToPath(new URL('./wire.mjs',import.meta.url));
  const workshop=packs.find(p=>p.presets[0].rules.id==='workshop');
  const store=packs.find(p=>p.presets[0].rules.id==='card-store');
  const declarations=p=>createRules(p.presets[0].rules).registry.tools();
  const messages=[{role:'system',content:'rules'},{role:'user',content:statement}];
  const send=(args,tools)=>{
    const input=JSON.stringify({kind:'request',request:{messages,tools,tool_choice:'auto'}});
    const r=spawnSync(process.execPath,[wire,...args],{input,encoding:'utf8',timeout:10000});
    assert.ifError(r.error);
    return [r.status,JSON.parse(r.stdout)];
  };
  const current=declarations(disclosurePack(workshop));
  assert.deepEqual(send([],declarations(workshop)),[0,{ok:true}]);
  assert.deepEqual(send(['--paper-only'],declarations(store)),[0,{ok:true}]);
  assert.deepEqual(send(['--workshop-disclosure'],current),[0,{ok:true}]);
  assert.deepEqual(send([],current),[1,{error:'TRANSPORT_TOOLS'}]);
  assert.deepEqual(send(['--workshop-disclosure'],declarations(store)),[1,{error:'TRANSPORT_TOOLS'}]);
});

test('isolated query continuation, one oral disclosure, changing refs and matching artist views',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'r5-review-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const saved=new Map();
  const save=async(k,x)=>{
    assert.ok(!saved.has(k));
    saved.set(k,structuredClone(x));
  };
  const exchange=async(k,ctx)=>{
    const text={G3:['你是说还没签收？',['k1']],G4:['你先前说没签，纸上却写着已签收？',['k2','k1']],
      G5:['收到封套了。',['k1']],G6:['顾客问的是每包二十五吗？',['k1','k2']]};
    const choice=k==='G1'?['query_local_state',{section:'actions'}]:k==='G2'?['prepare_action',{actionId:'tell',targetId:'account'}]:null;
    const delta=choice?{tool_calls:[{index:0,type:'function',id:'trial-'+k,function:{name:choice[0],arguments:JSON.stringify(choice[1])},
      extra_content:{google:{thought_signature:'test-signature'}}}]}:{content:JSON.stringify({line:text[k][0],sources:text[k][1]})};
    const model='google/gemini-3.8-flash';
    const choices=[{index:0,delta,finish_reason:choice?'tool_calls':'stop'}];
    const frames=[{model,choices},{model,choices:[],usage:{prompt_tokens:80,completion_tokens:25,total_tokens:105,cost:0}}];
    const sse=frames.map(frame=>'data: '+JSON.stringify(frame)+'\n\n').join('')+'data: [DONE]\n\n';
    return {raw:delta.content??'',sse,...(choice?decodeSSE(sse,ctx.packet.tools):{})};
  };
  const summary=await runDisclosure({directory,exchange,save});
  assert.deepEqual(summary.stages,['G1','G2','G3','G4','G5','G6']);
  assert.ok(summary.checks.length===4&&summary.checks.every(c=>c.adopted));
  assert.equal(saved.get('G2-host-input').packet.messages[2].tool_calls[0].extra_content.google.thought_signature,'test-signature');
  assert.equal(saved.get('action-outcome').additionalEvents,1);
  assert.equal(saved.get('action-outcome').commit.receipt.action.actionId,'tell');
  assert.equal(saved.get('tower-origin').positiveControl,false);
  const {history,claim,now}=saved.get('tower-persistence');
  assert.deepEqual(history,[4,5]);
  assert.equal(claim.key,now.key);
  assert.deepEqual([claim.ref,now.ref],['k1','k2']);
  for(const k of ['G5','G6']){
    const {sold,openOrder}=saved.get(k+'-branches');
    assert.deepEqual(sold.messages,openOrder.messages);
    assert.notDeepEqual(sold.state.rows,openOrder.state.rows);
  }
});
