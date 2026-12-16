import test from 'node:test';
import assert from 'node:assert/strict';
import {trial,steps,adopt,storeSteps,result} from './boundary-fixture.mjs';
import {purpose,settings} from './boundary-sample.mjs';

for(const history of [false,true])for(const summary of [false,true])for(const memory of [false,true]){
  const list=[history&&'history-window',summary&&'rolling-summary',memory&&'memory-palace'].filter(Boolean);
  test('managed v4 selected turns and speech · '+(list.join(' + ')||'plugins off'),async t=>{
    const {f,start,calls}=await trial(t,56);
    const opening=await start(list);
    const ready=await adopt(f,await steps(f,opening,storeSteps));
    const line=ready.managed.dialogue.pending.line;
    let s=await f.send(ready,'看完包装。');
    for(let n=3;n<=4;n++){
      s=await f.send(s,'过了一会儿。');
      assert.equal(s.operation.status,'complete');
      const m=calls.findLast(c=>purpose(c)==='story').body.messages;
      const size=history?2:summary?1:0;
      assert.equal(m.length,2+2*size);
      assert.equal(m.filter(x=>x.content.includes(line)).length,n<=2+size?1:0);
      assert.ok(!m[0].content.includes(line));
      assert.deepEqual(s.managed.rows,ready.managed.rows);
    }
    const stages=calls.map(purpose);
    assert.equal(stages.filter(p=>p==='story').length,4);
    assert.equal(stages.filter(p=>p==='small').length,summary?4:0);
    assert.equal(stages.filter(p=>p==='memory').length,memory?4:0);
    assert.equal(stages.length,5+4*(Number(summary)+Number(memory)));
  });
}

test('20 contiguous short summaries merge once; large provenance stays on the committed prefix',async t=>{
  const complete=c=>purpose(c)==='story'?result('在柜台等候。'):null;
  const {f,start,calls,reopen}=await trial(t,56,{complete});
  let s=await settings(f,await start(['rolling-summary']),0);
  s=await adopt(f,await steps(f,s,storeSteps));
  const line=s.managed.dialogue.pending.line;
  for(let i=2;i<=21;i++){
    s=await f.send(s,'第'+i+'次谈话。');
    assert.equal(s.operation.status,'complete');
  }
  assert.equal(calls.filter(c=>purpose(c)==='large').length,1);
  const saved=await f.host.store.read(s.id);
  assert.equal(saved.autoSummaryV2.covered,20);
  assert.deepEqual(saved.turns[20].contextPolicy.timeline.smallTurns,[]);
  const m=calls.findLast(c=>purpose(c)==='story').body.messages;
  assert.equal(m.length,2);
  assert.match(m[0].content,/"大总结截至":20/);
  assert.ok(!m[0].content.includes(line));
  const g=await reopen();
  assert.deepEqual((await g.get(s.id)).managed.events,s.managed.events);
});
