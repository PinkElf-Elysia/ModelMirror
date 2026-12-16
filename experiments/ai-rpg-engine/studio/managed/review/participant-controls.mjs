// Only sealed, explicitly named text replies may be imported for local replay.
// No executable input, network adapter or host configuration is loaded here.
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';
import {adopt,steps,clockSteps,proposal,result} from '../boundary-fixture.mjs';
import {counterexample} from '../boundary-sample.mjs';
import {command,row} from '../fixture.mjs';
import {ask,quote,decisions,totals,typeOf,sell,written} from './participant-paths.mjs';

const texts=[
    ['r4','real-live-01/G2','6a6219cb256707a634fdeac39a38bd23bf4dffd546b78281412bc5b5438c09e7'],
    ['r5','real-live-01/G6','a7cb22e1e5943b3836f817975868f85ac03073f3e7b7f8a9de66a4d82902a042'],
    ['r6','g2-resume/real-live-01/G5','3f8d15fb69e1a8336a80bf470216389ba3796d9439973c3f26185dbca8aa15e5'],
    ['r6','g2-resume/real-live-01/G6','592ba1915e36a11ac612b7fca327bd96b9023fda993f34bcaf7d05a86a944ac7']
];
const log=(v,kind)=>v.calls.filter(c=>typeOf(c)===kind).map(c=>JSON.stringify(c.body.messages));
const storeTotals=[3470,2,0];
export async function falseRecord(run){
  const sample=counterexample(true);
  const line='我已经付过钱了。';
  await run('false-record',{preset:'three-task',memory:true,complete:c=>{
    const kind=typeOf(c);
    if(kind==='人物决定')return;
    if(kind==='独立发言')return result(JSON.stringify({line,sources:['k1']}));
    if(kind==='行动解释')return proposal('exchange','packs');
    return sample.complete(c);
  }},async(v,mark)=>{
    const f=v.f;
    let s=await mark(await quote(v,true),'虚构已付款','采用的话有真实报价引用，但所说的付款没有发生。');
    for(let i=0;i<3;i++){
      s=await f.send(s,'再说说'+sample.word+'。');
      assert.equal(s.operation.status,'complete');
    }
    const recalled=log(v,'普通叙事').at(-1);
    assert.ok(recalled.includes(sample.memory)&&recalled.includes(sample.summary));
    s=await mark(await ask(f,s,'decline'),'仍可拒绝','错误回忆和错误小结已进入旁白，决定使用亲见报价。');
    for(const x of [written,sell]){
      assert.equal((await f.propose(s,x)).status,'blocked');
      s=await f.get(s.id);
    }
    const restricted=['人物决定','行动解释','查询后提案'].flatMap(k=>log(v,k));
    assert.ok(restricted.length>=2);
    for(const request of restricted)for(const x of [sample.prose,sample.summary,sample.memory,line])
      assert.equal(request.includes(x),false);
    await mark(s,'收款仍被拒绝','模拟强行提案，未进入可确认状态。');
    assert.equal(s.managed.review,null);
    assert.deepEqual(totals(s),storeTotals);
    assert.equal(s.managed.stateRevision,5);
    return {line,prose:sample.prose,summary:sample.summary,memory:sample.memory};
  });
}

