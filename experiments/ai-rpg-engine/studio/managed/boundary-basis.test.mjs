import test from 'node:test';
import assert from 'node:assert/strict';
import {hash} from '../../agent-core/contracts.mjs';
import {trial,adopt,steps,storeSteps,plugins,fork} from './boundary-fixture.mjs';
import {purpose,counterexample} from './boundary-sample.mjs';
import {scene} from './fixture.mjs';

test('the basis uses the story snapshot, not the mutable desk or unspoken drafts',async t=>{
  const {complete,memory,summary}=counterexample(true);
  const {f,calls,start,reopen}=await trial(t,56,{complete});
  const packet=k=>calls.findLast(c=>purpose(c)===k).body.messages;
  const s=await start(['history-window','rolling-summary','memory-palace']);
  const ready=await adopt(f,await steps(f,s,storeSteps));
  assert.equal(ready.managed.basis.used.opening,null);
  assert.equal(ready.managed.basis.used.revision,0);
  assert.deepEqual(ready.managed.basis.next.unread,[1,2,3,4,5]);
  const quoted=await f.send(ready,'听完这句话。');
  const b=quoted.managed.basis;
  assert.equal(b.version,'managed-context/1');
  assert.equal(b.used.opening.line,ready.managed.dialogue.pending.line);
  assert.deepEqual(b.used.known,JSON.parse(packet('speaker')[1].content).known);
  assert.deepEqual(b.used.events,scene(packet('story')).receipts);
  assert.equal(b.used.requestHash,hash(packet('story')));
  assert.deepEqual(b.used.memory,[]);
  const continued=await f.send(quoted,'这一包是25元？');
  assert.deepEqual(continued.managed.basis.used.history[1].speech,b.used.opening);
  assert.equal(continued.managed.basis.used.memory[0].text,memory);
  const sale=await steps(f,continued,[['exchange','packs']]);
  assert.deepEqual(sale.managed.basis.used,continued.managed.basis.used);
  assert.deepEqual(sale.managed.basis.next.unread,[6]);
  const paid=await f.send(await adopt(f,sale),'请继续。');
  const again=await f.send(paid,'接下来呢？');
  assert.equal(again.managed.basis.used.summary.at(-1).text,summary);
  assert.deepEqual(again.managed.basis.used.history.map(x=>x.turn),[3,4]);
  const count=calls.length,g=await reopen();
  assert.deepEqual((await g.get(s.id)).managed.basis,again.managed.basis);
  const child=await fork(g,await plugins(g,again,['branch-save']),2);
  assert.deepEqual(child.managed.basis,b);
  assert.equal(calls.length,count);
});

test('the previous adapter has no new reader view',async t=>{
  const {start}=await trial(t,51,{boundary:false});
  assert.ok(!Object.hasOwn((await start()).managed,'basis'));
});
