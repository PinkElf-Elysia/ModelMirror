// Offline HTTP exercise of ordinary-card host and both forks, never a provider.
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {readFile,mkdtemp,writeFile} from 'node:fs/promises';
import {join,resolve} from 'node:path';
import {openFixture} from '../fixture.mjs';
import {plugins,fork} from '../boundary-fixture.mjs';
import {simulatedControl} from '../simulation.mjs';
import {createPublishedArchiveCard} from '../../published-archive-card.mjs';
import {hash} from '../../../agent-core/contracts.mjs';
import {compare,totals,countHan,size} from './engine-meter.mjs';

const dir=await mkdtemp(join(resolve(process.env.MANAGED_OUTPUT),'evidence-'));
console.log(dir);
const save=(file,data)=>writeFile(join(dir,file+'.json'),JSON.stringify(data,null,2),{flag:'wx'});
const file=await readFile(new URL('../../../story-hall/normal/normal-c051.json',import.meta.url),'utf8');
const {configuration:{document}}=JSON.parse(file);
const card=createPublishedArchiveCard({document,cardId:'c051',workId:'work-'+hash(file),versionId:'version-'+hash(file)});
const calls=[],relays=[],waves=[],wire=[],ctrl=simulatedControl({engine:true});
const launch=()=>openFixture(join(dir,'archive'),51,false,undefined,{...ctrl,
  async fetcher(target,opt,source,replay){
    const response=await ctrl.fetcher(target,opt,source,replay);
    if(opt.method==='POST')(replay?relays:calls).push({body:JSON.parse(opt.body),result:await response.clone().json()});
    return response;
  }
});
let f=await launch();
const rawState=async s=>(await f.host.store.read(s.id)).managed.state;
async function withWindow(s){
  s=await plugins(f,s,['history-window','branch-save']);
  const path='sessions/'+s.id+'/history-window';
  const h=await f.api(path);
  if(h.config.turns!==2)await f.api(path,{operationId:randomUUID(),expectedSessionRevision:s.revision,
    expectedConfigRevision:h.configRevision,turns:2,includeInitialCharacter:false});
  const policy=await f.api(path);
  assert.ok(policy.enabled);assert.equal(policy.config.turns,2);
  return f.get(s.id);
}
async function play(id,s,input,mode='act'){
  const before=s,offset=calls.length,transfer=relays.length;
  const first=await rawState(s);
  let preStory=s,status='opening',decision,reason='',receipt,confirm,plan;
  if(mode==='open')s=await f.send(s,input);
  else{
    const r=await f.act(s,'chat',{input});
    ({status,reason}=r);
    s=await f.get(s.id);
    assert.deepEqual(await rawState(s),first);
    if(status==='review'){
      plan=s.managed.review.plan;
      if(plan.options.length&&mode!=='cancel'){
        assert.ok(['return-first','accept-late'].includes(mode));
        await f.respond(s,'choose',{choice:mode});s=await f.get(s.id);
        decision=mode;
        assert.deepEqual(await rawState(s),first);
      }
      if(mode==='cancel'){
        await f.respond(s,'cancel');status='cancelled';
      }else{
        confirm=s.managed.review.plan;
        ({receipt}=await f.respond(s));status='executed';
      }
      s=await f.get(s.id);
    }
    preStory=s;
    if(s.managed.pendingStory)s=await f.send(s,s.managed.pendingStory.input);
  }
  if(!['blocked','cancelled'].includes(status)){
    assert.equal(s.operation.status,'complete');
    assert.equal(s.turns.length,before.turns.length+1);
  }else assert.equal(s.turns.length,before.turns.length);
  const after=await rawState(s);
  assert.equal(s.managed.stateRevision,before.managed.stateRevision+Number(status==='executed'));
  if(status!=='executed')assert.deepEqual(first,after);
  const chain=calls.slice(offset);
  const stages=chain.map(({body,result},i)=>{
    const tool=body.tools?.[0]?.function.name;
    const phase=!tool?(mode==='open'?'开局':'回执后正文'):tool==='request_action_review'?'普通输入':
      tool==='prepare_action'?'查询续答':'行动解释';
    const {groups,data,raw,all,book}=compare(card,body,input,!tool&&mode!=='open'?preStory:before,i===0);
    const out=result.message?.tool_calls?JSON.stringify(result.message.tool_calls):result.raw;
    const returned=result.message?.tool_calls?.[0].function.name??'正文';
    assert.ok(groups.scoped.dynamic[0]<groups.full.dynamic[0]);
    assert.ok(groups.scoped.dynamic[1]<groups.full.dynamic[1]);
    assert.equal(result.receipt.retries,0);
    if(phase==='查询续答'){
      assert.deepEqual(body.messages.slice(0,-2),chain[i-1].body.messages);
      assert.equal(body.messages.at(-2).tool_calls[0].id,body.messages.at(-1).tool_call_id);
    }
    wire.push({wave:id,phase,groups:raw,scope:data,book});
    return {phase,returned,groups,total:all,selected:data.values.length,keys:data.values.map(v=>v[0]),
      output:[size(out),Buffer.byteLength(out)],prose:countHan(result.raw)};
  });
  if(status==='executed')assert.ok(stages.at(-1).prose>=1200,id+' incomplete story '+stages.at(-1).prose);
  const expected=status==='executed'?[3,4]:status==='cancelled'||status==='blocked'?[2,3]:[1];
  assert.ok(expected.includes(stages.length),id+' '+status);
  assert.equal(relays.length-transfer,Number(status==='narrate'));
  const latest=s.turns.length>before.turns.length?s.turns.at(-1):null;
  if(latest)assert.equal(latest.input,input);
  const wave={id,input,status,reason,decision,plan,confirm,receipt,stages,relays:relays.length-transfer,
    newTurn:latest?.raw,adopted:latest?.html,state:after,records:s.managed.rows,revision:s.managed.stateRevision,
    people:s.managed.perspective.observers,events:s.managed.events.map(v=>v.number)};
  console.log(id,status,stages.map(x=>x.phase+'/'+x.prose).join(','),after.clock);
  waves.push(wave);
  return s;
}
const groupKeys=['original','bare','full','scoped'];
function report(set){
  const stages=set.flatMap(w=>w.stages);
  return Object.fromEntries(groupKeys.map(key=>{
    const matches=stages.filter(stage=>stage.groups[key]);
    return [key,{count:matches.length,...totals(matches.map(x=>x.groups[key])),
      ...(key==='scoped'?{output:totals(matches.map(x=>({output:x.output}))).output}:{} )}];
  }));
}
const invite='请见证人到场，再借手车',purchase='我买两份材料，接着留下练习一次。';
const decide='我再练一次，然后把车还回去。',again='布商现在肯借车吗？';
const ask='请核对物资、练习情况和履约经过。';
try{
  let s=await withWindow(await f.provision(await f.create()));
  s=await play('opening',s,s.managed.opening,'open');
  s=await play('before',s,'我要借车');
  assert.equal(waves.at(-1).status,'blocked');
  s=await play('invite',s,invite);
  s=await play('holding',s,'手车由谁保管？');
  const atShop=s;
  s=await play('order',s,purchase);
  const check=await play('rest',s,'休息到次日08:30');
  const common=[...waves];
  let first=await play('early',check,decide,'return-first');
  await f.close();f=await launch();
  first=await play('renew',await f.get(first.id),again);
  first=await play('stock',first,ask);
  const early=waves.slice(common.length);
  const start=await withWindow(await fork(f,first,check.turns.length));
  assert.deepEqual(await rawState(start),waves[common.length-1].state);
  let second=await play('late',start,decide,'accept-late');
  await f.close();f=await launch();
  second=await play('renewLate',await f.get(second.id),again);
  second=await play('stockLate',second,ask);
  const late=waves.slice(common.length+early.length);
  const ids=['before','holding','order','early','return','renew'];
  const extra=await withWindow(await fork(f,first,check.turns.length));
  await play('return',extra,'我归还手车。','cancel');
  const queried=await withWindow(await fork(f,first,atShop.turns.length));
  await play('query',queried,'先核对库存后，买两份材料，接着留下练习一次。');
  assert.equal(waves.at(-1).stages.length,4);
  for(const [source,id,credit,xp,when] of [[first,'again',2,45,1980],[second,'againLate',0,50,2100]]){
    const state=await rawState(source);
    assert.equal(state.clock,when);assert.equal(state.resources.credit,credit);
    assert.equal(state.resources.wallet,100);assert.equal(state.resources.held,0);assert.equal(state.resources.xp,xp);
    const child=await withWindow(await fork(f,source,source.turns.length));
    const tried=await play(id,child,'我要借车');
    assert.equal(waves.at(-1).status,credit?'executed':'blocked');
    assert.equal((await rawState(tried)).resources.held,credit?20:0);
    if(credit)assert.equal((await rawState(tried)).due.cart,3480);
    assert.deepEqual(await rawState(source),state);
  }
  const cuts=ids.map(id=>({...waves.find(x=>x.id===id),stages:[waves.find(x=>x.id===id).stages[0]]}));
  const totals={cuts:report(cuts),early:report([...common,...early]),late:report([...common,...late]),all:report(waves)};
  await save('wire',wire);
  await save('dispatch',{calls,relays});
  await save('summary',{mode:'simulation',card:hash(file),ids,totals,waves});
  for(const [name,v] of Object.entries(totals))console.log(name,groupKeys.map(k=>k+'='+v[k].count+'/'+v[k].wire.join('/')+' dynamic '+v[k].dynamic.join('/')).join(' '));
}finally{await f.close();}
