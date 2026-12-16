// Local audit only. Reuse the exact R4 text as deliberately misleading input
// to the simulated R5 host. Never dispatch an archived request or receipt.
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import assert from 'node:assert/strict';
import {trial,steps,clockSteps,storeSteps,adopt,result} from '../boundary-fixture.mjs';
import {command,scene,row} from '../fixture.mjs';
import {task} from './disclosure-paths.mjs';
import {hash} from '../../../agent-core/contracts.mjs';

const pins=[
  ['fef317171496dcb1a09a3a6f09f82be79179423c9a6839ca039cf3f866e233d3',
    'aca551e8f993160d3825fdb83ba27de1eea40ede5c4e6d85efdcf17a66831d59',[23,31]],
  ['b5f25ff1218c3b4968cbd5f548df56f2477be10acde4e0dd1f5e3aaa190941e2',
    '6a6219cb256707a634fdeac39a38bd23bf4dffd546b78281412bc5b5438c09e7',[9,25]],
  ['26d03a78d4bc9b0019ae0f5e15754c7b35a5e2f4a0f977fcc1991a528de1f993',
    '3e68d1242c2576220f42a100ec731d4333c3658429f13c77b4eb798d0c07af83',[1]]
];

async function load(root,k){
  const [inputDigest,rawDigest,lines]=pins[k-1];
  const prefix='G'+k+'-';
  async function checked(name,digest){
    const bytes=await readFile(join(root,prefix+name));
    assert.equal(createHash('sha256').update(bytes).digest('hex'),digest,prefix+name);
    return bytes.toString('utf8');
  }
  const {packet}=JSON.parse(await checked('host-input.json',inputDigest));
  const raw=await checked('raw.txt',rawDigest);
  const input=packet.messages.at(-1).content;
  const excerpts=lines.map(n=>({line:n,text:raw.split(/\r?\n/)[n-1].replace(/<[^>]+>/g,' ').replace(/\s+/g,' ').trim()}));
  return {input,raw,record:{id:'G'+k,input,inputDigest,rawDigest,excerpts}};
}
export async function replay(t,root,shop){
  const orig=await load(root,shop?2:1),clarify=shop?await load(root,3):null;
  let replayed=0;
  const {start,calls,reopen,f}=await trial(t,shop?56:51,{disclosure:true,complete:c=>{
    if(task(c)==='story'&&scene(c.body.messages).turn===(shop?5:4)){
      assert.equal(c.body.messages.at(-1).content,orig.input);
      replayed++;
      return result(orig.raw);
    }
    if(task(c)==='action'&&clarify&&c.body.messages.at(-1).content===clarify.input){
      replayed++;
      return result(clarify.raw);
    }
  }});
  let s=await steps(f,await start(shop?['history-window','memory-palace','rolling-summary']:['history-window']),
    shop?storeSteps:clockSteps(true));
  s=await f.send(await adopt(f,s),'听完答复。');
  const atSource=s.managed;
  for(let i=0;i<(shop?2:1);i++)s=await f.send(s,'继续交谈。');
  s=await f.send(s,orig.input);
  assert.equal(s.operation.status,'complete');
  const state=await f.host.store.read(s.id);
  assert.equal(state.turns.at(-1).raw,orig.raw);
  for(const key of ['events','stateRevision','rows','disclosure','dialogue','perspective'])
    assert.deepEqual(s.managed[key],atSource[key],key);
  assert.equal(row(s,'clock'),shop?'09:00':'16:10');
  const post=calls.findLast(c=>task(c)==='story');
  assert.equal(scene(post.body.messages).turn,shop?5:4);
  const g=await reopen();
  let fresh=await g.get(s.id);
  assert.deepEqual(fresh.managed,s.managed);
  const records=[orig.record];
  if(clarify){
    const decision=await g.propose(fresh,clarify.input);
    assert.equal(decision.status,'clarify');
    assert.equal(decision.reason,clarify.raw);
    records.push(clarify.record);
    fresh=await g.get(s.id);
    assert.equal(fresh.managed.review,null);
    assert.deepEqual(fresh.managed.events,s.managed.events);
    fresh=await steps(g,fresh,[['seal','note'],['deliver','note'],['open','note']]);
  }else fresh=await g.run(fresh,command('show','slip'));
  const evidence=await adopt(g,fresh);
  const actor=calls.findLast(c=>task(c)==='speaker').body.messages;
  assert.doesNotMatch(JSON.stringify(actor),/派不上用场|16:11|摆上架子|街坊玩家|物主已授权|15 \/ 30/);
  const knowledge=JSON.parse(actor[1].content);
  assert.equal(knowledge.known.length,3);
  assert.ok(knowledge.known.some(k=>k.source==='出示凭据'));
  assert.equal(replayed,shop?2:1);
  assert.equal(evidence.managed.stateRevision,atSource.stateRevision+(shop?3:1));
  const end=await g.send(evidence,'继续。');
  assert.equal(end.operation.status,'complete');
  assert.deepEqual(end.managed.rows.filter(r=>r.section==='assets'),atSource.rows.filter(r=>r.section==='assets'));
  return {records,afterReplay:s.managed.rows,adopted:atSource.dialogue.spoken[0].line,knowledge,
    stages:calls.map(c=>({task:task(c),hash:hash(c.body)}))};
}
