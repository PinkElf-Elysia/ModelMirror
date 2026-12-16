import test from 'node:test';
import assert from 'node:assert/strict';
import {hash} from '../../agent-core/contracts.mjs';
import {createParticipant} from '../../agent-core/managed/participant.mjs';
import {createKnowledge} from '../../agent-core/managed/knowledge.mjs';
import {createDisclosures} from '../../agent-core/managed/disclosure.mjs';
import {createRules} from '../../agent-core/managed/rules.mjs';
import {beginParticipant,initialize,recordOperation,transition,verifyLedger} from '../../agent-core/managed/ledger.mjs';
import {packs} from './packs.mjs';
import {evolutionPack} from './evolution-packs.mjs';
import {disclosurePack} from './disclosure-packs.mjs';
import {participantPack,participantReply} from './participant-packs.mjs';

const store=participantPack(evolutionPack(disclosurePack(packs.find(p=>p.presets[0].rules.id==='card-store'))));
const setup=['install/till','install/rack','stock/packs','display/packs','quote/packs'];
async function play(preset,actions=[],extra=0){
  const {rules:def,perspective}=structuredClone(store.presets.find(x=>x.id===preset));
  def.resources.till.initial+=extra;
  const rules={...createRules(def),disclosures:createDisclosures(def,perspective,store.speakers)};
  const observe=createKnowledge(rules,def,perspective,store.speakers);
  rules.participant=createParticipant(def,rules.rule,observe);
  const binding={adapterId:def.id,adapterVersion:'7',stateSchemaVersion:'1',rulesVersion:def.version,
    manifestHash:rules.hash,sourceHash:hash('store'),effectiveContextHash:hash('experiment')};
  let ledger=recordOperation({...initialize(binding,preset,rules),voices:{draft:null,lines:[]}},'start',hash('open'),{});
  const requests=[],decisions=[];let n=0;
  const scope=()=>({rules,ledger,sessionId:'counter',turnCount:1,data:{operationId:'op-'+(++n)}});
  async function run(kind,params){
    const a=scope(),out=await transition({...a,kind,data:{...a.data,...params}});
    ledger=out.ledger;
    return out.result;
  }
  for(const step of [...setup,...actions]){
    if(step==='?'){
      const t=beginParticipant(scope());
      const answer=t.request&&JSON.parse(participantReply(JSON.parse(t.request.messages[1].content)));
      const out=t.finish(answer);ledger=out.ledger;
      if(t.request)requests.push(t.request);
      decisions.push(out.result.phase);
    }else{
      const [actionId,targetId]=step.split('/');
      const r=await run('propose',{action:{actionId,targetId}});
      assert.equal(r.status,'review',JSON.stringify(r));
      await run('confirm',{proposalId:r.proposalId,proposalHash:ledger.review.proposal.hash});
    }
    verifyLedger(ledger,rules,binding,1,'counter');
  }
  const {till,shelf,margin}=ledger.state.resources;
  return {decisions,requests,state:ledger.state,totals:[till,shelf,margin],
    facts:observe(ledger,2).observers,events:ledger.events.map(e=>e.changes)};
}
test('identical evidence yields identical local consequences for both policies, including a refusal',async()=>{
  for(const [id,steps,expected] of [
    ['one',['?','inspect/packs','?','exchange/packs'],['inspect','accept']],
    ['two',['?','exchange/packs'],['accept']],['three',['?'],['decline']],
    ['one',['?','wait/quote','inspect/packs'],['inspect']]
  ]){
    const {requests,...task}=await play(id+'-task',steps);
    const {requests:local,...fixed}=await play(id+'-fixed',steps);
    assert.deepEqual(task,fixed);
    assert.equal(local.length,0);assert.equal(requests.length,expected.length);
    assert.deepEqual(fixed.decisions,expected);
    assert.deepEqual(fixed.totals,expected.at(-1)==='accept'?[3495,1,10]:[3470,2,0]);
    if(expected.at(-1)==='inspect'){
      assert.equal(task.state.clock,550);assert.equal(task.state.stages.order,'expired');
      assert.equal(task.events.at(-1).filter(c=>c.expiry).length,1);
      assert.match(JSON.stringify(task.facts),/到期/);
    }
  }
});
test('same goal, different history and a private balance perturbation',async()=>{
  const path=['?','inspect/packs','?'];
  const a=await play('four-task',path),b=await play('four-task',path,20),c=await play('four-fixed',path);
  assert.deepEqual(a.requests,b.requests);
  assert.notDeepEqual(a.totals,b.totals);
  assert.deepEqual(c.decisions,['inspect','decline']);assert.deepEqual(a.decisions,['inspect','accept']);
  assert.deepEqual(a.state,c.state);
  assert.deepEqual(a.requests.map(q=>JSON.parse(q.messages[1].content).evidence.length),[1,2]);
  assert.doesNotMatch(JSON.stringify(a.requests),/画师|店主现金|毛利|进货|3470|fixed|sessionId|tools/);
});
