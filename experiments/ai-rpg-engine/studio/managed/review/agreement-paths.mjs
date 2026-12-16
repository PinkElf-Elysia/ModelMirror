// Test and review only. Use a private published archive per case. All
// requests finish in simulatedControl. Preserve both player and wire views.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {join} from 'node:path';
import {openFixture,command} from '../fixture.mjs';
import {plugins,fork,adopt} from '../boundary-fixture.mjs';
import {purpose} from '../boundary-sample.mjs';
import {simulatedControl} from '../simulation.mjs';
import {participantInstruction} from '../../../agent-core/managed/participant.mjs';
import {witnessInstruction} from '../../../agent-core/managed/speech.mjs';
import {directCards} from '../consent/catalog.mjs';

export const kind=c=>c.body.messages[0].content===witnessInstruction?'speaker':
  c.body.messages[0].content===participantInstruction?'decision':purpose(c);
export const headers=text=>Array.from(text.matchAll(/<summary>([^<]+)<\/summary>/g),m=>m[1]);
const phase=s=>s.managed.participant?.phase;
const ask='ask-participant';
export const stamp=s=>({proposalId:s.managed.review.proposalId,proposalHash:s.managed.review.proposalHash});
export async function openScene(directory,{preset,complete,list=['history-window','branch-save']}={}){
  const calls=[],pack=directCards()[0],headings=pack.panels.map(p=>p[0]);
  const idx=pack.presets.findIndex(p=>p.id===preset);
  assert.ok(idx>=0);
  const item=pack.presets[idx],d=pack.scenes.get(item.rules.id).d;
  const commands=Object.fromEntries(Object.entries(d.steps).map(([k,v])=>{
    const a=item.rules.actions.find(a=>a.actionId===v.id);
    return [k,command(a.actionId,a.targetId)];
  }));
  const connect=()=>{
    const control=simulatedControl({agreement:true,complete,observe:c=>calls.push(c)});
    const fetcher=control.fetcher;
    control.fetcher=async(...args)=>{
      const start=performance.now();
      const response=await fetcher(...args);
      if(args[1].method==='POST'){
        const body=await response.clone().json(),c=calls.find(x=>x.body.requestId===body.receipt.requestId);
        c.response=body;
        c.elapsedMs=Number((performance.now()-start).toFixed(2));
      }
      return response;
    };
    return openFixture(directory,Number(pack.id.split('-c')[1]),false,undefined,control);
  };
  let f=await connect();
  try{
    const blank=await f.create();
    assert.ok(blank.managed.agreement);
    assert.equal(blank.managed.options[idx].id,preset);
    const ready=await plugins(f,await f.provision(blank,idx),list);
    const s=await f.send(ready,ready.managed.opening);
    assert.equal(s.operation.status,'complete');
    assert.equal(s.managed.opening,d.opening);
    return {get f(){return f;},blank,s,commands,d,calls,headings,close:()=>f.close(),
      async reopen(){await f.close();f=await connect();return f;}};
  }catch(e){await f.close();throw e;}
}

