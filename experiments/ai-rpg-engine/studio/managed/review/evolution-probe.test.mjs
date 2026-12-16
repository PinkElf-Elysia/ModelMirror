import assert from 'node:assert/strict';
import {cp,mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {hash} from '../../../agent-core/contracts.mjs';
import {continuation,runEvolutionProbe,resumeEvolutionProbe} from './evolution-probe.mjs';

const desk={phase:'review',answer:{choice:'desk'}};
const slot={phase:'review',answer:{choice:'slot'}};
const none={phase:'none',answer:{choice:null}};

test('only a valid abstention permits moving from G4 to a prior matching result',()=>{
  assert.equal(continuation([desk,slot,desk,slot]),slot);
  assert.equal(continuation([desk,slot,desk,none]),slot);
  assert.equal(continuation([desk,desk,slot,none]),desk);
  assert.equal(continuation([slot,desk,slot,none]),null);
  for(const phase of ['invalid','unknown','cancelled'])assert.equal(continuation([desk,slot,slot,{phase}]),null);
});

function response(obj){
  const raw=typeof obj==='string'?obj:JSON.stringify(obj);
  const frame={model:'google/gemini-3.8-flash',choices:[{index:0,delta:{content:raw},finish_reason:'stop'}]};
  return {raw,sse:['data: '+JSON.stringify(frame),'data: {"choices":[],"usage":{"cost":0}}','data: [DONE]',''].join('\n\n')};
}
test('ordinary v6 uses prior G1 only if G4 abstains and G2 misses, then binds one exact line to narration',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'r6-probe-'));
  t.after(()=>rm(directory,{force:true,recursive:true}));
  const records=new Map(),save=async(k,v)=>{assert.ok(!records.has(k));records.set(k,structuredClone(v));};
  const line='刚才是你自己看的灯。看清楚了吗？';
  const exchange=async(k,c)=>{
    assert.deepEqual(Object.keys(c.packet),['messages']);
    if(c.task==='director'){
      const choice=k==='G4'?null:'desk';
      return response({choice,basis:choice?['arrival','window']:[]});
    }
    if(c.task==='speaker')return response({line,sources:['k4']});
    assert.deepEqual(c.frame.openingSpeech,{name:'钟楼赴约者',line});
    return response('钟声渐远。你提着那盏纸灯，听对方把话说完。');
  };
  const r=await runEvolutionProbe({directory,exchange,save});
  assert.deepEqual(r.stages,['G1','G2','G3','G4','G5','G6']);
  assert.ok(r.adopted&&r.narrated);
  assert.equal(r.slot,'G1');
  assert.equal(r.localConfirmations,2);
  assert.equal(records.get('local-open').event.end,970);
  assert.equal(records.get('local-take').event.end,975);
  const end=records.get('G6-outcome');
  assert.equal(end.reopened.revision,7);
  assert.equal(end.fork.revision,3);
  assert.equal(end.reopened.spoken[0].line,line);
  assert.equal(records.get('next-not-dispatched').frame.revision,7);
});

