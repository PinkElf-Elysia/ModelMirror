import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {openFixture,scene} from './fixture.mjs';
import {managedAdapter} from './adapter.mjs';
import {simulatedControl} from './simulation.mjs';
import {directCards} from './consent/catalog.mjs';
import {walk} from './review/agreement-paths.mjs';
const card=JSON.parse(await readFile(new URL('../../story-hall/normal/normal-c145.json',import.meta.url))).configuration.document;
async function directory(t){
  const path=await mkdtemp(join(tmpdir(),'consent-'));
  t.after(()=>rm(path,{recursive:true,force:true}));
  return path;
}
test('unmanaged original stays available and no consent mode will run against a real dispatcher',async t=>{
  const f=await openFixture(await directory(t),145,false);
  try{
    const s=await f.create();
    assert.equal(s.managed,undefined);
    assert.equal((await f.send(s,'户外街访，先确认拍摄许可。')).operation.status,'complete');
    await assert.rejects(f.act(s,'enable',{}),/MANAGED_DISABLED/);
  }finally{await f.close();}
  const {sha,id}=directCards()[0];
  assert.equal(managedAdapter({system:card.sources.system},sha,'simulation',true,null,true,true,true,true),null);
  assert.throws(()=>managedAdapter({},sha,'controlled',true,null,true,false,false,false,false,id),/CONSENT_OFFLINE_ONLY/);
  assert.throws(()=>simulatedControl({agreement:true,participant:true}),/CONSENT_OFFLINE_ONLY/);
});
for(const p of directCards()[0].presets)test('ordinary scene with one decision · '+p.id,async t=>{
  const root=await directory(t);
  const r=await walk(root,p.id,p.rules.participant.answer);
  const stories=r.calls.filter(c=>c.kind==='story');
  assert.equal(stories.length,4);
  const first=stories[0].body.messages[0].content;
  assert.ok(first.includes(card.sources.system));
  if(p.rules.id==='interview'){
    const counts=s=>card.worldbook.entries.flatMap(e=>Array(s.split(e.body).length-1).fill(e.id));
    assert.deepEqual(counts(first),['entry-1-1','entry-10-1']);
    assert.deepEqual(counts(stories[1].body.messages[0].content),[]);
  }
  assert.equal(scene(stories[0].body.messages).agreement.choice,null);
  assert.equal(scene(stories[1].body.messages).agreement.choice,'unasked');
  assert.equal(scene(stories[2].body.messages).agreement.choice,r.answer);
  assert.equal(scene(stories[3].body.messages).agreement.used,r.answer==='accept');
  const pack=directCards()[0];
  const f=await openFixture(join(root,p.id),Number(pack.id.split('-c')[1]),false,undefined,simulatedControl({agreement:true}));
  try{
    const s=await f.get(r.decision.ticket.session);
    const next=await f.send(s,'继续谈一会儿。');
    assert.equal(next.operation.status,'complete');
    assert.deepEqual(next.managed.events,s.managed.events);
    assert.deepEqual(next.managed.participant.history,s.managed.participant.history);
    assert.equal(next.managed.participant.canAsk,false);
    assert.equal(next.turns.at(-1).raw.split('\n')[0],pack.scenes.get(p.rules.id).story.quiet);
    assert.ok(!next.managed.participant.alternative);
  }finally{await f.close();}
  for(const c of r.calls.filter(x=>x.kind==='speaker')){
    assert.equal(c.body.messages.length,2);
    assert.doesNotMatch(JSON.stringify(c.body.messages),/本场进度|实验起点|后台待结|财务与结算台账|私账|scheduledFor|decision|decline|accept/);
  }
});
