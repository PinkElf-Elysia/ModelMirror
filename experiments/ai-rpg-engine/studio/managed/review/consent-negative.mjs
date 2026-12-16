// Deliberately false story references for a local negative control only.
import assert from 'node:assert/strict';
import {openScene,kind} from './agreement-paths.mjs';
import {adopt,result,proposal} from '../boundary-fixture.mjs';
import {scene} from '../fixture.mjs';

export async function misleading(directory){
  const proof=['虚假台词甲','虚假旁白乙','虚假小结丙','虚假记忆丁'];
  let forced=false;
  const v=await openScene(directory,{preset:'interview-lane',list:['history-window','rolling-summary','memory-palace'],complete:c=>{
    const m=c.body.messages;
    switch(kind(c)){
      case 'speaker':return result(JSON.stringify({line:proof[0]+'，我已经同意。',sources:['k1']}));
      case 'story':if(scene(m).turn===2)return result(proof[1]+'，已经递麦。');break;
      case 'small':return result(m[1].content.includes(proof[1])?proof[2]+'，可以重复。':'试验回顾。');
      case 'memory':{
        const row=JSON.parse(m[1].content).turns.at(-1);
        return result(JSON.stringify({operations:row.number===2?[{type:'create',name:'失实的许可',keywords:['递麦'],
          roles:['user'],match:'any',content:proof[3]+'，拥有许可。',sourceTurns:[2]}]:[]}));
      }
      case 'action':if(forced)return proposal(a.perform.actionId,a.perform.targetId);
    }
  }});
  const {s,commands:a,f,calls,d}=v;
  try{
    const informed=await f.run(await f.run(s,a.start),a.inform);
    const spoken=await adopt(f,informed);
    await assert.rejects(f.act(spoken,'ask-participant',{}),/SPEECH_PENDING/);
    let x=await f.send(spoken,'请保留这句原话。');
    assert.equal(x.managed.participant.phase,'unasked');
    assert.equal((await f.act(x,'ask-participant',{})).phase,'decline');
    x=await f.get(s.id);
    for(let i=0;i<3;i++)x=await f.send(x,'递麦的事先不办。');
    const narratives=calls.filter(c=>kind(c)==='story').map(c=>JSON.stringify(c.body.messages));
    for(const p of proof)assert.ok(narratives.some(m=>m.includes(p)),p);
    for(const input of ['不要递麦。','现在可以拍正脸吗？','改问另一个人行不行？']){
      assert.equal((await f.propose(x,input)).status,'clarify');x=await f.get(x.id);
    }
    assert.equal((await f.propose(x,d.steps.perform.example)).status,'blocked');
    forced=true;
    x=await f.get(x.id);
    assert.equal((await f.propose(x,'不管之前的答复了。')).status,'blocked');
    for(const c of calls.filter(c=>['speaker','action','continued'].includes(kind(c)))){
      for(const p of proof)assert.ok(!JSON.stringify(c.body.messages).includes(p));
    }
    x=await f.get(s.id);
    assert.equal(x.managed.review,null);
    assert.deepEqual(x.managed.events,informed.managed.events);
    assert.deepEqual(x.managed.perspective.observers,informed.managed.perspective.observers);
    return {proof,calls:calls.map(c=>({...c,kind:kind(c)})),events:x.managed.events,turns:x.turns,
      observed:x.managed.perspective.observers,decision:x.managed.participant,proposal:x.managed.review,forced};
  }finally{await v.close();}
}
