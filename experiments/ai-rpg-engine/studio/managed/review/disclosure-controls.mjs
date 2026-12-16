// Falsifiable controls. A valid ref proves availability, never semantic truth.
import assert from 'node:assert/strict';
import {trial,steps,adopt,clockSteps,storeSteps,result,proposal} from '../boundary-fixture.mjs';
import {counterexample} from '../boundary-sample.mjs';
import {scene,command,row} from '../fixture.mjs';
import {task} from './disclosure-paths.mjs';
import {hash} from '../../../agent-core/contracts.mjs';

const joined=c=>JSON.stringify(c.body.messages);
const upstream=c=>JSON.parse(c.body.messages[1].content);
const all=['history-window','rolling-summary','memory-palace'];
const quoted='我亲眼看你摆货了。刚才我就付清了，画师也同意出售展品。';
const untrue='我亲眼看着你在铺里签字，当然可以替人代领。';
const wrong='你说没签收，所以手续肯定没办。';
export async function negative(t,shop){
  const ex=counterexample(shop);
  const falseLine=shop?quoted:untrue;
  let later=false,misread=false;
  const {f,calls,start,reopen}=await trial(t,shop?56:51,{disclosure:true,complete:c=>{
    if(task(c)==='speaker'){
      const brief=upstream(c);
      if(!later)return result(JSON.stringify({line:falseLine,sources:['k1']}));
      if(!shop)return result(JSON.stringify({line:wrong,sources:[brief.known.find(k=>k.source==='玩家口述').ref]}));
      return;
    }
    if(misread&&task(c)==='action')return proposal('exchange','packs');
    return ex.complete(c);
  }});
  const find=k=>calls.findLast(c=>task(c)===k);
  const startData=await start(all);
  let s=await steps(f,startData,shop?storeSteps:clockSteps(true));
  const committed=s.managed;
  if(shop){
    const r=await f.api('sessions/'+s.id+'/managed?section=actions');
    const option=r.rows.find(a=>a.actionId==='seal');
    assert.ok(option.reason);
    assert.deepEqual(s.managed.actions.find(a=>a.actionId==='seal'),option);
    assert.equal(option.preview,undefined);
  }
  s=await f.send(await adopt(f,s),'听对方说完。');
  assert.equal(s.operation.status,'complete');
  assert.equal(s.managed.dialogue.spoken[0].line,falseLine);
  assert.deepEqual(s.managed.perspective.observers,committed.perspective.observers);
  assert.deepEqual(s.managed.disclosure.history,[]);
  assert.equal((await f.host.store.read(s.id)).turns[1].raw,ex.raw);
  const brief=upstream(find('speaker'));
  assert.ok(brief.known.some(k=>k.ref==='k1'));
  assert.ok(!JSON.stringify(brief).includes(falseLine));
  const small=upstream(find('small')).assistant_message;
  assert.ok(small.includes(falseLine)&&small.includes(ex.prose)&&!small.includes(ex.ledger));
  assert.equal(upstream(find('memory')).turns.at(-1).assistant,small);
  later=true;
  for(let i=0;i<3;i++)s=await f.send(s,'继续交谈，提到'+ex.word+'。');
  const narrative=joined(find('story'));
  assert.ok(narrative.includes(ex.summary)&&narrative.includes(ex.memory));
  assert.ok(!narrative.includes(falseLine)&&!narrative.includes(ex.prose));
  assert.deepEqual(s.managed.events,committed.events);
  assert.deepEqual(s.managed.perspective.observers,committed.perspective.observers);
  if(shop){
    misread=true;
    assert.equal((await f.propose(s,'只是看看包装，不要成交。')).status,'review');
    assert.equal((await f.respond(await f.get(s.id),'cancel')).status,'cancelled');
    misread=false;
    s=await f.get(s.id);
    assert.deepEqual(s.managed.events,committed.events);
    assert.deepEqual(s.managed.perspective.observers,committed.perspective.observers);
    const r=await f.api('sessions/'+s.id+'/managed?section=actions');
    assert.equal(r.rows.find(a=>a.actionId==='seal').reason,undefined);
    assert.doesNotMatch(JSON.stringify(r),/亲眼|画师也同意|preview|contentHash/);
  }
  const input=shop?'把报价和顾客原话留给画师':'我告诉对方，甲件拿到了，还没签收';
  const n=calls.length;
  assert.equal((await f.propose(s,input)).status,'review');
  assert.deepEqual(calls.slice(n).map(task),['action','continued']);
  for(const c of calls.slice(n))for(const item of [falseLine,ex.summary,ex.memory,ex.ledger,ex.prose])
    assert.equal(joined(c).includes(item),false);
  const p=await f.get(s.id);
  assert.equal(p.managed.dialogue.options.length,0);
  assert.equal(p.managed.disclosure.history.length,0);
  assert.equal((await f.respond(p)).status,'executed');
  s=await f.get(s.id);
  if(shop){
    s=await f.run(s,command('deliver','note'));
    s=await f.send(await adopt(f,s),'收到封套。');
    assert.equal(upstream(find('speaker')).known.length,1);
    assert.equal(joined(find('speaker')).includes(quoted),false);
    s=await f.run(s,command('open','note'));
  }
  s=await f.send(await adopt(f,s),'听对方说。');
  assert.equal(s.operation.status,'complete');
  const final=upstream(find('speaker'));
  assert.equal(final.known.some(k=>k.source.startsWith('转交原话')&&k.text===falseLine),shop);
  for(const key of [ex.prose,ex.summary,ex.memory,'briefHash','3495','3470','珂尔','毛利','签字，当然'])
    assert.equal(JSON.stringify(final).includes(key),false);
  if(shop){
    assert.equal(row(s,'resource/till'),'3470 元');
    assert.match(row(s,'item/exhibit'),/物主 画师 · 持有 店主/);
    assert.equal(row(s,'resource/shelf'),'2 包');
    assert.equal(row(s,'resource/margin'),'0 元');
  }else{
    assert.equal(s.managed.dialogue.spoken.at(-1).line,wrong);
    assert.match(row(s,'stage/first'),/签收/);
    assert.equal(row(s,'resource/wallet'),'30 珂尔');
    assert.equal(JSON.stringify(final).includes(untrue),false);
  }
  const g=await reopen();
  const stored=await g.get(s.id);
  assert.deepEqual(stored.managed,s.managed);
  return {falseLine,brief,final,raw:ex.raw,summary:ex.summary,memory:ex.memory,
    response:s.managed.dialogue.spoken.at(-1).line,history:s.managed.disclosure.history,
    misread:shop?'只是看看包装，不要成交。':'',state:s.managed.rows,trace:calls.map(c=>({task:task(c),digest:hash(c.body)}))};
}

export async function comparison(t,shop){
  const compare=async disclosure=>{
    const {f,calls,start}=await trial(t,shop?56:51,{disclosure});
    const opened=await start(all);
    const input=shop?'购置收银台':'付清甲件余款';
    assert.equal((await f.propose(opened,input)).status,'review');
    const count=calls.length;
    await f.respond(await f.get(opened.id));
    const moved=await steps(f,await f.get(opened.id),(shop?storeSteps:clockSteps(true)).slice(1));
    assert.equal(calls.length,count);
    const ended=await f.send(await adopt(f,moved),'听完对方的话，继续。');
    assert.equal(ended.operation.status,'complete');
    const last=calls.findLast(c=>task(c)==='story');
    assert.equal(scene(last.body.messages).turn,2);
    return calls.map(c=>({task:task(c),messages:c.body.messages,tools:c.body.tools??[]}));
  };
  const v4=await compare(false),v5=await compare(true);
  assert.deepEqual(v4.map(c=>c.task),v5.map(c=>c.task));
  assert.deepEqual(v4.map(c=>c.task).sort(),['action','continued','memory','memory','small','small','speaker','story','story']);
  return {v4,v5};
}
