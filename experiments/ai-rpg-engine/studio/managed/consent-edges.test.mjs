import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {hash} from '../../agent-core/contracts.mjs';
import {recordOperation} from '../../agent-core/managed/ledger.mjs';
import {openScene,kind} from './review/agreement-paths.mjs';
import {misleading} from './review/consent-negative.mjs';

async function open(t,options){
  const directory=await mkdtemp(join(tmpdir(),'agreement-edge-'));
  let v;
  t.after(async()=>{await v?.close();await rm(directory,{recursive:true,force:true});});
  v=await openScene(directory,{preset:'interview-lane',...options});
  return v;
}
test('stale, fabricated or simultaneous decisions cannot grant or duplicate access',async t=>{
  const {s,commands:a,f,calls}=await open(t);
  await assert.rejects(f.propose(s,{...a.perform,targetId:'other'}),/ACTION_UNSUPPORTED/);
  await assert.rejects(f.propose(s,{...a.perform,approved:true}),/ACTION_ARGUMENTS|ACTION_SCHEMA/);
  await assert.rejects(f.act(s,'ask-participant',{choice:'accept'}),/MANAGED_INPUT_INVALID/);
  await assert.rejects(f.act(s,'explore',{goal:'offer'}),/MANAGED_DISABLED/);
  const withNotice=await f.run(await f.run(s,a.start),a.inform);
  const op={operationId:randomUUID()};
  const pair=await Promise.allSettled([f.act(withNotice,'ask-participant',op),f.act(withNotice,'ask-participant',op)]);
  assert.deepEqual(pair.map(x=>x.reason?.code??x.value?.status).sort(),['SESSION_BUSY','decided']);
  assert.equal((await f.act(withNotice,'ask-participant',op)).replayed,true);
  await assert.rejects(f.act(withNotice,'propose',{...op,action:a.perform}),/STATE_OPERATION_COLLISION/);
  assert.equal(calls.filter(c=>kind(c)==='decision').length,0);
  const declined=await f.get(s.id);
  assert.equal(declined.managed.participant.phase,'decline');
  assert.equal(declined.managed.participant.history.length,1);
  assert.ok((await f.api('sessions/'+s.id+'/managed?section=actions')).rows.find(x=>x.actionId===a.perform.actionId).reason);
  const raw=await f.host.store.read(s.id);
  for(const mutate of [m=>m.intents[0].ticket.session='other',m=>m.intents[0].ticket.turn+=2,
    m=>m.binding.sourceHash=hash('elsewhere'),m=>m.preset='interview-bridge',
    m=>m.intents[0].answer.choice='accept',m=>m.events.at(-1).sessionId='other']){
    const changed=structuredClone(raw);mutate(changed.managed);
    changed.managed=recordOperation(changed.managed,'tamper',hash('altered'),{});
    assert.throws(()=>f.host.managed.verify(changed),/PARTICIPANT|MANAGED|DISCLOSURE/);
  }
});

test('untrusted speech, narrative, summary and memory survive for reading but not authorization',async t=>{
  const path=await mkdtemp(join(tmpdir(),'consent-negative-'));
  t.after(()=>rm(path,{recursive:true,force:true}));
  await misleading(path);
});
