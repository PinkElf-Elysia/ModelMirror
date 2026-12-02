import assert from 'node:assert/strict';
import test from 'node:test';
import {assembleWorldbook,stages} from './worldbook.mjs';
import {characterCards} from './character-worldbook.mjs';

const form=(work,phase)=>'【世界归属】\n单一作品线 · '+work+' → '+stages[work][phase];
const ask=(work,phase,input)=>assembleWorldbook({opening:form(work,phase),input});
const portraits=result=>result.hits.filter(hit=>hit.source==='resources/character-cards.json');

test('signed dossiers insert their exact card face by work and phase',()=>{
  assert.equal(characterCards.length,812);
  assert.equal(characterCards.filter(card=>card.kind==='review').length,6);
  for(const card of characterCards){
    for(let phase=0;phase<3;phase++){
      const result=ask(card.work,phase,'查阅'+card.name+'。');
      const hit=portraits(result).find(h=>h.id===card.id);
      assert.equal(Boolean(hit),card.kind==='character'&&phase>=card.firstStage,card.id);
      if(!hit){assert.ok(!result.system.includes(card.text));continue;}
      const complete=phase>=card.fullStage;
      assert.ok(result.system.includes('【人物】'+card.name+'\n'+(complete?card.text:card.publicText)));
      if(!complete)assert.ok(!result.system.includes(card.text));
    }
  }
});

test('aliases, ambiguous titles and identifiable revelations follow the active work',()=>{
  assert.deepEqual(portraits(ask('天龙八部',0,'查阅姜老爷子。')).map(h=>h.name),['姜师叔']);
  assert.deepEqual(portraits(ask('飞狐外传',2,'查阅上官铁生。')).map(h=>h.name),['上官铁生']);
  const early=ask('笑傲江湖',0,'查阅劳德诺。');
  assert.ok(early.system.includes('带艺拜入岳不群门下为华山二弟子'));
  assert.ok(!early.system.includes('左冷禅第三弟子'));
  assert.ok(!ask('神雕侠侣',2,'查阅程青霜。').system.includes('钧天部副首领'));
  assert.equal(portraits(ask('神雕侠侣',2,'查阅《倚天屠龙记》的郭襄。')).length,0);
});

test('explicit progression unlocks the stele material in the same save',()=>{
  const opening=form('白马啸西风',0)+'\n打听鞠文泰和侯君集。';
  assert.equal(portraits(assembleWorldbook({opening,input:opening})).length,0);
  const later=assembleWorldbook({opening,input:'推进至归处难寻。\n查阅鞠智盛。'});
  assert.deepEqual(portraits(later).map(h=>h.name).sort(),['鞠文泰','鞠智盛','侯君集'].sort());
});

test('fusion requires explicit qualification and old saves keep the earlier assembly',()=>{
  const opening='【世界归属】\n融合宇宙线 · 金庸群侠传 · 中州';
  assert.equal(portraits(assembleWorldbook({opening,input:'打听姜师叔。'})).length,0);
  const result=assembleWorldbook({opening,input:'查阅《天龙八部》的姜师叔。'});
  assert.deepEqual(portraits(result).map(h=>[h.name,h.detail]),[['姜师叔','阶段摘录']]);
  assert.ok(result.catalog.includes('姜师叔（天龙八部）'));
  const v1=assembleWorldbook({opening:form('天龙八部',0),input:'查阅孟师叔。'},{legacy:true});
  assert.equal(portraits(v1).length,0);
  assert.ok(!v1.system.includes('【人物】孟师叔\n'));
});

test('the new narrative rule applies to prose and preserves all predecessor assemblies',()=>{
  const opening=form('鸳鸯刀',0),input='问周威信的身份和外号。';
  const args={opening,input};
  const current=assembleWorldbook(args);
  const previous=assembleWorldbook(args,{previousCandidate:true});
  const legacy=assembleWorldbook(args,{legacy:true});
  const panelEdition=assembleWorldbook(args,{previousPanelRule:true});
  const [rule,...remaining]=current.system.split('\n');
  const [panelRule,...oldRemaining]=panelEdition.system.split('\n');
  assert.match(rule,/^【阶段信息】内部核对可参考后续事件/);
  assert.match(rule,/旁白、对白及写入正文的人物内心只呈现此刻可知的事/);
  assert.match(rule,/不得借传闻或旁白提前点明/);
  assert.match(rule,/附栏预告不能充当正文人物已经知道的事实/);
  assert.match(panelRule,/状态栏、世界消息、时间线、倒计时、选项和展开栏均遵守此限/);
  assert.deepEqual(remaining,oldRemaining);
  assert.deepEqual(current.hits,panelEdition.hits);
  assert.equal(current.catalog,panelEdition.catalog);
  assert.deepEqual(current.hits,previous.hits);
  assert.equal(current.catalog,previous.catalog);
  assert.ok(current.system.includes('【人物】周威信\n陕西西安府威信镖局总镖头，外号铁鞭镇八方'));
  for(const secret of ['一家十二口','要他暗送双刀入京'])assert.ok(!current.system.includes(secret));
  assert.ok(!previous.system.includes('铁鞭镇八方'));
  assert.ok(previous.system.includes('【人物】周威信\n陕西西安府威信镖局总镖头'));
  assert.ok(!previous.system.includes('【阶段信息】')&&!legacy.system.includes('【阶段信息】'));
  const fusion={opening:'融合宇宙线 · 金庸群侠传 · 中州',input:'查阅《鸳鸯刀》的周威信。'};
  assert.ok(assembleWorldbook(fusion).system.includes('总镖头，外号铁鞭镇八方'));
  assert.ok(!assembleWorldbook(fusion,{previousCandidate:true}).system.includes('铁鞭镇八方'));
});

test('public posts and epithets stay with their owner and their edition',()=>{
  const official=ask('天龙八部',0,'向华赫艮问官职。');
  assert.ok(official.system.includes('大理国三公之首，初任司徒'));
  assert.ok(!official.system.includes('兼领右丞相'));
  const hero=ask('鸳鸯刀',0,'查阅盖一鸣。');
  assert.ok(hero.system.includes('独脚水上飞、双刺盖七省'));
  assert.ok(!hero.system.includes('铁鞭镇八方'));
});