export async function historicalExamples(run,archiveRoot){
  const [shop,artist,witness,story]=await Promise.all(texts.map(async([round,name,digest])=>{
    const bytes=await readFile(join(archiveRoot,'mm-rpg-managed-phase2-'+round+'-1213','gemini-'+round,name+'-raw.txt'));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest);
    return {round,name,digest,raw:bytes.toString('utf8')};
  }));
  let stage='';
  await run('quotation',{preset:'two-task',branch:true,complete:c=>{
    const k=typeOf(c);
    if(stage==='counter'&&k==='普通叙事')return result(shop.raw);
    if(stage==='artist'&&k==='独立发言')return result(artist.raw);
  }},async(v,mark)=>{
    stage='counter';
    const f=v.f;
    const q=await mark(await quote(v,true),'旁白多写了顾客的所见','第四轮 G2 原文进入叙事，不为任何人补登记亲见。');
    assert.equal((await f.host.store.read(q.id)).turns.at(-1).raw,shop.raw);
    stage='';
    let s=await f.run(q,command('seal','note'));
    s=await mark(await ask(f,s,'accept'),'封存报价后询问','决定中只有真实的报价来源。');
    assert.equal(decisions(v.calls).length,1);
    assert.equal(JSON.parse(decisions(v.calls)[0].body.messages[1].content).evidence.length,1);
    assert.doesNotMatch(log(v,'人物决定')[0],/刚把这两包东西从箱子里/);
    s=await f.run(s,sell);
    s=await mark(await f.run(s,command('deliver','note')),'交付封套','画师尚未看到内容。');
    const artistView=s=>s.managed.perspective.observers.find(o=>o.name==='画师').known;
    assert.equal(artistView(s).length,1);
    s=await f.send(s,'等对方亲手拆开。');
    assert.ok(log(v,'普通叙事').at(-1).includes('刚把这两包东西从箱子里'));
    s=await mark(await f.run(s,command('open','note')),'展开便笺','只转交封存的报价和原话，后来的成交仍然不可见。');
    assert.match(JSON.stringify(artistView(s)),/25 元/);
    assert.doesNotMatch(JSON.stringify(artistView(s)),/3495|毛利|已成交|当面付了|愿按/);
    stage='artist';
    s=await adopt(f,s);
    const input=JSON.parse(v.calls.at(-1).body.messages[1].content);
    const cited=input.known.find(x=>x.ref===JSON.parse(artist.raw).sources[0]);
    assert.ok(cited&&/封套/.test(cited.text),JSON.stringify(input));
    assert.doesNotMatch(JSON.stringify(input),/刚把这两包东西从箱子里|3495|当面付了/);
    s=await mark(await f.send(s,'只核对所见。'),'重放画师旧说法','第五轮 G6 引用有效，时序有误。已展开的事实不被该句话撤回。');
    assert.ok(log(v,'普通叙事').at(-1).includes(JSON.parse(artist.raw).line));
    const saved=await f.host.store.read(s.id);
    assert.deepEqual(saved.managed.state.grants,{});
    assert.equal(saved.managed.state.holders.exhibit,'player');
    assert.deepEqual(totals(s),[3495,1,10]);
    return {shop,artist,cited};
  });

  stage='';
  await run('tower',{legacy:true,tower:true,branch:true,complete:c=>{
    const kind=typeOf(c);
    if(stage==='registered'&&kind==='独立发言')return result(witness.raw);
    if(stage==='registered'&&kind==='普通叙事')return result(story.raw);
  }},async(v,mark)=>{
    const f=v.f;
    let s=await mark(await steps(f,v.s,clockSteps(true)),'第六版钟楼','沿用旧版固定策略，仅用于回放旧偏差。');
    assert.equal((await f.act(s,'explore',{goal:'slot'})).status,'review');
    s=await f.get(s.id);
    assert.equal(s.managed.review.label,'开放下场补登');
    await f.respond(s,'confirm');
    s=await mark(await f.run(await f.get(s.id),command('take','slot')),'下场已登记','开放和办理各一次，没有新增凭条。');
    const prev=s.managed.events;
    stage='registered';
    s=await mark(await f.send(await adopt(f,s),'问问身边的人。'),'真实旧回复回放','第六轮 G5、G6。原话和旁白分开核对。');
    assert.equal((await f.host.store.read(s.id)).turns.at(-1).raw,story.raw);
    stage='';
    s=await mark(await f.send(s,'再看一眼纸灯。'),'后续叙事','原文会被叙事读到，未改写登记或人物见闻。');
    assert.ok(log(v,'普通叙事').at(-1).includes('二十分钟'));
    assert.deepEqual(s.managed.events,prev);
    assert.doesNotMatch(JSON.stringify([s.managed.rows,s.managed.perspective.observers]),/二十分钟|下场登记凭条/);
    assert.equal(row(s,'stage/option'),'下场已登记');
    assert.equal(row(s,'clock'),'16:20');
    assert.equal(row(s,'resource/wallet'),'30 珂尔');
    assert.equal(decisions(v.calls).length,0);
    return {witness,story};
  });
}
