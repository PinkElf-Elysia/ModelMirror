// Offline proof only. Usage: node transfer-evidence.mjs OUTPUT OLD_PROOF [GEMINI_R8]
// OLD_PROOF is a previously saved consent-evidence run. Optional historical
// provider replies are hashed and inspected locally, never dispatched or imported.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {hash} from '../../../agent-core/contracts.mjs';
import {nextCard,oldCard} from './transfer-cases.mjs';
import {transfer,source,hits} from './transfer-trial.mjs';
import {compare,controls,counterexample} from './transfer-checks.mjs';
import {restore,equivalent} from './transfer-registry.mjs';
import {tableTrials,inspectTurn} from './transfer-tables.mjs';

const [root,prior,saved]=process.argv.slice(2);
assert.ok(isAbsolute(root)&&isAbsolute(prior)&&(!saved||isAbsolute(saved)));
const dir=await mkdtemp(join(root,'transfer-proof-'));
console.log(dir);
const save=(name,x)=>writeFile(join(dir,name+'.json'),JSON.stringify(x,null,2)+'\n',{flag:'wx'});
const read=async(...parts)=>JSON.parse(await readFile(join(...parts),'utf8'));
const size=t=>({chars:Array.from(t).length,bytes:Buffer.byteLength(t)});
const measure=x=>size(x?JSON.stringify(x):'');
const marker='【宿主已核准的本轮资料】\n';
function stats(c,card){
  const {doc}=source(card);
  const other=source(card===nextCard?oldCard:nextCard).doc;
  assert.equal(c.sourceHash,card.sha);
  const {messages,tools}=c.body;
  const text=JSON.stringify(messages);
  assert.ok(!text.includes(other.sources.system));
  const head=messages[0].content;
  const ordinary=['action','continued','story'].includes(c.kind);
  assert.ok(ordinary||['speaker','memory','small'].includes(c.kind));
  assert.equal(head.includes(doc.sources.system),ordinary);
  const matches=hits(doc,head);
  assert.equal(new Set(matches).size,matches.length);
  const last=messages.findLastIndex(m=>m.role==='user');
  assert.ok(last>0);
  const cut=head.indexOf(marker);
  const book=matches.map(id=>doc.worldbook.entries.find(e=>e.id===id).body).join('');
  const payload=ordinary?doc.sources.system:'';
  const facts=cut<0?'':head.slice(cut);
  const extra=head.slice(0,head.length-facts.length).replace(payload,'');
  const rest=matches.reduce((s,id)=>s.replace(doc.worldbook.entries.find(e=>e.id===id).body,''),extra);
  assert.equal(head.length,payload.length+rest.length+facts.length+book.length);
  assert.equal(c.response.receipt.retries,0);
  return {kind:c.kind,ms:c.ms??c.elapsedMs,matches,body:measure(c.body),messages:measure(messages),
    original:size(payload),book:size(book),extra:size(rest),state:size(facts),
    history:size(messages.slice(1,last).map(m=>m.content).join('')),current:size(messages[last].content),
    tools:measure(tools),call:measure(messages.find(m=>m.tool_calls)?.tool_calls),
    result:size(messages.find(m=>m.role==='tool')?.content??''),
    output:c.response.message?.tool_calls?measure(c.response.message.tool_calls):size(c.response.raw)};
}

const rows=[], runs=[], old=[], channel=[];
for(const card of [oldCard,nextCard]){
  const {doc}=source(card);
  assert.equal(doc.sources.prefix+doc.sources.suffix,'');
  for(const pair of card.cases){
    const [preset,answer]=pair;
    let x;
    if(card===oldCard){
      x=await read(prior,preset+'.json');
      old.push(await restore(dir,prior,card,pair));
    }else{
      x=await transfer(dir,card,pair);
      runs.push(x);
      await save(preset,x);
      await restore(dir,dir,card,pair);
      channel.push(await equivalent(dir,card,pair));
    }
    for(const t of x.turns)assert.equal(inspectTurn(card,t).tables,null);
    const requests=x.calls.map(c=>stats(c,card));
    rows.push({preset,answer,requests,turns:x.turns.length,ms:x.elapsedMs??null,
      events:x.events.map(e=>e.label),headings:inspectTurn(card,x.turns[0]).titles,
      books:doc.worldbook.entries.filter(e=>e.enabled).length});
    console.log(preset,requests.length,'requests,',x.turns.length,'turns');
  }
}
const same=compare(runs);
const defaults=await controls(dir);
await save('unmanaged',defaults);
await save('reopened',old);
await save('channels',channel);

const checks=[];
for(const type of ['speaker','story','small','memory','combined']){
  const q=await counterexample(join(dir,type),type);
  await save(type,q);
  const {calls,turns,seen,events,...review}=q;
  checks.push({...review,events:events.length,seen:seen.flatMap(w=>w.known).length,
    requests:calls.map(c=>stats(c,nextCard))});
  console.log(type,JSON.stringify(q.start));
}
const historical=[];
if(saved){
  const hashes=await read(saved,'run-hashes.json');
  for(const slot of ['G1','G2','G3','G4']){
    const load=async file=>{
      const name=slot+'-'+file;
      const raw=await readFile(join(saved,'real-live-01',name),'utf8');
      assert.equal(hash(raw),hashes[name]);
      return raw;
    };
    const record=JSON.parse(await load('outcome.json'));
    const raw=await load('raw.txt');
    assert.equal(record.storedRaw,raw);
    assert.equal(record.turn.raw,raw);
    const r=inspectTurn(oldCard,record.turn);
    assert.equal(r.han,record.output.han);
    historical.push({slot,han:r.han,rawHash:hash(raw),tags:r.captionTags,
      widths:Object.fromEntries(Object.entries(r.tables).map(([id,t])=>[id,t.widths]))});
  }
}
const fixtures={};
for(const card of [oldCard,nextCard]){
  const samples=await tableTrials(join(dir,'static'),card);
  await save('static-'+card.id,samples);
  fixtures[card.id]=samples.map(x=>({tags:x.captionTags,tables:x.tables}));
}
const summary=runs.map(x=>({preset:x.preset,answer:x.answer,
  steps:x.steps,branches:x.branches,pair:x.recovery?.pair,
  texts:x.turns.map(t=>({input:t.input,body:t.raw.split('<details')[0].trim()}))}));
await save('review',{format:'consent-transfer/1',external:0,rows,same,checks,summary,historical,fixtures,
  reopened:old.map(x=>x.preset),equivalent:channel.map(x=>x.preset),off:defaults.off.id,unregistered:defaults.other.id});
console.log('Read-only proof ready. No live requests.');
