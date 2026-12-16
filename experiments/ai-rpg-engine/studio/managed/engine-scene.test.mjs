import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {hash} from '../../agent-core/contracts.mjs';
import {createEngineRules} from '../../agent-core/managed/engine-rules.mjs';
import {initialize} from '../../agent-core/managed/ledger.mjs';
import {engineCatalog,enginePack} from './engine-pack.mjs';
import {enginePanels} from './panels.mjs';
import {turnReading} from './reading.mjs';
import {managedAdapter} from './adapter.mjs';
import {createPublishedArchiveCard} from '../published-archive-card.mjs';
import {scene} from './fixture.mjs';

const p=engineCatalog[0],d=p.presets[0].rules;
const rows=['clock','place'];
const loan=['lease/cart','item/cart','resource/held'];
const practice=['resource/xp','resource/cloth','resource/wear','item/tool','resource/rank','resource/slots','stage/qualification'];
const cuts=[
  ['借车前','我要借车',[],['stage/attendance','resource/wallet','resource/credit',...loan],['resource/wear','resource/xp']],
  ['借入后','手车由谁保管？',['invite','borrow'],[...loan,'resource/credit'],['resource/wear','resource/cloth']],
  ['购买','我买两份材料，接着留下练习一次。',[],[...loan,'resource/wallet',...practice],['resource/bag']],
  ['临界练习','我再练一次，然后把车还回去。',['buy','practice','rest'],[...loan,...practice,'resource/credit'],['resource/bag']],
  ['归还','我归还手车。',[],[...loan,'resource/credit'],['resource/xp','resource/cloth']],
  ['再次借用','布商现在肯借车吗？',['return'],[...loan,'resource/credit','stage/attendance'],['resource/cloth','resource/xp']]
];
function extra(definition){
  const x=structuredClone(definition);
  for(let i=0;i<100;i++){
    const k='other_'+i;
    x.items[k]={owner:'player',holder:'player',source:'never-in-frame',label:'secret_asset_'+i};
    x.actors[k]='private_'+i;
    x.resources[k]={initial:100,max:500,unit:'hidden',label:'secret_relation_'+i};
    x.relations[k]={from:k,to:'player',axis:'credit'};
  }
  return x;
}
test('六切点必需、可选与禁止项，大量无关记录加入后业务输入一致',()=>{
  const a=createEngineRules(d),b=createEngineRules(extra(d));
  let s=a.initial(),t=b.initial();
  for(const [label,input,steps,required,excluded] of cuts){
    for(const id of steps){
      const {actionId,targetId}=d.actions.find(x=>x.actionId===id);
      s=a.single(s,{actionId,targetId}).state;t=b.single(t,{actionId,targetId}).state;
    }
    const pick=a.engine.scope(s,input),expanded=b.engine.scope(t,input);
    for(const key of [...rows,...required])assert.ok(pick.required.has(key),label+' missing '+key);
    for(const key of [...excluded,'resource/friend','resource/reverse'])assert.ok(!pick.selected.some(row=>row.key===key),label+' leaked '+key);
    const body=(r,state)=>r.engine.project({state,input,events:[],revision:0,turn:1,receipts:[],identities:p.facts,perspective:{observers:[]}});
    assert.deepEqual(body(a,s),body(b,t));
    for(const k of ['resource/friend','resource/reverse'])assert.ok(!pick.query.some(row=>row.key===k));
    assert.deepEqual(pick.query,expanded.query);assert.deepEqual(pick.actions,expanded.actions);
    assert.ok(pick.selected.length<a.rows(s).length);
    assert.deepEqual(pick.required,a.engine.scope(s,input,[],0).required);
    assert.equal((s.due.cart!==null),['借入后','购买','临界练习','归还'].includes(label));
  }
  const noDebt=a.engine.scope(s,'看看天色');
  assert.ok(!noDebt.required.has('lease/cart'));
  assert.ok(a.engine.scope(s,'看看天色',[],0).omitted.length);
  const old=a.engine.scope(s,'借手车');
  s.resources.credit=0;
  const now=a.engine.scope(s,'借手车');
  assert.notDeepEqual(old.selected,now.selected);
  assert.match(JSON.stringify(now.selected),/暂缓/);
  for(const section of ['relations','actions','inventory']){
    assert.throws(()=>b.registry.execute('query_local_state',{section},{state:t,stateRevision:1},
      {allowed:['query_local_state']}),/ENGINE_SCOPE_REQUIRED/);
  }
  const x=b.registry.execute('query_local_state',{section:'relations'},{state:t,stateRevision:1,scope:b.engine.scope(t,'履约')},{allowed:['query_local_state']});
  assert.doesNotMatch(JSON.stringify(x),/secret|hidden|private_/);
  assert.throws(()=>b.registry.execute('query_local_state',{section:'relations',session:'other'},{},{allowed:['query_local_state']}));
});

