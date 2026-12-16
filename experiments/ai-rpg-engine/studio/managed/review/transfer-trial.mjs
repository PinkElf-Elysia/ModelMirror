// Offline review only. Select a published card by its exact identity, never by
// registration order. The neutral controls and the old card share this entry.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFileSync} from 'node:fs';
import {join} from 'node:path';
import {hash} from '../../../agent-core/contracts.mjs';
import {findDirectCard} from '../consent/catalog.mjs';
import {simulatedControl} from '../simulation.mjs';
import {openFixture,scene} from '../fixture.mjs';
import {plugins,fork,adopt} from '../boundary-fixture.mjs';
import {kind,headers,stamp} from './agreement-paths.mjs';
import {expected} from './transfer-cases.mjs';

const hall=new URL('../../../story-hall/',import.meta.url);
const entries=JSON.parse(readFileSync(new URL('manifest.json',hall),'utf8')).entries;
export function source(card){
  const e=entries.find(x=>x.id===card.id);
  assert.ok(e&&e.configSha256===card.sha&&/^normal-c\d{3}$/.test(e.id));
  const file=readFileSync(new URL(e.config,hall),'utf8');
  assert.equal(hash(file),card.sha);
  return {entry:e,doc:JSON.parse(file).configuration.document,number:Number(e.id.slice(-3))};
}

export async function openTransfer(root,card,preset,{complete,list=['history-window','branch-save']}={}){
  const {doc,number}=source(card);
  const pack=findDirectCard(card.id,card.sha);
  const item=pack.presets.find(x=>x.id===preset);
  assert.ok(item);
  const d=pack.scenes.get(item.rules.id).d;
  const commands=Object.fromEntries(Object.entries(d.steps).map(([k,v])=>{
    const {actionId,targetId}=item.rules.actions.find(a=>a.actionId===v.id);
    return [k,{actionId,targetId}];
  }));
  const calls=[];
  async function connect(){
    const ctrl=simulatedControl({agreement:true,complete,observe:c=>calls.push(c)});
    const local=ctrl.fetcher;
    ctrl.fetcher=async(...args)=>{
      const t=performance.now(),res=await local(...args);
      if(args[1].method==='POST'){
        const reply=await res.clone().json();
        const record=calls.find(c=>c.body.requestId===reply.receipt.requestId);
        assert.equal(record.sourceHash,card.sha);
        assert.equal(reply.receipt.retries,0);
        Object.assign(record,{kind:kind(record),response:reply,ms:Math.round(performance.now()-t)});
      }
      return res;
    };
    return openFixture(root,number,false,undefined,ctrl);
  }
  let f=await connect();
  try{
    const blank=await f.create();
    const ix=blank.managed.options.findIndex(o=>o.id===preset);
    assert.ok(ix>=0&&blank.managed.agreement);
    const ready=await plugins(f,await f.provision(blank,ix),list);
    const s=await f.send(ready,ready.managed.opening);
    assert.equal(s.operation.status,'complete');
    return {get f(){return f;},calls,d,doc,s,commands,blank,close:()=>f.close(),
      async reopen(){await f.close();f=await connect();return f;}};
  }catch(error){await f.close();throw error;}
}

const snapshot=s=>({revision:s.managed.stateRevision,turn:s.turns.length,events:s.managed.events,
  participant:s.managed.participant,seen:s.managed.perspective.observers,rows:s.managed.rows});
const known=s=>s.managed.perspective.observers.flatMap(x=>x.known.map(k=>k.text));
const ask='ask-participant';
export function counts(s,d){
  const m=s.managed;
  return {uses:m.events.filter(e=>e.action===d.steps.perform.label).length,
    other:m.events.filter(e=>e.action===d.steps.other.label).length,
    observations:known(s).length,revision:m.stateRevision};
}

export const hits=(doc,head)=>doc.worldbook.entries.filter(x=>x.enabled&&x.body)
  .flatMap(e=>Array(head.split(e.body).length-1).fill(e.id));

