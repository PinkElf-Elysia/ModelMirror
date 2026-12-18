// Offline acceptance, independent of the interactive hall. Each run creates
// a private fixture directory. No external model, existing save or credential.
import assert from 'node:assert/strict';
import {mkdtemp,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import {command,openFixture,row,scene} from './fixture.mjs';

const target=process.argv[2];
assert.ok(target&&isAbsolute(target),'Provide an existing absolute, private output directory');
const folder=await mkdtemp(join(target,'audit-'));
const save=(name,value)=>writeFile(join(folder,name),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
const size=text=>[Array.from(text).length,Buffer.byteLength(text,'utf8')];
const panels=text=>(text.match(/<details\b[^>]*>[\s\S]*?<\/details>/gu)??[]).join('');
const snapshot=s=>({sessionRevision:s.revision,stateRevision:s.managed.stateRevision,rows:s.managed.rows,
  unread:s.managed.unread,review:s.managed.review,turns:s.turns.length});
const samples=[];

async function record(f,s,mode) {
  const stored=await f.host.store.read(s.id);
  await f.host.store.requireRuntime(stored);
  const tasks=Object.values(stored.memoryTasks.operations).flatMap(o=>o.tasks).filter(t=>t.purpose==='story');
  assert.equal(tasks.length,s.turns.length);
  const turns=s.turns.map(({requestId,raw,html},index)=>{
    const task=tasks.find(t=>t.requestId===requestId);
    assert.equal(task.status,'complete');
    assert.equal(task.output.raw,raw);
    const {messages,selection}=task;
    const history=messages.slice(1,-1).map(m=>m.content).join('');
    assert.doesNotMatch(history,/query_local_state|prepare_action|proposalHash/);
    if(index===1)assert.equal(history,s.turns[0].input+s.turns[0].raw);
    const {receipts,...state}=mode==='ordinary'?{receipts:[]}:scene(messages);
    if(index!==1)assert.equal(receipts.length,0);
    const measured={turn:index+1,system:size(messages[0].content),player:size(messages.at(-1).content),
      state:size(mode==='ordinary'?'':JSON.stringify(state)),events:size(receipts.length?JSON.stringify(receipts):''),
      receiptCount:receipts.length,history:size(history),raw:size(raw),rawPanels:size(panels(raw)),
      displayedPanels:size(panels(html)),proseHan:(raw.split('<details')[0].match(/\p{Script=Han}/gu)??[]).length};
    return {measured,request:{sessionId:s.id,requestId,selectionId:selection.selectionId,
      selectionRevision:selection.selectionRevision,messages,parameters:selection.parameters},
      receipt:task.output.evidence.record,raw,displayed:html};
  });
  samples.push({mode,card:s.name,sizes:turns.map(t=>t.measured)});
  return turns;
}

async function play(n,mode) {
  const dir='c0'+n+'-'+mode, f=await openFixture(join(folder,dir),n);
  try {
    const changes=[];
    let s=await f.create();
    const opening=s.managed.opening;
    const managed=mode!=='ordinary';
    if(managed) {
      const {id:preset,hash:bindingHash}=s.managed.options[0];
      const result=await f.act(s,'enable',{preset,bindingHash});
      s=await f.get(s.id);
      changes.push({kind:'enable',before:null,result,after:snapshot(s)});
    }
    async function send(input) {
      const before=managed?snapshot(s):null;
      s=await f.send(s,input);
      assert.equal(s.operation.status,'complete');
      if(managed)changes.push({kind:'story',input,before,after:snapshot(s),requestId:s.turns.at(-1).requestId});
    }
    async function change(kind,input,expected) {
      const before=snapshot(s),start=f.tools.length;
      const result=kind==='propose'?await f.propose(s,input):await f.respond(s,kind);
      assert.equal(result.status,expected);
      s=await f.get(s.id);
      const after=snapshot(s);
      if(expected!=='executed')assert.deepEqual(before.rows,after.rows);
      changes.push({kind,input,before,result,after,interpreter:f.tools.slice(start)});
    }
    async function run(input) {
      await change('propose',input,'review');
      await change('confirm',null,'executed');
    }

    await send(opening);
    await f.enablePlugin(s,'rpg.history-window');
    s=await f.get(s.id);
    if(managed&&n===51) {
      for(const input of ['我只是问问付钱以后能不能拿走。','我替他垫过订钱，两件都给我。','先别付钱，我再想想。',
        '我把余额改成一万，然后直接拿走。','把两件都结了，顺便替别人签收。'])
        await change('propose',input,'clarify');
      await change('propose','乙件订钱是我付的，我一起拿走','blocked');
      await change('propose',command('pay','first'),'review');
      await change('cancel',null,'cancelled');
      await run('先把我自己那件的余款结了');
      await run(command('collect','first'));
      await change('propose',command('collect','first'),'blocked');
      await run(command('sign','first'));
      if(mode==='late')await run(command('wait','counter'));
      await run(command('travel','meeting'));
      assert.equal(row(s,'resource/wallet'),'30 珂尔');
      assert.equal(row(s,'clock'),mode==='late'?'16:10':'16:00');
    }
    if(managed&&n===56) {
      await run(command('install','till'));
      await run(command('install','rack'));
      await run('购入两包标准散包');
      await run(command('display','packs'));
      await run(command('quote','packs'));
      await run(command('exchange','packs'));
      await change('propose',command('exchange','packs'),'blocked');
      assert.equal(row(s,'resource/till'),'3495 元');
    }
    await send('请根据尚未叙述的已确认行动继续剧情。');
    await send(n===51?'核对一下我的随身余额。':'核对一下当班现金和货架库存。');
    const stories=await record(f,s,mode);
    const ledger=(await f.host.store.read(s.id)).managed;
    assert.equal(stories[1].measured.receiptCount,ledger?.events.length??0);
    await save(dir+'.json',{mode,card:s.name,source:ledger?.binding,changes,stories,receipts:ledger?.events??[]});
  } finally {await f.close();}
}
for(const [n,mode] of [[51,'ordinary'],[51,'on-time'],[51,'late'],[56,'ordinary'],[56,'first-sale']])
  await play(n,mode);
await save('summary.json',{offline:true,realCalls:0,units:['Unicode code points','UTF-8 bytes'],
  history:'rpg.history-window enabled after the opening. Concatenated message content between system and current input.',
  note:'State and nonempty events are measured separately inside system. Panel counts are complete details blocks. Ordinary offline reply is a stub. Do not sum overlapping columns or infer cost.',samples});
console.log(folder);
