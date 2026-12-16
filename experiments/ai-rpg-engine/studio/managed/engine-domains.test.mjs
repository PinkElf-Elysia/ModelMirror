import {test} from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {compileDomains} from '../../agent-core/managed/engine-domains.mjs';
import {hash} from '../../agent-core/contracts.mjs';
import pack from './engine.json' with {type:'json'};

const domain=compileDomains(pack);
const step=(id,d=pack)=>{const {actionId,targetId}=d.actions.find(a=>a.actionId===id);return {actionId,targetId};};
const run=(s,...steps)=>steps.reduce((state,id)=>domain.single(state,step(id)).state,s);
const loan=()=>run(domain.initial(),'invite','borrow');
const near=()=>run(loan(),'buy','practice','rest');
const reject=(s,id,re)=>{const saved=structuredClone(s);assert.throws(()=>run(s,id),re);assert.deepEqual(s,saved);};

test('借车须见证，冻结可用余额，物主及反向信用保持独立',()=>{
  const s=domain.initial();
  reject(s,'borrow',e=>/见证/.test(e.reason));
  const a=loan();
  assert.deepEqual([a.clock,a.resources.wallet,a.resources.held,a.holders.cart,a.due.cart],[600,80,40,'player',2040]);
  assert.match(domain.rows(a).find(r=>r.key==='item/cart').value,/物主 布商 · 持有 你/);
  assert.equal(a.resources.friend,null);
  assert.notDeepEqual(a,s);
  const poor=run(s,'invite');poor.resources.wallet=39;reject(poor,'borrow',/INSUFFICIENT/);
  const empty=domain.initial();empty.resources.wallet=19;reject(empty,'buy',/INSUFFICIENT/);
  for(const quantity of [null,false,0,-1,1.5,9,'2'])assert.throws(()=>domain.single(s,{...step('buy'),quantity}),/ARGUMENTS/);
  for(const key of ['price','cost','time','reason','owner','authority'])assert.throws(()=>domain.single(s,{...step('buy'),[key]:0}),/ARGUMENTS/);
  assert.equal(domain.single(s,{...step('buy'),quantity:3}).state.resources.wallet,90);
});

test('按实际交回时点确定履约，截止当刻有效，押金全额释放',()=>{
  const z=near();
  // A calendar appointment is not a rolling 24-hour loan on a second day.
  const second=run(z,'return','borrow');
  assert.deepEqual([second.clock,second.due.cart,second.resources.held],[1980,3480,20]);
  assert.equal(run(domain.initial(),'invite','buy','borrow').due.cart,2040);
  assert.equal(z.clock,1950);
  for(const distance of [-1,0,1]){
    const out=domain.single({...z,clock:2010+distance},step('return')),s=out.state;
    assert.equal(out.detail.late,distance>0);
    assert.deepEqual([s.due.cart,s.resources.credit,s.resources.reverse,s.resources.friend,s.resources.wallet,s.resources.held,s.holders.cart],
      [null,distance>0?0:2,1,null,100,0,'merchant']);
    if(distance>0)reject(s,'borrow',e=>/暂缓/.test(e.reason));
    else assert.equal(run(s,'borrow').resources.held,20);
    reject(s,'return',/ACTION_PRECONDITION/);
  }
  assert.equal(run(loan(),'return','borrow','return').resources.credit,2);
});

test('堆叠、实例耐久、显式封顶、未知初值与零库存可追溯',()=>{
  const s=near();
  assert.deepEqual([s.resources.wallet,s.resources.held,s.resources.cloth,s.resources.wear,s.resources.xp],[60,40,1,1,45]);
  assert.equal(run(s,'maintain').resources.wear,2);
  reject(run(s,'maintain'),'maintain',/PRECONDITION/);
  const b=run(s,'practice');
  assert.deepEqual([b.resources.xp,b.resources.rank,b.resources.cloth,b.resources.wear],[50,2,0,0]);
  assert.match(domain.rows(b).find(x=>x.key==='resource/cloth').source,/购买/);
  reject(b,'practice',e=>/缺一份/.test(e.reason));
  reject(run(b,'buy'),'practice',e=>/耗尽/.test(e.reason));
  reject(run(b,'buy','maintain'),'practice',e=>/满/.test(e.reason));
  const missing=structuredClone(pack);missing.resources.wear.initial=null;
  const m=compileDomains(missing);
  assert.throws(()=>m.single(m.initial(),step('maintain')),/INITIAL_VALUE/);
  const max=structuredClone(pack);max.actions.find(a=>a.quantity).extra[0].price=Number.MAX_SAFE_INTEGER;
  assert.throws(()=>compileDomains(max).single(domain.initial(),step('buy')),/OVERFLOW/);
});

