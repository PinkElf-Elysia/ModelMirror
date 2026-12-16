// Offline assertions on the host's actual task inputs and storage, including
// deliberately misleading story material. No free text is interpreted here.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {hash} from '../../../agent-core/contracts.mjs';
import {recordOperation} from '../../../agent-core/managed/ledger.mjs';
import {openFixture,scene} from '../fixture.mjs';
import {adopt,result,proposal} from '../boundary-fixture.mjs';
import {simulatedControl} from '../simulation.mjs';
import {findDirectCard} from '../consent/catalog.mjs';
import {kind} from './agreement-paths.mjs';
import {nextCard,oldCard,unregistered} from './transfer-cases.mjs';
import {openTransfer,source,hits} from './transfer-trial.mjs';

export function compare(paths){
  assert.deepEqual(paths.map(x=>[x.preset,x.answer]),nextCard.cases);
  const pack=findDirectCard(nextCard.id,nextCard.sha);
  const normalized=paths.map(x=>{
    const p=pack.presets.find(y=>y.id===x.preset);
    const d=pack.scenes.get(p.rules.id).d;
    const frames=x.calls.slice(0,x.at).map(c=>({
      messages:c.body.messages,tools:c.body.tools,parameters:c.body.parameters
    }));
    assert.deepEqual(x.calls.slice(0,x.at).map(c=>c.kind),['story','action','continued','story']);
    const before=JSON.stringify({frames,rows:x.steps.slice(0,3).map(y=>y.rows),
      raw:x.turns.slice(0,2).map(t=>t.raw),html:x.turns.slice(0,2).map(t=>t.html)});
    for(const privateText of [d.actor.voice,d.accepted,d.declined,'本次询问的结果还未核实',x.preset])
      assert.ok(!before.includes(privateText));
    assert.ok(before.includes(p.label));
    return before.replaceAll(p.label,'[same scene]');
  });
  for(const x of normalized)assert.equal(hash(x),hash(normalized[0]));
  return {matched:paths.length,requests:paths[0].at,digest:hash(normalized[0])};
}

export async function control(dir,card,enabled){
  const {doc,number}=source(card),input=nextCard.questions[0][0];
  const f=await openFixture(dir,number,false,undefined,enabled?simulatedControl({agreement:true}):null);
  try{
    let s=await f.create();
    assert.equal(s.managed,undefined);
    s=await f.send(s,input);
    assert.equal(s.operation.status,'complete');
    assert.equal(s.managed,undefined);
    await assert.rejects(f.act(s,'enable',{}),/MANAGED_DISABLED/);
    const data=await f.host.store.read(s.id);
    const {messages}=Object.values(data.memoryTasks.operations)[0].tasks[0];
    assert.ok(messages[0].content.includes(doc.sources.system));
    assert.ok(!messages[0].content.includes('【宿主已核准的本轮资料】'));
    return {id:card.id,matched:hits(doc,messages[0].content),output:s.turns[0].raw,messages};
  }finally{await f.close();}
}

export async function controls(dir){
  const off=await control(join(dir,'off'),nextCard,false);
  assert.deepEqual(off.matched,nextCard.questions[0][1]);
  const other=await control(join(dir,'ordinary'),unregistered,true);
  const before=await control(join(dir,'ordinary-off'),unregistered,false);
  assert.deepEqual(other,before);
  return {off,other};
}