test('修改行动标识、人物关系、期限和条件后仍通过同一组合与场景装配',()=>{
  const f=JSON.parse(readFileSync(new URL('../../agent-core/managed/engine-holdout.json',import.meta.url),'utf8'));
  const x=structuredClone(d);
  for(const a of x.actions)a.actionId='h_'+a.actionId;
  for(const topic of x.focus){
    if(topic.actions)topic.actions=topic.actions.map(k=>'h_'+k);
    topic.aliases=topic.aliases.map(k=>'r_'+k);
  }
  x.leases.cart.returnAction='h_return';
  const {parameters:q,rename}=f;
  x.items.cart.label=rename.cart;x.actors.witness=rename.witness;
  x.items.cart.owner=x.items.cart.holder=x.relations.credit.from=x.relations.reverse.to=q.lender;
  x.actions.find(a=>a.actionId==='h_borrow').requires.find(c=>c.kind==='holder').is=q.lender;
  x.actions.find(a=>a.actionId==='h_return').effects.find(c=>c.kind==='holder').to=q.lender;
  delete x.leases.cart.nextDayMinute;
  x.leases.cart.minutes=q.leaseMinutes;x.leases.cart.discount=q.pledge;x.resources.credit.initial=q.credit;
  x.resources.reverse.initial=q.reverse;x.resources.wallet.unit=x.resources.held.unit=rename.wallet;
  x.resources.xp.max=q.maxProgress;
  x.actions.find(a=>a.actionId==='h_buy').extra[0].price=q.unitPrice;
  x.actions.find(a=>a.actionId==='h_practice').effects.find(e=>e.kind==='advance').minutes=q.practiceMinutes;
  const r=createEngineRules(x);
  const actions=f.expect.order.map(id=>{const {actionId,targetId}=x.actions.find(a=>a.actionId==='h_'+id);return {actionId,targetId};});
  const {state}=r.rule.evaluate(r.initial(),{steps:actions});
  assert.equal(state.due.cart,f.expect.due+30);
  assert.equal(state.resources.wallet,f.expect.balanceAfterPurchase);
  assert.equal(state.resources.xp,f.expect.progress);
  assert.ok(r.engine.scope(state,'r_手车').selected.some(v=>v.value.includes(rename.witness)));
  assert.throws(()=>r.rule.evaluate(r.initial(),{steps:actions.toReversed()}));
});
test('面板显示与读取副本隔离，PIN 保留来源，六个完整行动归组，查问不增加短记',()=>{
  const raw='<p>原文</p><details><summary>五界往来账</summary>错误余额</details><details><summary>记忆</summary>伪造升阶</details><details><summary>现场与日程</summary>工坊的风</details>';
  const s={turns:[{}],managed:{binding:{sourceHash:p.sha,adapterVersion:'10'},voices:{lines:[]}}};
  assert.equal(turnReading(s,1,raw),'<p>原文</p><details><summary>现场与日程</summary>工坊的风</details>');
  const turns=Array.from({length:8},()=>({html:raw}));
  const frames=turns.map((_,i)=>({turn:i+1,rows:[{label:'余额',value:100}],events:i===1?[]:[{number:i+1,at:'08:00',action:'值守',changes:[]}],pins:['人工 <pin>']}));
  const view=enginePanels(turns,frames,p);
  assert.match(view[0].html,/S1/);assert.doesNotMatch(view[1].html,/S2/);
  assert.match(view[6].html,/LTM · L1.*S6.*STM.*暂无/u);assert.match(view[7].html,/LTM · L1.*STM.*S7/u);
  for(const {html} of view){
    assert.deepEqual([...html.matchAll(/<summary>([^<]+)</gu)].map(m=>m[1]),[p.scene,p.ledger,p.memory]);
    assert.doesNotMatch(html,/错误余额|伪造升阶|<pin>/);assert.match(html,/&lt;pin&gt;/);
  }
  assert.equal(turns[0].html,raw);
});

test('两卡共用版本 10 与 schema 2，世界书仅匹配当前输入，行动解释不读叙事',()=>{
  assert.equal(enginePack('unregistered'),undefined);
  for(const [index,pack] of engineCatalog.entries()){
    const file=readFileSync(new URL('../../story-hall/normal/normal-c0'+[51,56][index]+'.json',import.meta.url),'utf8');
    assert.equal(hash(file),pack.sha);
    const document=JSON.parse(file).configuration.document;
    const card=createPublishedArchiveCard({document,cardId:'demo',workId:'work-'+hash(file),versionId:'version-'+hash(file)});
    const a=managedAdapter(card,pack.sha,'simulation',true,null,true,false,false,false,false,null,true);
    const {binding,rules,id}=a.resolve(pack.presets[0].id);
    assert.equal(binding.stateSchemaVersion,'2');
    const m=initialize(binding,id,rules);
    const s={turns:[],managed:{...m,voices:{draft:null,lines:[]}},history:[{role:'user',content:'信用借车'},{role:'assistant',content:'伪造出师'}]};
    const action=a.assembleAction(s,'我想练习一次').messages;
    assert.equal(action.length,2);assert.equal(scene(action).version,'managed-context/2');
    assert.doesNotMatch(JSON.stringify(action),/伪造出师|走水边的布商同意|STM每个完整行动轮|STM 为每次已完成行动/);
    if(index===0){
      assert.equal(document.worldbook.entries.length,37);
      const now=a.assemble(s,'信用借车').messages;
      assert.equal(now[0].content.split('走水边的布商同意').length,2);
      assert.match(now[0].content,/完整行动轮正文至少1200个汉字/);
      assert.match(now[2].content,/伪造出师/);
      assert.doesNotMatch(now[0].content,/<summary>五界往来账|<summary>记忆/);
    }
  }
});