test('只有满足阶位、技能格、交验、材料、工时的配方才允许制作',()=>{
  const s=near();reject(s,'advance',/PRECONDITION/);reject(s,'craft',/PRECONDITION/);
  const ready=run(s,'practice');reject(ready,'advance',/PRECONDITION/);
  ready.stages.qualification='verified';
  const qualified=run(ready,'advance');
  assert.deepEqual([qualified.resources.rank,qualified.resources.xp],[3,0]);
  reject(qualified,'craft',/PRECONDITION/);
  const stocked=run(qualified,'buy');
  reject({...stocked,clock:1440+1021},'craft',e=>/工时/.test(e.reason));
  assert.equal(run({...stocked,clock:1440+1020},'craft').resources.bag,1);
  stocked.resources.xp=50;reject(stocked,'advance',/BOUND/);
  assert.equal(run(s,'learn').resources.slots,2);
  s.resources.slots=2;reject(s,'learn',/BOUND/);
});

test('非法定义、伪造押金状态与未知效果拒绝',()=>{
  for(const mutate of [
    d=>d.relations.credit.to='mentor',d=>d.relations.reverse=d.relations.credit,d=>d.stacks.cloth.owner='nobody',
    d=>d.skills.craft.progress='unknown',d=>d.leases.cart.minutes=-1,d=>d.leases.cart.minutes=240,
    d=>d.leases.cart.nextDayMinute=1440,d=>d.leases.cart.nextDayMinute=-1,
    d=>d.actions.find(a=>a.actionId==='buy').extra[0].wallet='held',
    d=>d.actions.find(a=>a.actionId==='return').extra.push({kind:'release',id:'cart'}),d=>d.leases.cart.reserve='wallet',
    d=>d.actions[1].extra[0].kind='function',d=>d.actions[3].effects[0].id='held'
  ]){const d=structuredClone(pack);mutate(d);assert.throws(()=>compileDomains(d));}
  const a=loan();a.resources.held=0;assert.throws(()=>domain.validate(a),/MANAGED_STATE/);
});

test('规则前冻结的排练室参数更换身份、方向、标识、工时、定价、上限和合法顺序',()=>{
  const data=readFileSync(new URL('../../agent-core/managed/engine-holdout.json',import.meta.url),'utf8');
  assert.equal(hash(data),'f7c59f1e8dd703fc9286cfa4a334fa6ef7fb583bc20799f0c5dd39daed5a5772');
  const {parameters:p,rename,expect:x}=JSON.parse(data),d=structuredClone(pack);
  Object.assign(d.actors,{merchant:rename.merchant,witness:rename.witness});
  for(const k of ['cart','tool'])d.items[k].label=rename[k];
  d.resources.cloth.label=rename.cloth;d.skills.craft.label=rename.craft;
  d.resources.wallet.unit=d.resources.held.unit=rename.wallet;
  d.items.cart.owner=d.items.cart.holder=d.relations.credit.from=d.relations.reverse.to=p.lender;
  d.resources.credit.initial=p.credit;d.resources.reverse.initial=p.reverse;
  delete d.leases.cart.nextDayMinute;
  d.leases.cart.discount=p.pledge;d.leases.cart.minutes=p.leaseMinutes;
  d.resources.xp.max=p.maxProgress;
  const actions=Object.fromEntries(d.actions.map(a=>[a.actionId,a]));
  actions.buy.extra[0].price=p.unitPrice;
  actions.practice.effects.find(e=>e.kind==='advance').minutes=p.practiceMinutes;
  actions.borrow.requires.find(e=>e.kind==='holder').is=p.lender;
  actions.return.effects.find(e=>e.kind==='holder').to=p.lender;
  for(const a of d.actions)a.actionId='trial_'+a.actionId;
  d.leases.cart.returnAction=actions.return.actionId;
  const m=compileDomains(d),apply=(state,...ids)=>ids.reduce((s,k)=>m.single(s,step('trial_'+k,d)).state,state);
  const a=apply(m.initial(),'invite','borrow');assert.equal(a.resources.wallet,x.balanceAfterLoan);
  assert.equal(a.due.cart,x.due);
  const b=apply(a,'buy','practice');
  assert.deepEqual([b.resources.wallet,b.resources.xp,b.clock],[x.balanceAfterPurchase,x.progress,x.finish]);
  const c=apply(m.initial(),...x.order);
  assert.equal(c.due.cart,x.due+30);assert.equal(c.resources.wallet,b.resources.wallet);
  const back=apply(c,'return');assert.equal(back.resources.wallet,x.balanceAfterReturn);
  assert.equal(back.holders.cart,p.lender);assert.equal(back.resources.reverse,0);
  assert.throws(()=>apply(m.initial(),'buy','borrow','practice'),/PRECONDITION/);
});
