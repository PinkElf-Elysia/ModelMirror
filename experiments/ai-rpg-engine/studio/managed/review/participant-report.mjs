// Render an immutable, filtered document. Never serve the capture directory.
import {readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import {createHash} from 'node:crypto';
import assert from 'node:assert/strict';

const [root,playerPort='19481',outputFile='acceptance.html']=process.argv.slice(2);
assert.match(outputFile,/^acceptance(?:-[a-z0-9]+)?\.html$/);
assert.ok(isAbsolute(root)&&/^[1-9]\d{3,4}$/.test(playerPort)&&Number(playerPort)<=65535);
const digest=v=>createHash('sha256').update(v).digest('hex');
const index=JSON.parse(await readFile(join(root,'index.json'),'utf8'));
const format='participant-evidence/1';
assert.equal(index.schema,format);
const ids=['one','two','three','four'].flatMap(k=>[k+'-fixed',k+'-task'])
  .concat(['legacy','missing','future','truncated','unknown','false-record','quotation','tower']);
assert.deepEqual(index.cases,ids);
const data={},raw=new Map();
for(const id of ids){
  const file=id+'.json',src=await readFile(join(root,file));
  const hash=digest(src);
  assert.equal(hash,index.files.find(x=>x.name===file).sha256);
  const capture=JSON.parse(src);
  raw.set(id,capture);
  assert.equal(capture.id,id);
  assert.equal(capture.realDispatches,0);
  assert.equal(capture.version,'participant-replay/1');
  const {inputs,steps,extra}=capture;
  const receipts=extra?.confirmation;
  const requests=inputs.map(({task,input,messages,output,response})=>({task,input,messages,output,
    tools:response?.message?.tool_calls?.map(x=>x.function.name)??[]}));
  for(const r of requests){
    assert.ok(Number.isSafeInteger(r.messages?.bytes)&&r.messages.bytes>0&&r.input.bytes>=r.messages.bytes);
    assert.ok(Number.isSafeInteger(r.messages?.characters)&&r.messages.characters>0&&r.input.characters>=r.messages.characters);
  }
  const checkpoints=steps.map(s=>{
    const {title,detail,time,turn,revision,total,decision,review,observed,actions,events}=s;
    const batch=inputs.slice(...s.requests);
    const preview=review?{label:review.label,changes:review.changes.map(x=>[x.label,x.from,x.to])}:null;
    const local=id.endsWith('-task')||id.endsWith('-fixed');
    const story=local?batch.findLast(c=>c.task==='普通叙事')?.response.raw.split('<details')[0].trim():null;
    const offer=actions.find(a=>a.actionId==='exchange');
    return {title,detail,time,turn,revision,total,decision,preview,observed,
      narration:story,reason:offer?.reason??null,events,requests:s.requests,branch:local&&extra.main!==s.session};
  });
  if(receipts)assert.deepEqual(receipts.first.receipt,receipts.second.receipt);
  data[id]={checkpoints,requests,digest:hash,rechecked:receipts?.second.replayed===true};
}
const q=raw.get('quotation').extra,t=raw.get('tower').extra;
const excerpt=(obj,line)=>{
  assert.ok(obj.raw.includes(line));
  return line;
};
const controls={
  quote:excerpt(q.shop,'刚才不是你刚把这两包东西从箱子里摆上架子，我问你怎么卖，你刚报了价么。'),
  old:JSON.parse(q.artist.raw).line,source:q.cited.text,
  spoken:JSON.parse(t.witness.raw).line,
  tower:excerpt(t.story,'我在这里等了整整二十分钟。寄修铺那边的事情，看来是拖了些工夫。'),
  claim:excerpt(t.story,'核对随身纸灯与下场登记凭条，不耗时'),
  fake:raw.get('false-record').extra
};
const linked=raw.get('one-task');
assert.equal(linked.extra.confirmation.first.receipt.participant,
  linked.ledgers[linked.extra.main].intents.at(-1).key);
for(const id of ['one','two','three','four']){
  const basis=mode=>{
    const c=raw.get(id+'-'+mode);
    return c.ledgers[c.extra.main].intents.map(d=>d.ticket.inputHash);
  };
  assert.deepEqual(basis('fixed'),basis('task'));
}
const content=JSON.stringify({data,controls,hash:digest(JSON.stringify(index))})
  .replaceAll('<','\\u003c').replaceAll('>','\\u003e').replaceAll('&','\\u0026');
const template=await readFile(new URL('./participant-report.html',import.meta.url),'utf8');
assert.equal(template.split('/*REVIEW_DATA*/').length,2);
const page=template.replace('/*REVIEW_DATA*/',()=>content).replace('PLAYER_PORT',playerPort);
assert.ok(!/requestId|proposalHash|inputHash|thought_signature|希望核对包装|确认包装完好就想买|selectionId|待用户输入/.test(page));
const out=join(root,outputFile);
await writeFile(out,page,{flag:'wx'});
console.log(out,digest(page),Buffer.byteLength(page));