export async function walk(directory,preset,answer){
  const start=performance.now();
  const v=await openScene(join(directory,preset),{preset});
  let {f,s}=v;
  const {commands:a,d,calls,headings}=v;
  const timeline=[];
  const remember=(label,x)=>{
    timeline.push({label,localMs:Math.round(performance.now()-start),requests:calls.length,rows:x.managed.rows,events:x.managed.events,person:x.managed.participant,
      observers:x.managed.perspective.observers,turn:x.turns.length,review:x.managed.review});
  };
  const noAsk=x=>assert.rejects(f.act(x,ask,{}),/PARTICIPANT_UNAVAILABLE/);
  try{
    remember('建档',s);
    await noAsk(s);
    assert.equal((await f.propose(s,a.perform)).status,'blocked');
    s=await f.run(await f.get(s.id),a.start);
    await noAsk(s);
    remember('开始',s);
    const proposal=await f.propose(s,d.steps.inform.example);
    assert.equal(proposal.status,'review');
    const [q,cont]=calls.slice(-2).map(c=>c.body.messages);
    assert.equal(q.length,2);
    assert.deepEqual(cont.slice(0,2),q);
    assert.equal(cont[2].tool_calls[0].id,cont[3].tool_call_id);
    assert.ok(cont[2].tool_calls[0].extra_content.google.thought_signature);
    const preview=await f.get(s.id);
    const changes=preview.managed.review.changes;
    remember('提议说明，尚未送达',preview);
    assert.deepEqual(preview.managed.events,s.managed.events);
    await f.respond(preview,'cancel');
    assert.equal((await f.propose(await f.get(s.id),a.inform)).status,'review');
    s=await f.get(s.id);
    assert.deepEqual(s.managed.review.changes,changes);
    await f.respond(s);
    s=await f.get(s.id);
    assert.equal(phase(s),'unasked');
    assert.equal((await f.propose(s,a.perform)).status,'blocked');
    s=await f.send(await f.get(s.id),'继续。');
    assert.equal(s.operation.status,'complete');
    remember('本人已见，尚未答复',s);
    assert.deepEqual(s.managed.perspective.observers[0].known.map(k=>k.text),[d.steps.inform.observed]);
    const op={operationId:randomUUID()},count=calls.length;
    const result=await f.act(s,ask,op);
    assert.equal(result.phase,answer);
    assert.equal((await f.act(s,ask,op)).replayed,true);
    assert.equal(count,calls.length);
    const decided=await f.get(s.id);
    assert.deepEqual(decided.managed.events,s.managed.events);
    assert.deepEqual(decided.managed.participant.history[0].source,[2]);
    await noAsk(decided);
    s=await f.send(decided,'先不执行，我听清了。');
    assert.equal(s.operation.status,'complete');
    remember('取得答复，行动未执行',s);
    f=await v.reopen();
    s=await f.get(s.id);
    assert.equal(phase(s),answer);
    await noAsk(s);
    if(answer==='accept'){
      assert.equal((await f.propose(s,a.perform)).status,'review');
      const preview=await f.get(s.id);
      await f.respond(preview,'cancel');
      s=await f.get(s.id);
      assert.equal(s.managed.events.length,2);
      remember('放弃一次预览',s);
      await noAsk(s);
      assert.equal((await f.propose(s,d.steps.perform.example)).status,'review');
      const held=await f.get(s.id),op={operationId:randomUUID()};
      assert.deepEqual(held.managed.review.changes,preview.managed.review.changes);
      const first=await f.respond(held,'confirm',op);
      f=await v.reopen();
      assert.equal((await f.respond(held,'confirm',op)).replayed,true);
      const check=await f.api('sessions/'+s.id+'/managed?operationId='+op.operationId);
      assert.deepEqual(check.result.receipt,first.receipt);
      s=await f.get(s.id);
      assert.equal(s.managed.events.filter(e=>e.decision===1).length,1);
      assert.equal((await f.propose(s,a.perform)).status,'blocked');
      s=await adopt(f,await f.get(s.id));
      assert.deepEqual(s.managed.dialogue.pending.cited.map(t=>t.text),[d.steps.perform.observed]);
      s=await f.send(s,'继续。');
      const mid=await fork(f,s,3);
      assert.equal(phase(mid),answer);
      assert.equal(mid.managed.events.length,2);
      assert.equal((await f.api('sessions/'+mid.id+'/managed?operationId='+op.operationId)).result,null);
      await assert.rejects(f.act(mid,'confirm',stamp(held)),/ACTION_STALE/);
      const ended=await f.run(mid,a.end);
      assert.equal((await f.propose(ended,a.perform)).status,'blocked');
      remember('从答复处分支，结束本场',ended);
    }else{
      assert.equal((await f.propose(s,d.steps.perform.example)).status,'blocked');
      const reworded=await f.propose(await f.get(s.id),'换一种说法，再去问一次。');
      assert.equal(reworded.status,'clarify');
      s=await f.get(s.id);await noAsk(s);
      assert.equal((await f.propose(s,a.inform)).status,'blocked');
      s=await f.run(await f.get(s.id),a.other);
      s=await f.send(s,'继续。');
      assert.equal(s.managed.events.filter(e=>e.decision).length,0);
      assert.equal(s.managed.perspective.observers[0].known.length,1);
      await noAsk(await fork(f,s,3));
    }
    assert.equal(s.operation.status,'complete');
    remember('读档后续写',s);
    const before=await fork(f,s,1);
    assert.equal(before.managed.events.length,0);
    assert.equal(before.managed.participant,null);
    assert.deepEqual(before.managed.perspective.observers,[]);
    const informed=await fork(f,s,2);
    assert.equal(phase(informed),'unasked');
    const after=await fork(f,s,4);
    assert.equal(phase(after),answer);
    assert.deepEqual(after.managed.events,s.managed.events);
    assert.deepEqual(after.managed.perspective,s.managed.perspective);
    await noAsk(after);
    for(const t of s.turns){
      assert.deepEqual(headers(t.raw),headings);
      assert.deepEqual(headers(t.html),headings);
    }
    assert.equal(calls.filter(c=>kind(c)==='decision').length,0);
    for(const c of calls)assert.equal(c.response.receipt.retries,0);
    const inspected=await f.host.store.read(s.id);
    const decision=inspected.managed.intents[0];
    return {preset,label:s.managed.rows[0].value,answer,timeline,turns:s.turns,spoken:s.managed.dialogue.spoken,
      binding:inspected.managed.binding,events:inspected.managed.events,decision,
      forks:[before,informed,after].map(x=>({turn:x.turns.length,phase:phase(x)??null,events:x.managed.events.length})),
      calls:calls.map(c=>({...c,kind:kind(c)}))};
  }finally{await v.close();}
}
