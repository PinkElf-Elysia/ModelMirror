import assert from 'node:assert/strict';
import test from 'node:test';
import {compileDirectPack,checkDirectShape,directVersion} from './direct-pack.mjs';
import {createRules} from './rules.mjs';
import {createPerspective} from './perspective.mjs';

import {neutral} from './direct-fixture.mjs';
test('A data-only scene needs no trade, money, timer, scripts or authored permission',()=>{
  const {presets:[p]}=compileDirectPack(neutral),r=createRules(p.rules);
  assert.deepEqual(Object.keys(p.rules.resources),[]);
  for(const k of ['offer','window'])assert.equal(k in p.rules,false);
  checkDirectShape(p.rules);
  createPerspective(r,p.rules,p.perspective);
  assert.deepEqual(p.rules.actions.map(x=>x.actionId),['begin','invite','read','quiet','exit']);
  assert.equal(r.actions(r.initial()).filter(x=>!x.reason).length,1);
  assert.ok(!p.rules.actions.some(a=>a.effects.some(e=>e.kind!=='stage')));
  assert.equal(JSON.stringify(p.perspective).includes('accept'),false);
});
test('A prescheduled activation cannot skip preparation or start early',()=>{
  for(const [scheduledFor,announced,ok] of [[null,false,false],[810,false,false],[811,true,false],[810,true,true]]){
    const p=structuredClone(neutral);
    p.timing='scheduled';Object.assign(p.cases[0],{scheduledFor,announced});
    const r=createRules(compileDirectPack(p).presets[0].rules);
    assert.equal(r.actions(r.initial()).some(a=>!a.reason),ok);
  }
});
test('A invalid configuration reports the offending field without trusting a supplied effect',()=>{
  for(const [path,change] of [
    ['actor.id',p=>p.actor.id='player'],['steps.inform.observed',p=>delete p.steps.inform.observed],
    ['steps.perform.id',p=>p.steps.perform.id='begin'],['steps.other.example',p=>p.steps.other.example='进 门！'],
    ['steps.start.effects',p=>p.steps.start.effects=[]],['steps.perform.targetId',p=>p.steps.perform.targetId='someone'],
    ['steps.inform.example',p=>p.steps.inform.example='<script>'],['cases.0.approved',p=>p.cases[0].approved=true],
    ['cases.1.id',p=>p.cases.push({...p.cases[0]})],['cases.0.answer',p=>p.cases[0].answer='maybe'],
    ['cases.0.at',p=>p.cases[0].at=1440],['actor.voice',p=>p.actor.voice=''],['format',p=>p.format='v0'],
    ['scope',p=>delete p.scope],['script',p=>p.script='execute'],['path',p=>p.path='/ledger']
  ]){
    const invalid=structuredClone(neutral);change(invalid);
    assert.throws(()=>compileDirectPack(invalid),{code:'CONSENT_CONFIG:'+path});
  }
  assert.throws(()=>compileDirectPack({...neutral,f:()=>true}),/CORE_JSON/);
});
