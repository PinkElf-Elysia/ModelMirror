import test from 'node:test';
import assert from 'node:assert/strict';
import {canonical,sha} from '../plugins/catalog.mjs';
import {changeEntries} from '../plugins/memory-palace.mjs';
import {initialMemoryState,sealMemory} from './memory-state.mjs';
import {initialHistoryState} from './history-state.mjs';
import {initialSummaryState} from './summary-state.mjs';
import {initialMemoryTasks,memoryContextPolicy} from './memory-task-state.mjs';
import {summaryV2Policy} from './default-summary-v2.mjs';
import {assembleMemoryRequest} from './memory-assembly.mjs';
import {compositionSettings,compositionPreview,compositionPolicy,eligibleBatch} from './memory-composition.mjs';

const base=(s,input)=>({messages:[{role:'system',content:'neutral'},...s.history,{role:'user',content:input}],current:input});
const grant=enabled=>({enabled,revision:sha(String(enabled))});
function fixture(){
  const turns=Array.from({length:25},(_,i)=>({input:'question-'+(i+1)+'!',raw:'answer-'+(i+1)+'!',rawHash:sha('answer-'+(i+1)+'!'),requestId:sha('request-'+i)}));
  const state={inherited:'',through:0,large:'large-1-20!',covered:20,turns:turns.map((t,i)=>({id:i+1,requestId:t.requestId,small:'small-'+(i+1)+'!'}))};
  const value={name:'钟楼',content:'铜钥匙',enabled:true,roles:['user'],keywords:['钟','钟楼'],match:'any'};
  let entries=changeEntries([],{action:'create',value},'K');
  for(let version=1;version<=2;version++)entries=changeEntries(entries,{action:'update',id:'K',baseVersion:version,value});
  return {id:'neutral',revision:25,characterText:'',turns,history:turns.flatMap(t=>[{role:'user',content:t.input},{role:'assistant',content:t.raw}]),
    runtime:{hash:sha('runtime')},modelState:{revision:0},memoryComposition:compositionSettings(),
    historyWindow:initialHistoryState({turns:2,includeInitialCharacter:false}),rollingSummary:initialSummaryState(),
    autoSummaryV2:{...state,hash:sha(canonical(state))},memoryTasks:initialMemoryTasks(),memoryPalace:sealMemory({...initialMemoryState(),entries})};
}
function request(s,w,v,p,input='钟楼'){
  const a={history:grant(w),summary:grant(v),memory:grant(p)};
  const policy=memoryContextPolicy(s,a);
  return assembleMemoryRequest(s,input,compositionPolicy(s,v?summaryV2Policy(s,policy):policy),base);
}
for(const w of [false,true])for(const v of [false,true])for(const p of [false,true]){
  test('正文装配 窗口='+w+' 总结='+v+' 宫殿='+p,()=>{
    const s=fixture(),story=request(s,w,v,p),n=w?2:v?1:0,end=25-n;
    const expected=s.turns.slice(end).flatMap(t=>[{role:'user',content:t.input},{role:'assistant',content:t.raw}]);
    assert.deepEqual(story.messages.slice(1,-1),expected);
    const system=story.messages[0].content;
    for(let i=1;i<=25;i++){
      assert.equal(system.includes('small-'+i+'!'),v&&i>20&&i<=end);
      assert.ok(!system.includes('answer-'+i+'!'));
    }
    assert.equal(system.includes('large-1-20!'),v);
    assert.equal(system.split('铜钥匙').length-1,p?1:0);
    const preview=compositionPreview(s,story,[]);
    assert.deepEqual(preview.entries,p?[{id:'K',version:3}]:[]);
    assert.equal(preview.requestHash,sha(canonical(story.messages)));
    assert.deepEqual(request(s,w,v,p).messages,story.messages);
  });
}
test('legacy God imports advance one shared raw window without duplicating summaries',()=>{
  for(const localCount of [1,2,3,4]){
    const s=fixture();delete s.memoryComposition;
    s.cardId='god';s.id='import-'+sha('neutral');s.runtime.format=5;
    s.importedTurns=Array.from({length:6},(_,i)=>({input:'old-q'+i,raw:'old-a'+i}));
    s.turns=s.turns.slice(0,localCount);s.history=s.history.slice(0,localCount*2);
    s.historyWindow.config.turns=3;
    const summary={inherited:'',through:0,large:'',covered:0,turns:s.autoSummaryV2.turns.slice(0,localCount)};
    s.autoSummaryV2={...summary,hash:sha(canonical(summary))};
    const story=request(s,true,true,false);
    const history=[...s.importedTurns.flatMap(t=>[{role:'user',content:t.input},{role:'assistant',content:t.raw}]),...s.history];
    assert.deepEqual(story.messages.slice(1,-1),history.slice(-6));
    assert.equal(story.contextPolicy.timeline.importedCount,Math.max(0,3-localCount));
    for(const row of summary.turns)assert.equal(story.messages[0].content.includes(row.small),row.id<=localCount-3);
    assert.equal(story.memoryPolicy.requestHash,sha(canonical(story.messages)));
  }
});
test('retired standalone summary URLs do not open or modify sessions',async()=>{
  const {cultivationHttp}=await import('../cultivation-card/host.mjs');
  for(const card of ['earth','god','cultivation'])for(const method of ['GET','POST']){
    const result=await cultivationHttp({route:'api/summary-v2/'+card+'/sessions/existing',method,
      runtime:new Proxy({},{get:()=>assert.fail('standalone runtime accessed')}),send:(code,body)=>({code,body})});
    assert.deepEqual(result,{code:410,body:{error:'SUMMARY_SESSION_RETIRED',destination:'ordinary-chat'}});
  }
});
test('pure summary, no hit, explicit full history, overlap and gaps',()=>{
  const s=fixture();s.memoryComposition=compositionSettings(0,false);
  let story=request(s,false,true,true,'无命中');assert.deepEqual(story.contextPolicy.selectedTurns,[]);
  assert.equal(story.memoryPolicy.recall.results.length,0);assert.ok(story.messages[0].content.includes('small-25!'));
  s.memoryComposition=compositionSettings(1,true);
  story=request(s,false,true,false);assert.equal(story.messages.length,52);assert.ok(!story.messages[0].content.includes('small-'));
  s.memoryComposition=compositionSettings();s.historyWindow.config.turns=10;
  const policy=compositionPolicy(s,{...summaryV2Policy(s,memoryContextPolicy(fixture(),{memory:grant(false),history:grant(true),summary:grant(true)})),historyPolicy:{enabled:true,config:{turns:10}}});
  const {hash,...state}=s.autoSummaryV2;state.turns=state.turns.filter(t=>t.id!==9);s.autoSummaryV2={...state,hash:sha(canonical(state))};
  story=assembleMemoryRequest(s,'中性输入',policy,base);assert.equal(story.contextPolicy.coveredThrough,0);assert.deepEqual(story.contextPolicy.timeline.gaps,[9]);assert.equal(story.contextPolicy.timeline.smallTurns.length,14);
});
test('an old large summary cannot conceal holes in its source rows',()=>{
  const s=fixture();
  const {hash,...state}=s.autoSummaryV2;
  state.turns=state.turns.filter(row=>row.id!==4);
  s.autoSummaryV2={...state,hash:sha(canonical(state))};
  const story=request(s,true,true,false);
  assert.equal(story.contextPolicy.coveredThrough,0);
  assert.deepEqual(story.contextPolicy.timeline.gaps,[4]);
  assert.ok(!story.messages[0].content.includes('large-1-20!'));
});
test('full history on a real route requires known capacity; output reservation counts',()=>{
  const s=fixture();s.mode='real';s.memoryComposition=compositionSettings(1,true);
  const story=request(s,true,false,false);
  assert.equal(compositionPreview(s,story,[]).capacityError,'MODEL_CAPABILITY_UNKNOWN');
  const choice={parameterChoice:{entry:{contextLength:16384},parameters:{maxOutputTokens:16380}}};
  assert.equal(compositionPreview(s,story,[],choice).capacityError,'MODEL_CONTEXT_CAPACITY');
  choice.parameterChoice.parameters.maxOutputTokens=256;
  assert.equal(compositionPreview(s,story,[],choice).capacityError,null);
});
test('20 eligible adjacent rows and no jump across a missing summary',()=>{
  const s=fixture(),state={...s.autoSummaryV2,covered:0};
  assert.equal(eligibleBatch(s,state,19).length,19);assert.equal(eligibleBatch(s,state,20).length,20);
  state.turns=state.turns.filter(t=>t.id!==12);assert.equal(eligibleBatch(s,state,25).length,11);
});
