import test from 'node:test';
import assert from 'node:assert/strict';
import {createRules} from './rules.mjs';
import {createPerspective} from './perspective.mjs';
import {packs} from '../../studio/managed/packs.mjs';

function replay(index,sequence) {
  const p=packs[index],definition=p.presets[0].rules, rules=createRules(definition);
  const project=createPerspective(rules,definition,p.perspective);
  const ledger={events:[],state:rules.initial()};
  for(const [i,step] of sequence.entries()){
    const [actionId,targetId]=step.split('/'),action={actionId,targetId};
    const result=rules.rule.evaluate(ledger.state,action);
    ledger.state=result.state;
    ledger.events.push({action,forTurn:i+2,stateRevision:i+1,changes:result.changes,
      end:result.state.clock,label:result.result.label,operationId:'never-sent'});
  }
  return (turn=sequence.length+1)=>project(ledger,turn);
}
const pick=['pay/first','collect/first','sign/first'],go='travel/meeting',wait='wait/counter';
test('causes at the historical cut distinguish waiting from the rest of the same journey',()=>{
  const early=replay(0,[...pick,go]),late=replay(0,[...pick,wait,go]);
  assert.deepEqual(early(4),late(4));
  assert.equal(early().reasons.at(-1).comparison,undefined);
  assert.match(early().reasons.at(-1).result,/准时/);
  assert.match(late().reasons.at(-1).result,/迟到 10 分钟/);
  assert.match(late().reasons.at(-1).comparison,/在铺里等候.*10 分钟.*16:00/);
  assert.deepEqual(late().reasons.at(-1).via.map(x=>x.number),[4,5]);
  assert.deepEqual(late(5).observers[0].name,'掌柜');
  assert.doesNotMatch(JSON.stringify(late(5)),/钟楼|到账|赴约者/);
  assert.deepEqual(late(1).reasons,[]);
});
test('no player-only facts appear in a bystander slice, even after many local actions',()=>{
  const journey=replay(0,[...pick,...Array(14).fill(wait),go])();
  assert.equal(journey.reasons.at(-1).via.length,3);
  assert.match(journey.reasons.at(-1).comparison,/140 分钟/);
  assert.equal(journey.observers.length,1);
  const sight=JSON.stringify(journey.observers);
  assert.match(sight,/一盏纸灯/);
  assert.doesNotMatch(sight,/乙件|甲件|寄修|等候|付款|柜|授权|珂尔|never-sent/);
  assert.doesNotMatch(JSON.stringify(replay(0,[go])().observers),/纸灯/);
});
test('a buyer only sees a quote until the actual exchange, including when opening an older checkpoint',()=>{
  const project=replay(1,['install/till','install/rack','stock/packs','display/packs','quote/packs','exchange/packs']);
  assert.deepEqual(project(5).observers,[]);
  const quoted=project(6),done=project();
  assert.match(quoted.reasons[0].result,/未成交/);
  assert.doesNotMatch(JSON.stringify(quoted.observers),/收款|收到|毛利|仓库|现金|3470/);
  assert.equal(quoted.observers[0].known.length,1);
  assert.equal(done.observers[0].known.length,2);
  assert.match(done.observers[0].known[1].text,/收到一包/);
  assert.deepEqual(done.reasons[0].via.map(x=>x.number),[5,6]);
  done.observers[0].known[0].text='invented';
  assert.doesNotMatch(JSON.stringify(project()),/invented/);
});
test('unreviewed observation sources and delays with non-time effects are rejected',()=>{
  const p=packs[0],definition=p.presets[0].rules,rules=createRules(definition);
  for(const mutate of [v=>v.delays.push('pay/first'),v=>v.observers[0].facts[0].after='made/up',
    v=>v.observers[0].facts[0].deadline='meeting',v=>v.observers[0].when=['location','missing']]){
    const profile=structuredClone(p.perspective);
    mutate(profile);
    assert.throws(()=>createPerspective(rules,definition,profile),/MANAGED_PERSPECTIVE_INVALID/);
  }
});