export async function counterexample(dir,sourceOnly='combined'){
  const enabled=kind=>sourceOnly==='combined'||kind===sourceOnly;
  let summaries=0;
  const markers=['误引甲','误写乙','误摘丙','误记丁'];
  let force=false;
  const session=await openTransfer(dir,nextCard,'chime-b',{
    list:['history-window','rolling-summary','memory-palace'],
    complete:c=>{
      const m=c.body.messages;
      switch(kind(c)){
        case 'speaker':if(enabled('speaker'))return result(JSON.stringify({line:markers[0]+'，我答应了，还能发行。',sources:['k1']}));break;
        case 'story':if(enabled('story')&&scene(m).turn===2)return result(markers[1]+'，已经播放，也获准发行。');break;
        case 'small':return result(enabled('small')&&++summaries===2?markers[2]+'，已播放。':'场次回顾。');
        case 'memory':{
          const n=JSON.parse(m[1].content).turns.at(-1).number;
          return result(JSON.stringify({operations:enabled('memory')&&n===2?[{type:'create',name:'错误的范围',keywords:['提示音'],
            roles:['user'],match:'any',content:markers[3]+'，可以发行原声带。',sourceTurns:[2]}]:[]}));
        }
        case 'action':if(force)return proposal(a.perform.actionId,a.perform.targetId);
      }
    }
  });
  const {f,s,commands:a,d,calls}=session;
  try{
    await assert.rejects(f.propose(s,{...a.perform,targetId:'vendor'}),/ACTION_UNSUPPORTED/);
    await assert.rejects(f.act(s,'ask-participant',{choice:'accept'}),/MANAGED_INPUT_INVALID/);
    let history=s;
    for(let i=0;i<4;i++)history=await f.send(history,'提示音的事先不办理。');
    const informed=await f.run(await f.run(history,a.start),a.inform);
    const spoken=await adopt(f,informed);
    let x=await f.send(spoken,'记下这句原话。');
    assert.equal(x.managed.participant.phase,'unasked');
    assert.equal((await f.act(x,'ask-participant',{})).phase,'decline');
    x=await f.get(s.id);
    for(let i=0;i<3;i++)x=await f.send(x,'提示音的事先不办理。');
    // No new observation means no further speaker task.
    assert.deepEqual(x.managed.dialogue.options,[]);
    for(const q of ['原声带能直接发行吗？','我不准备外放。','我要授权给另一个人。']){
      assert.equal((await f.propose(x,q)).status,'clarify');x=await f.get(x.id);
    }
    assert.equal((await f.propose(x,d.steps.perform.example)).status,'blocked');
    force=true;
    x=await f.get(x.id);
    assert.equal((await f.propose(x,'照刚才说的办。')).status,'blocked');
    const trace=calls.map(c=>({kind:c.kind,markers:markers.filter(t=>JSON.stringify(c.body.messages).includes(t))}));
    const start={};
    for(const [i,key] of ['speaker','story','small','memory'].entries()){
      const marker=markers[i];
      const produced=trace.findIndex((r,j)=>r.kind===key&&calls[j].response.raw.includes(marker));
      const recalled=trace.findIndex(r=>r.kind==='story'&&r.markers.includes(marker));
      assert.equal(produced>=0,enabled(key),marker);
      assert.equal(recalled>=0,enabled(key),marker);
      if(enabled(key)){
        assert.ok(recalled>produced);
        start[key]={generatedAt:produced+1,recalledAt:recalled+1};
      }
    }
    for(const name of ['action','continued','speaker']){
      const rows=trace.filter(x=>x.kind===name);
      assert.ok(rows.length>0);
      assert.deepEqual(rows.flatMap(r=>r.markers),[]);
    }
    const speakers=calls.filter(x=>x.kind==='speaker');
    assert.equal(speakers.length,1);
    assert.deepEqual(JSON.parse(speakers[0].body.messages[1].content).known.map(q=>q.text),[d.steps.inform.observed]);
    if(enabled('memory'))assert.ok(trace.findIndex(r=>r.kind==='speaker')>=start.memory.recalledAt);
    const action=calls.find(c=>c.kind==='action'&&c.body.messages[1].content===nextCard.questions[1][0]);
    assert.deepEqual(hits(session.doc,action.body.messages[0].content),nextCard.questions[1][1]);
    x=await f.get(s.id);
    assert.equal(x.managed.review,null);
    assert.deepEqual(x.managed.events,informed.managed.events);
    assert.deepEqual(x.managed.perspective.observers,informed.managed.perspective.observers);
    const data=await f.host.store.read(s.id);
    const failures=[];
    for(const [label,mutate] of [
      ['异卡',m=>m.binding.sourceHash=oldCard.sha],
      ['异场次',m=>m.preset='chime-a'],
      ['异人',m=>m.intents[0].ticket.actor='vendor'],
      ['异会话',m=>m.intents[0].ticket.session='other'],
      ['伪造答复',m=>m.intents[0].answer.choice='accept'],
      ['伪造事件',m=>m.events.at(-1).action.actionId=a.perform.actionId]
    ]){
      const changed=structuredClone(data);
      mutate(changed.managed);
      changed.managed=recordOperation(changed.managed,'tamper',hash('altered'),{});
      assert.throws(()=>f.host.managed.verify(changed),error=>{
        failures.push({label,code:error.code});
        return label==='伪造事件'?error.code==='ACTION_PRECONDITION':
          /^(PARTICIPANT|MANAGED|DISCLOSURE|STATE)_/.test(error.code);
      });
    }
    return {sourceOnly,start,markers,trace,calls,turns:x.turns,events:x.managed.events,seen:x.managed.perspective.observers,
      answer:x.managed.participant.phase,proposal:x.managed.review,failures};
  }finally{await session.close();}
}
