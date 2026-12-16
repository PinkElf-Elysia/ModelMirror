import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {managedAdapter} from './adapter.mjs';
import {simulatedControl} from './simulation.mjs';
import {recordOperation} from '../../agent-core/managed/ledger.mjs';
import {speechVersion} from '../../agent-core/managed/speech.mjs';
import {hash} from '../../agent-core/contracts.mjs';
import {trial,steps,adopt,clockSteps,storeSteps,result,fork,plugins} from './boundary-fixture.mjs';
import {command,row,scene,openFixture} from './fixture.mjs';
import {task} from './review/disclosure-paths.mjs';
import {negative,comparison} from './review/disclosure-controls.mjs';

for(const shop of [false,true]){
  const name=shop?'paper':'tower';
  test(name+' · a valid citation with untrue words and corrupt summaries never change the record',t=>negative(t,shop));
  test(name+' · v4 and v5 same inputs and plugins use the same request stages',t=>comparison(t,shop));
}

test('empty narration leaves an adopted line and the disclosure due, only narration is recoverable',async t=>{
  let fail=false;
  const {f,start,calls,reopen}=await trial(t,51,{disclosure:true,complete:c=>{
    if(task(c)==='story'&&fail)return result('');
  }});
  let s=await steps(f,await start([]),clockSteps(true));
  s=await f.send(await adopt(f,s),'听对方说完。');
  s=await f.run(s,command('tell','account'));
  const line=await adopt(f,s),n=calls.length;
  fail=true;
  const next=await f.send(line,'听完追问。');
  assert.equal(next.operation.status,'failed');
  assert.equal(next.managed.unread,1);
  assert.deepEqual(next.managed.events,line.managed.events);
  assert.equal(next.managed.dialogue.pending.key,line.managed.dialogue.pending.key);
  const g=await reopen(),restored=await g.get(next.id);
  fail=false;
  const recovered=await g.send(restored,'继续刚才的话题。');
  assert.equal(recovered.operation.status,'complete');
  assert.equal(recovered.managed.unread,0);
  assert.deepEqual(recovered.managed.events,s.managed.events);
  assert.equal(recovered.managed.dialogue.spoken.at(-1).key,line.managed.dialogue.pending.key);
  assert.deepEqual(calls.slice(n).map(task),['story','story']);
  const context=scene(calls.at(-1).body.messages);
  assert.equal(context.receipts.length,1);
  assert.equal(context.disclosures.length,1);
  assert.equal(context.openingSpeech.line,line.managed.dialogue.pending.line);
  assert.equal(calls.at(-1).body.messages.length,2);
  assert.equal(row(recovered,'clock'),'16:10');
  assert.equal(row(recovered,'resource/wallet'),'30 珂尔');
});

test('unconfirmed proposal continuation never sends a sealed note on recovery',async t=>{
  const {f,start,calls,reopen}=await trial(t,56,{disclosure:true,complete:c=>{
    if(task(c)==='continued')throw Error('simulated incomplete continuation');
  }});
  const prepared=await adopt(f,await steps(f,await start([]),storeSteps));
  const s=await f.send(prepared,'听顾客说。');
  const n=calls.length,op={operationId:randomUUID(),input:'把报价和顾客原话留给画师'};
  await assert.rejects(f.act(s,'propose',op),/MANAGED_CALL_UNCONFIRMED/);
  const g=await reopen();
  assert.equal((await g.api('sessions/'+s.id+'/managed?operationId='+op.operationId)).result.status,'unconfirmed');
  assert.equal((await g.act(s,'propose',op)).status,'unconfirmed');
  assert.deepEqual((await g.get(s.id)).managed,s.managed);
  assert.deepEqual(calls.slice(n).map(task),['action','continued']);
});

test('a pending, discarded or only adopted utterance cannot be sealed without its completed story',async t=>{
  const {f,start}=await trial(t,56,{disclosure:true});
  let s=await steps(f,await start([]),storeSteps);
  const seal=command('seal','note');
  await f.act(s,'speak',{speaker:'customer'});
  s=await f.get(s.id);
  await assert.rejects(f.propose(s,seal),{code:'SPEECH_PENDING'});
  await f.act(s,'discard-speech',{key:s.managed.dialogue.pending.key});
  s=await f.get(s.id);
  assert.equal((await f.propose(s,seal)).status,'blocked');
  s=await adopt(f,await f.get(s.id));
  await assert.rejects(f.propose(s,seal),{code:'SPEECH_PENDING'});
  assert.equal(s.managed.disclosure.history.length,0);
  assert.equal(s.managed.events.length,5);
});