const wrap=value=>'\x60\x60\x60json\n'+JSON.stringify(value)+'\n\x60\x60\x60';
for(const complete of [false,true])test('synthetic fenced batches · '+(complete?
  'a complete proposal reaches one opening, one completion, cited speech and narration':
  'a missing reference stops the run despite valid earlier proposals'),async t=>{
  const directory=await mkdtemp(join(tmpdir(),'r6-fenced-'));
  t.after(()=>rm(directory,{force:true,recursive:true}));
  const records=new Map();
  const save=async(k,v)=>{assert.ok(!records.has(k));records.set(k,structuredClone(v));};
  const line='我看到你登记了下一场。';
  const spoken=wrap({line,sources:['k4']});
  const exchange=async(k,c)=>{
    if(c.task==='director'){
      const input=JSON.parse(c.packet.messages[1].content);
      const refs=input.evidence.map(e=>e.ref);
      const choice=k==='G3'?null:k==='G1'?'desk':'slot';
      const basis=choice===null?[]:k==='G4'&&!complete?refs.slice(0,1):refs;
      return response(wrap({choice,basis}));
    }
    assert.ok(complete);
    if(c.task==='speaker'){
      const {known}=JSON.parse(c.packet.messages[1].content);
      assert.deepEqual(known.map(e=>e.ref),['k1','k2','k3','k4']);
      assert.equal(known[3].time,'16:20');
      assert.match(known[3].text,/登记/);
      return response(spoken);
    }
    assert.deepEqual(c.frame.openingSpeech,{name:'钟楼赴约者',line});
    assert.equal(c.frame.receipts.at(-1).at,'16:20');
    assert.equal(c.frame.receipts.at(-1).action,'登记下场');
    return response('下一场已经登记好了。你提着纸灯，听见钟楼下的人开口。');
  };
  const result=await runEvolutionProbe({directory,save,exchange});
  assert.deepEqual(['G1','G2','G3','G4'].map(k=>records.get(k+'-outcome').phase),
    ['review','review','none',complete?'review':'invalid']);
  if(!complete){
    assert.deepEqual(result.stages,['G1','G2','G3','G4']);
    assert.equal(result.slot,null);
    assert.equal(result.localConfirmations,0);
    assert.equal(records.get('G4-outcome').answer,null);
    for(const key of ['local-open','local-take','G5-host-input','G6-host-input'])assert.ok(!records.has(key));
    return;
  }
  assert.equal(result.slot,'G4');
  assert.equal(result.localConfirmations,2);
  assert.ok(result.adopted&&result.narrated);
  assert.equal(records.get('local-open').event.end,970);
  assert.equal(records.get('local-take').event.end,980);
  assert.equal(records.get('G5-outcome').record.rawHash,hash(spoken));
  const end=records.get('G6-outcome');
  assert.equal(end.reopened.revision,7);
  assert.equal(end.reopened.spoken[0].line,line);
  assert.equal(end.fork.revision,3);
  assert.equal(records.get('next-not-dispatched').frame.revision,7);
});

test('an independent pending sample needs its original reply and cannot select again or pay twice',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'r6-restore-'));
  t.after(()=>rm(directory,{force:true,recursive:true}));
  const prior=new Map();
  const original=response(wrap({choice:'slot',basis:['arrival','window']}));
  const comparison=await runEvolutionProbe({directory,save:async(k,v)=>prior.set(k,structuredClone(v)),
    exchange:async k=>k==='G2'?original:response({choice:'slot',basis:['window']})});
  assert.equal(comparison.slot,null);
  assert.equal(comparison.localConfirmations,0);
  const checkpoint={base:prior.get('local-setup').bases[1],picked:prior.get('G2-outcome'),
    host:prior.get('G2-host-input'),...original};
  const saved=new Map(),calls=[];
  const options={directory,save:async(k,v)=>{assert.ok(!saved.has(k));saved.set(k,structuredClone(v));},
    exchange:async(k,c)=>{
      calls.push(k);
      assert.equal(c.choice,'slot');
      if(k==='G5')return response(wrap({line:'下场已登记好了。',sources:['k4']}));
      assert.equal(k,'G6');
      assert.equal(c.frame.openingSpeech.line,'下场已登记好了。');
      return response('你已登记下一场，本场已经截止。');
    }};
  await assert.rejects(resumeEvolutionProbe(options,{...checkpoint,raw:original.raw+' '}),
    /RESUME_BINDING/);
  await assert.rejects(resumeEvolutionProbe(options,{...checkpoint,host:prior.get('G1-host-input')}),
    /RESUME_BINDING/);
  await assert.rejects(resumeEvolutionProbe(options,{...checkpoint,picked:{...checkpoint.picked,
    answer:{choice:'desk',basis:['arrival','window']}}}),/RESUME_ANSWER/);
  assert.equal(saved.size,0);
  assert.equal(calls.length,0);
  const missing=await mkdtemp(join(tmpdir(),'r6-missing-context-'));
  t.after(()=>rm(missing,{force:true,recursive:true}));
  await cp(directory,missing,{recursive:true,filter:path=>!path.endsWith('plugins')});
  await assert.rejects(resumeEvolutionProbe({...options,directory:missing},checkpoint),/RESUME_CONTEXT/);
  assert.equal(saved.size,0);
  assert.equal(calls.length,0);
  const run=await resumeEvolutionProbe(options,checkpoint);
  assert.deepEqual(calls,['G5','G6']);
  assert.equal(run.slot,'G2');
  assert.equal(run.localConfirmations,2);
  assert.equal(saved.get('local-open').event.proposalId,checkpoint.picked.review.proposalId);
  assert.equal(saved.get('local-take').event.end,980);
  assert.equal(saved.get('G6-outcome').fork.revision,3);
  await assert.rejects(resumeEvolutionProbe(options,checkpoint),/RESUME_STATE/);
  assert.equal(calls.length,2);
});
