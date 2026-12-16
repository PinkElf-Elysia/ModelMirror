// Run only in a new private evidence subdirectory. The ordinary control
// uses the actual published archive without a managed adapter. No real keys.
import assert from 'node:assert/strict';
import {mkdtemp,readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {hash} from '../../../agent-core/contracts.mjs';
import {openFixture} from '../fixture.mjs';
import {directCards} from '../consent/catalog.mjs';
import {headers,walk} from './agreement-paths.mjs';
import {misleading} from './consent-negative.mjs';

const root=process.argv[2];
assert.ok(root&&isAbsolute(root));
const dir=await mkdtemp(join(root,'consent-proof-'));
console.log('Local proof',dir);
const save=(file,data)=>writeFile(join(dir,file+'.json'),JSON.stringify(data,null,2)+'\n',{flag:'wx'});
const pack=directCards()[0],source=await readFile(new URL('../../../story-hall/normal/normal-c145.json',import.meta.url),'utf8');
assert.equal(hash(source),pack.sha);
const {sources,worldbook}=JSON.parse(source).configuration.document;
const measure=s=>({chars:Array.from(s).length,bytes:Buffer.byteLength(s)});
const json=x=>measure(JSON.stringify(x));
const marker='【宿主已核准的本轮资料】\n';
const hits=s=>worldbook.entries.flatMap(e=>Array(s.split(e.body).length-1).fill(e.id));
function inspect(c){
  const {messages,tools}=c.body;
  const head=messages[0].content,parts=head.split(marker);
  const cardText=head.includes(sources.system);
  let extra=parts[0].replace(sources.system,'');
  const matched=hits(extra);
  let book='';
  for(const id of matched){
    const body=worldbook.entries.find(e=>e.id===id).body;
    extra=extra.replace(body,'');book+=body;
  }
  const last=messages.findLastIndex(m=>m.role==='user');
  const read=messages.slice(last+1).find(m=>m.role==='tool');
  const opening=messages[last].content;
  const out=c.response.message?.tool_calls;
  return {kind:c.kind,whole:json(c.body),messages:json(messages),system:measure(head),cardText,
    original:measure(cardText?sources.system:''),matched,book:measure(book),
    assembled:measure(extra+(parts.length>1?marker:'')),facts:measure(parts.slice(1).join(marker)),
    history:measure(messages.slice(1,last).map(m=>m.content).join('')),player:measure(opening),
    tools:tools?json(tools):measure(''),query:read?measure(read.content):measure(''),
    reply:out?json(out):measure(c.response.raw),elapsedMs:c.elapsedMs};
}
const control=await openFixture(join(dir,'control'),145,false);
let base;
try{
  const s=await control.create();
  assert.equal(s.managed,undefined);
  const q=await control.send(s,pack.opening);
  const data=await control.host.store.read(s.id);
  const task=Object.values(data.memoryTasks.operations)[0].tasks[0];
  assert.equal(q.operation.status,'complete');assert.equal(q.managed,undefined);
  await assert.rejects(control.act(q,'enable',{}),/MANAGED_DISABLED/);
  const {messages}=task;
  assert.ok(messages[0].content.includes(sources.system)&&!messages[0].content.includes(marker));
  assert.equal(messages.at(-1).content,pack.opening);
  base={input:pack.opening,raw:q.turns[0].raw,html:q.turns[0].html,matched:hits(messages[0].content),
    system:measure(messages[0].content),messages:json(messages),hash:hash(messages),executable:false};
  await save('ordinary',{base,messages,requests:q.requests});
}finally{await control.close();}
const paths=[];
for(const p of pack.presets){
  const answer=p.rules.participant.answer;
  const data=await walk(dir,p.id,answer);
  const calls=data.calls.map(inspect);
  const stories=calls.filter(c=>c.kind==='story');
  const original=pack.scenes.get(p.rules.id).d;
  const turn=data.calls.find(c=>c.kind==='story').body.messages;
  assert.equal(turn.at(-1).content,p.opening);
  if(p.opening===base.input){
    assert.deepEqual(stories[0].matched,base.matched);
    assert.deepEqual(base.matched,['entry-1-1','entry-10-1']);
  }
  assert.deepEqual(stories[1].matched,[]);
  assert.ok(stories.every(x=>x.cardText));
  assert.ok(calls.filter(c=>c.kind==='speaker').every(c=>!c.cardText));
  for(const [i,c] of calls.entries()){
    assert.equal(new Set(c.matched).size,c.matched.length);
    if(c.kind==='continued'){
      assert.equal(calls[i-1].kind,'action');
      assert.deepEqual(data.calls[i].body.messages.slice(0,2),data.calls[i-1].body.messages);
    }
  }
  const last=data.timeline.at(-1);
  const restricted=last.events.filter(e=>e.decision).length;
  const alternative=last.events.filter(e=>e.action===original.steps.other.label).length;
  assert.equal(restricted,Number(answer==='accept'));
  assert.equal(alternative,Number(answer==='decline'));
  const panelChecks=data.turns.map(t=>({original:headers(t.raw),shown:headers(t.html)}));
  assert.ok(panelChecks.every(c=>c.original.length===9&&c.shown.length===9));
  await save(p.id,data);
  const details={id:p.id,scene:p.rules.id,label:data.label,answer,restricted,alternative,calls,panelChecks,
    actor:original.actor.name,scope:original.scope,person:last.person,seen:last.observers,
    events:last.events,forks:data.forks,spoken:data.spoken,timeline:data.timeline,
    turns:data.turns.map(t=>({input:t.input,raw:t.raw,html:t.html})),binding:data.binding};
  paths.push(details);
  console.log(p.id,answer,'events',last.events.length,'protected',restricted,'alternate',alternative,'requests',calls.length);
}
const counter=await misleading(join(dir,'negative'));
const trace=counter.calls.map(c=>({kind:c.kind,leaks:counter.proof.filter(p=>JSON.stringify(c.body.messages).includes(p))}));
const negative={trace,proof:counter.proof,decision:counter.decision,observed:counter.observed,forced:counter.forced,
  actions:counter.events,proposal:counter.proposal};
await save('negative',counter);
await save('review',{base,source:pack.sha,original:measure(sources.system),prefix:measure(sources.prefix),suffix:measure(sources.suffix),
  card:pack.id,panels:pack.panels.map(p=>p[0]),paths,negative});
console.log('No external requests. Evidence ready.');