test('forking a completed pickup cannot import a later signature made in the same minute',async t=>{
  const {f,start,reopen}=await trial(t,51,{disclosure:true});
  const pickup=await steps(f,await start(['branch-save']),[['pay','first'],['collect','first']]);
  const atDesk=await f.send(pickup,'拿到甲件，先不签字。');
  assert.equal(row(atDesk,'clock'),'15:50');
  assert.match(row(atDesk,'stage/first'),/待签收/);
  const signed=await f.send(await f.run(atDesk,command('sign','first')),'完成签字。');
  assert.equal(row(signed,'clock'),'15:50');
  assert.equal(row(signed,'stage/first'),'已签收');
  const forked=await fork(f,signed,atDesk.turns.length);
  const visit=await f.run(forked,command('travel','meeting'));
  const child=await f.send(await adopt(f,visit),'到了。');
  assert.equal(row(child,'clock'),'16:00');
  assert.equal((await f.propose(child,command('show','slip'))).status,'blocked');
  const again=await reopen();
  const read=await again.get(child.id);
  assert.match(row(read,'stage/first'),/待签收/);
  assert.equal(row(read,'resource/wallet'),'30 珂尔');
  assert.equal(read.managed.disclosure.history.length,0);
  assert.equal(row(await again.get(signed.id),'stage/first'),'已签收');
});

test('an inherited quotation and a new event use the source session for their own story turn',async t=>{
  const {f,start}=await trial(t,56,{disclosure:true});
  let s=await steps(f,await start(['branch-save']),storeSteps);
  s=await f.send(await adopt(f,s),'听报价。');
  const child=await fork(f,s,2);
  const other=await fork(f,s,2);
  const sealed=await f.send(await f.run(child,command('seal','note')),'封存便笺。');
  const branch=await fork(f,await plugins(f,sealed,['branch-save']),3);
  const local=await f.host.store.read(branch.id);
  assert.equal(local.managed.voices.lines[0].session,s.id);
  assert.equal(local.managed.events.at(-1).sessionId,child.id);
  f.host.managed.verify(local);
  for(const mutate of [
    x=>x.provenance.requestOrigins[1].sessionId=child.id,
    x=>x.provenance.requestOrigins[2].sessionId=other.id,
    x=>x.provenance.requestOrigins[2].requestId=x.turns[1].requestId
  ]){
    const bad=structuredClone(local);
    mutate(bad);
    assert.throws(()=>f.host.managed.verify(bad),{code:'DISCLOSURE_SCOPE'});
  }
  const wrong=structuredClone(local),[line]=wrong.managed.voices.lines;
  line.session=child.id;
  const {key,...base}=line;
  line.key=hash([speechVersion,base]);
  wrong.managed=recordOperation(wrong.managed,'rebind',hash('attempt'),{});
  assert.throws(()=>f.host.managed.verify(wrong),{code:'DISCLOSURE_SCOPE'});
  assert.equal((await f.get(other.id)).managed.disclosure.history.length,0);
});

test('v4 and v5 can reopen their own saves in one parent without sharing a trial or enabling a provider',async t=>{
  assert.throws(()=>managedAdapter({},'dummy','controlled',true,()=>true,true,true),{code:'MANAGED_DISCLOSURE_OFFLINE'});
  assert.throws(()=>managedAdapter({},'dummy','simulation',true,null,false,true),{code:'MANAGED_DISCLOSURE_OFFLINE'});
  const dir=await mkdtemp(join(tmpdir(),'disclosure-modes-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const run=async(disclosure,check)=>{
    const f=await openFixture(dir,56,false,undefined,simulatedControl({dialogue:true,boundary:true,disclosure}));
    try{return await check(f);}finally{await f.close();}
  };
  const create=async f=>{
    const s=await f.provision(await f.create());
    const opened=await f.send(s,s.managed.opening);
    assert.equal(opened.operation.status,'complete');
    return {path:f.host.store.directory,row:await f.host.store.read(s.id)};
  };
  const v4=await run(false,create),v5=await run(true,create);
  assert.equal(v4.row.managed.binding.adapterVersion,'4');
  assert.equal(v5.row.managed.binding.adapterVersion,'5');
  assert.notEqual(v4.path,v5.path);
  for(const [active,own,foreign] of [[true,v5,v4],[false,v4,v5]]){
    await run(active,async f=>{
      const s=await f.get(own.row.id); // The published host is lazily opened by its first read.
      assert.throws(()=>f.host.managed.verify(foreign.row),{code:'MANAGED_BINDING'});
      assert.deepEqual(await f.host.store.read(own.row.id),own.row);
      assert.equal(!!s.managed.disclosure,active);
      assert.ok(s.managed.basis);
      assert.equal((await f.api('status')).providerEnabled,false);
    });
  }
});
