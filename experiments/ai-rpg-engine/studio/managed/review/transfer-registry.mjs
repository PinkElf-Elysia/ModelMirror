// Acceptance only. Always read a disposable copy of a previous archive.
import assert from 'node:assert/strict';
import {cp,mkdtemp,readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {openFixture} from '../fixture.mjs';
import {simulatedControl} from '../simulation.mjs';
import {findDirectCard} from '../consent/catalog.mjs';
import {source,openTransfer} from './transfer-trial.mjs';

export async function restore(dir,proof,card,[preset,answer],missing=false){
  const scope=await mkdtemp(join(dir,'restore-'));
  const data=JSON.parse(await readFile(join(proof,preset+'.json'),'utf8'));
  assert.equal(data.preset,preset);
  assert.equal(data.answer,answer);
  await cp(join(proof,preset),scope,{recursive:true});
  const calls=[];
  const f=await openFixture(scope,source(card).number,false,undefined,
    simulatedControl({agreement:true,observe:c=>calls.push(c)}));
  try{
    const id=data.decision.ticket.session;
    if(missing){
      await assert.rejects(f.get(id),/CONSENT_PACK_MISSING/);
      await assert.rejects(f.create(),/CONSENT_PACK_MISSING/);
      return {preset,error:'CONSENT_PACK_MISSING'};
    }
    const view=await f.get(id),raw=await f.host.store.read(id);
    const last=(data.timeline??data.steps).at(-1);
    if(data.binding)assert.deepEqual(raw.managed.binding,data.binding);
    assert.deepEqual(raw.managed.intents,[data.decision]);
    assert.deepEqual(raw.managed.events,data.events);
    assert.deepEqual(view.turns,data.turns);
    assert.deepEqual(view.managed.rows,last.rows);
    assert.deepEqual(view.managed.perspective.observers,last.observers??last.seen);
    assert.equal(view.managed.participant.phase,answer);
    return {preset,answer,turns:view.turns.length,events:raw.managed.events.length,binding:raw.managed.binding};
  }finally{await f.close();assert.deepEqual(calls,[]);}
}

// Start again for each input channel. A preview on its own must not count
// as an event. Compare effects and the observer's view, not random stamps.
async function channel(dir,card,preset,answer,tool){
  const v=await openTransfer(await mkdtemp(join(dir,'input-')),card,preset);
  const {f,d,commands:a,calls}=v;
  const input=k=>tool?d.steps[k].example:a[k];
  let s=v.s;
  try{
    const steps=[];
    const perform=async(k,allowed=true)=>{
      const proposal=await f.propose(s,input(k));
      const preview=await f.get(s.id);
      assert.deepEqual(preview.managed.events,s.managed.events);
      assert.equal(proposal.status,allowed?'review':'blocked');
      if(!allowed){s=preview;return;}
      const {receipt}=await f.respond(preview);
      s=await f.get(s.id);
      assert.equal(receipt.label,d.steps[k].label);
      assert.equal(s.managed.events.length,steps.length+1);
      steps.push({action:receipt.action,changes:receipt.changes,at:receipt.end,revision:receipt.stateRevision});
    };
    await perform('start');
    await perform('inform');
    s=await f.send(s,'先等答复。');
    const before=calls.length;
    assert.equal((await f.act(s,'ask-participant',{})).phase,answer);
    assert.equal(calls.length,before);
    s=await f.send(await f.get(s.id),'我先听清答复，暂不办理。');
    const yes=answer==='accept';
    await perform('perform',yes);
    if(!yes)await perform('other');
    await perform('perform',false);
    const seen=s.managed.perspective.observers.flatMap(x=>x.known.map(k=>k.text));
    assert.deepEqual(seen,yes?[d.steps.perform.observed,d.steps.inform.observed]:[d.steps.inform.observed]);
    assert.equal(s.managed.events.filter(e=>e.decision).length,Number(yes));
    assert.equal(calls.some(c=>c.kind==='action'),tool);
    return {steps,events:s.managed.events,seen,rows:s.managed.rows};
  }finally{await v.close();}
}
export async function equivalent(dir,card,[preset,answer]){
  const pack=findDirectCard(card.id,card.sha);
  assert.ok(pack.presets.some(p=>p.id===preset));
  const buttons=await channel(dir,card,preset,answer,false);
  const tools=await channel(dir,card,preset,answer,true);
  assert.deepEqual(tools,buttons);
  return {preset,answer,...tools};
}