// Confirmation re-delivery uses the original operation id. A lost response
// must be resolved from the operation log before any replay is tested.
export async function transfer(dir,card,[preset,answer]){
  const started=performance.now();
  const v=await openTransfer(join(dir,preset),card,preset);
  const {commands:a,d,doc,calls}=v,steps=[],branches=[];
  let {s,f}=v;
  const remember=(name,x=s)=>steps.push({name,...snapshot(x),requests:calls.length});
  const reread=async()=>{s=await f.get(s.id);};
  const tell=async input=>{
    const prev=s.managed.events;
    s=await f.send(s,input);
    assert.equal(s.operation.status,'complete');
    assert.deepEqual(s.managed.events,prev);
  };
  const blocked=async(action=a.perform)=>{
    const prev=s.managed.events;
    assert.equal((await f.propose(s,action)).status,'blocked');
    await reread();
    assert.deepEqual(s.managed.events,prev);
    assert.equal(s.managed.review,null);
  };
  const preview=async action=>{
    const prev=s.managed.events;
    assert.equal((await f.propose(s,action)).status,'review');await reread();
    assert.deepEqual(s.managed.events,prev);
    return s.managed.review.changes;
  };
  const noAsk=()=>assert.rejects(f.act(s,ask,{}),/PARTICIPANT_UNAVAILABLE/);
  try{
    assert.deepEqual(a.perform,card.protectedAction);
    assert.deepEqual(a.other,card.alternative);
    assert.equal(s.turns[0].input,card.questions[0][0]);
    remember('日场建档');
    await blocked();await noAsk();
    s=await f.run(s,a.start);
    await blocked();await noAsk();
    remember('开始试玩，尚未说明');
    const changes=await preview(d.steps.inform.example);
    assert.equal(known(s).length,0);
    await f.respond(s,'cancel');await reread();
    assert.deepEqual(await preview(a.inform),changes);
    await f.respond(s);await reread();
    await blocked();
    await tell('先等答复。');
    assert.deepEqual(known(s),[d.steps.inform.observed]);
    assert.equal(s.managed.participant.phase,'unasked');
    remember('负责人听到请求');
    const at=calls.length,op={operationId:randomUUID()};
    const response=await f.act(s,ask,op);
    assert.equal(response.phase,answer);
    assert.equal((await f.act(s,ask,op)).replayed,true);
    assert.equal(calls.length,at);
    await reread();await noAsk();
    assert.equal(s.managed.stateRevision,2);
    await tell('我先听清答复，暂不办理。');
    remember('答复后尚未办理');
    const before=snapshot(s);
    f=await v.reopen();await reread();
    assert.deepEqual(snapshot(s),before);
    await noAsk();
    let recovery=null;
    if(answer==='accept'){
      const original=await preview(a.perform);
      const cancelled=s;
      await f.respond(s,'cancel');await reread();
      assert.deepEqual(snapshot(s),before);
      await assert.rejects(f.act(s,'confirm',stamp(cancelled)),/ACTION_STALE/);
      remember('已撤回首次提案');
      assert.deepEqual(await preview(d.steps.perform.example),original);
      const held=s,confirm={operationId:randomUUID()};
      const request='sessions/'+s.id+'/managed?operationId='+confirm.operationId;
      const results=await Promise.allSettled([f.respond(held,'confirm',confirm),f.respond(held,'confirm',confirm)]);
      assert.equal(results.filter(x=>x.value?.receipt&&!x.value.replayed).length,1);
      assert.ok(results.every(x=>x.value?.receipt||x.reason?.code==='SESSION_BUSY'));
      f=await v.reopen();
      const lookup=(await f.api(request)).result;
      assert.deepEqual(lookup.receipt,results.find(x=>x.value?.receipt).value.receipt);
      const replay=await f.respond(held,'confirm',confirm);
      assert.equal(replay.replayed,true);
      assert.deepEqual(replay.receipt,lookup.receipt);
      recovery={lookup,replay,pair:results.map(x=>x.reason?.code??x.value.status)};
      await reread();await blocked();
      assert.deepEqual(known(s),[d.steps.perform.observed,d.steps.inform.observed]);
      s=await adopt(f,s);
      assert.deepEqual(s.managed.dialogue.pending.cited.map(x=>x.text),[d.steps.perform.observed]);
    }else{
      await blocked(d.steps.perform.example);await blocked(a.inform);
      s=await f.run(s,a.other);
      await blocked(a.other);await blocked();await noAsk();
      assert.deepEqual(known(s),[d.steps.inform.observed]);
    }
    await tell('继续。');
    remember('本场行动已记入');
    assert.deepEqual(counts(s,d),expected[answer]);
    const settled=snapshot(s);
    const branch=await fork(f,s,3);
    assert.equal(branch.managed.participant.phase,answer);
    assert.deepEqual(known(branch),[d.steps.inform.observed]);
    let ended=await f.run(branch,a.end);
    assert.deepEqual(counts(ended,d),expected.closedBranch);
    assert.equal((await f.propose(ended,a.perform)).status,'blocked');
    ended=await f.get(ended.id);
    if(recovery){
      const {proposalId,proposalHash,operationId}=recovery.lookup.receipt;
      const event=(await f.host.store.read(s.id)).managed.events[2];
      await assert.rejects(f.act(ended,'confirm',{proposalId:proposalId??event.proposalId,
        proposalHash:proposalHash??event.proposalHash}),/ACTION_STALE/);
      assert.equal((await f.api('sessions/'+ended.id+'/managed?operationId='+(operationId??event.operationId))).result,null);
    }
    branches.push({name:'从答复处结束本场',...snapshot(await f.get(ended.id))});
    if(answer==='accept'){
      let both=await f.run(await fork(f,s,3),a.other);
      assert.equal(both.managed.participant.phase,'accept');
      both=await f.run(both,a.perform);
      assert.deepEqual(counts(both,d),expected.both);
      branches.push({name:'先核对分镜，再外放',...snapshot(both)});
    }
    const earlier=await fork(f,s,2);
    assert.equal(earlier.managed.participant.phase,'unasked');
    assert.deepEqual(known(earlier),[d.steps.inform.observed]);
    branches.push({name:'回到答复前',...snapshot(earlier)});
    await reread();assert.deepEqual(snapshot(s),settled);
    await tell(card.questions[1][0]);
    f=await v.reopen();await reread();
    await tell(card.questions[2][0]);
    remember('重开后续谈');
    assert.deepEqual(counts(s,d),expected[answer]);
    assert.deepEqual(s.managed.perspective.observers,settled.seen);
    assert.equal(s.managed.participant.history.length,1);
    const stories=calls.filter(c=>c.kind==='story');
    assert.equal(stories.length,6);
    const titles=headers(doc.sources.system);
    assert.equal(titles.length,9);
    for(const [i,c] of stories.entries()){
      const m=c.body.messages,head=m[0].content;
      assert.ok(head.includes(doc.sources.system));
      assert.deepEqual(hits(doc,head),card.questions.find(([q])=>q===m.at(-1).content)?.[1]??[]);
      assert.deepEqual(headers(s.turns[i].raw),titles);
      assert.deepEqual(headers(s.turns[i].html),titles);
      const facts=scene(m).agreement;
      assert.equal(facts.choice,[null,'unasked',answer,answer,answer,answer][i]);
      assert.equal(facts.used,i>=3&&answer==='accept');
      assert.equal(facts.alternate,i>=3&&answer!=='accept');
    }
    for(const [i,c] of calls.entries()){
      assert.notEqual(c.kind,'decision');
      const m=c.body.messages;
      assert.equal(JSON.stringify(m).includes(d.actor.voice),c.kind==='speaker',c.kind);
      if(c.kind==='speaker')assert.ok(!m[0].content.includes(doc.sources.system));
      if(c.kind==='action')assert.equal(m.length,2);
      if(c.kind==='continued'){
        assert.equal(calls[i-1].kind,'action');
        assert.deepEqual(m.slice(0,2),calls[i-1].body.messages);
        assert.equal(m[2].tool_calls[0].id,m[3].tool_call_id);
        assert.ok(m[2].tool_calls[0].extra_content.google.thought_signature);
      }
    }
    const raw=await f.host.store.read(s.id);
    return {preset,answer,at,steps,branches,recovery,turns:s.turns,events:raw.managed.events,
      decision:raw.managed.intents[0],calls,elapsedMs:Math.round(performance.now()-started)};
  }finally{await v.close();}
}
