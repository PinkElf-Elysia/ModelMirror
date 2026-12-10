import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile,mkdtemp,readdir} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {canonical,sha} from '../plugins/catalog.mjs';
import {createPublishedArchiveCard} from './published-archive-card.mjs';
import {createPublishedArchiveHost,createPublishedIllustrationProvider} from './published-archive-host.mjs';
import {createModelPolicy} from './card-model-policy.mjs';
const parameters={temperature:0.7,top_p:0.8,max_tokens:16384};
const models=['google/gemini-3.8-flash','google/gemini-4-argon'].map((model,i)=>({model,name:model,available:true,parameters,selectionId:'source-'+i,selectionRevision:'v2026'}));
async function card(file,n) {
  const pack=JSON.parse(await readFile(new URL('../story-hall/'+file,import.meta.url),'utf8')),workId='work-'+String(n).repeat(64),versionId='version-'+String(n+1).repeat(64);
  return createPublishedArchiveCard({cardId:'hall-'+sha(workId+'/'+versionId).slice(0,48),workId,versionId,document:(pack.configuration||pack).document});
}
function fixture(directory,limit=3) {
  const wires=[];
  const control={publishedDispatchDirectory:join(directory,'shared-dispatches'),enabled:true,limit,baseURL:'http://127.0.0.1:1/',serviceToken:'synthetic-published-host-not-a-credential',
    async fetcher(_url, options){
      if(options.method==='GET')return Response.json({models});
      const b=JSON.parse(options.body),model=models.find(m=>m.selectionId===b.selectionId).model;
      wires.push(b);const raw='演示回包。',sse='data: '+JSON.stringify({choices:[{delta:{content:raw},finish_reason:'stop'}]})+'\n\ndata: [DONE]\n\n';
      return Response.json({raw,sse,receipt:{gateway:'rpg_scoped',sessionId:b.sessionId,requestId:b.requestId,selectionId:b.selectionId,selectionRevision:b.selectionRevision,requestedModel:model,actualModel:model,parameters:b.parameters,status:'complete',error:null,dispatched:true,retries:0,requestHash:sha(canonical(b)),rawHash:sha(raw),sseHash:sha(sse)}});
    }};
  return {control,wires};
}
const features={messageTools:true,transcript:true,illustrations:true,speech:true};
async function handle(host,route,body) {
  let result;await host.handle({route,method:body?'POST':'GET',query:new URLSearchParams(),data:body||{},plugins:host.plugins,send:(status,data)=>{assert(status<400,JSON.stringify(data));result=data;}});
  return result;
}
async function send(host,id,input) {
  const m=await handle(host,'api/sessions/'+id+'/memory-palace');
  const intent={operationId:randomUUID(),expectedSessionRevision:m.sessionRevision,expectedMemoryRevision:m.memoryRevision,expectedContextPolicyRevision:m.effectivePolicy.revision,input};
  return {intent,data:await handle(host,'api/sessions/'+id+'/send',intent)};
}
test('published work uses old HTTP, real transport contract, shared budget and exact plugin grants',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'hall-host-')), {control,wires}=fixture(directory,2);
  const one=await card('normal/normal-c009.json',1),two=await card('raw/raw-c034.json',2);
  const open=(c)=>createPublishedArchiveHost(join(directory,c.cardId),control,{card:c,pluginFeatures:features});
  const h1=await open(one),h2=await open(two);t.after(async()=>{await h1.plugins.close();await h2.plugins.close();});
  assert.equal(wires.length,0);
  const catalog=await h1.plugins.catalog();assert.equal(catalog.plugins.length,10);
  const s=await h1.store.create({opening:''}),other=await h2.store.create({opening:''});
  assert.equal(s.characterText,'');assert.equal(h1.store.status(s).compatible,true);assert.equal(h2.store.status(s).compatible,false);
  await assert.rejects(h2.store.read(s.id));
  const selector=catalog.plugins.find(p=>p.id==='rpg.model-selector');
  const binding={pluginId:selector.id,version:selector.version,artifactSha256:selector.artifactSha256,manifestSha256:selector.manifestSha256};
  await assert.rejects(handle(h1,'api/sessions/'+s.id+'/model-selection',{operationId:randomUUID(),expectedSessionRevision:s.revision,selectionRevision:s.modelState.revision,selectionId:models[1].selectionId,catalogRevision:models[1].selectionRevision}));
  await h1.plugins.change('install',{...binding,operationId:randomUUID(),expectedRegistryRevision:catalog.revision});
  await handle(h1,'api/sessions/'+s.id+'/plugins/rpg.model-selector/enable',{...binding,operationId:randomUUID(),expectedRegistryRevision:(await h1.plugins.catalog()).revision,sessionId:s.id,expectedSessionRevision:s.revision,permissions:selector.permissions});
  const selected=await handle(h1,'api/sessions/'+s.id+'/model-catalog');assert.deepEqual(selected.models.map(x=>x.model),models.map(x=>x.model));
  await handle(h1,'api/sessions/'+s.id+'/model-selection',{operationId:randomUUID(),expectedSessionRevision:s.revision,selectionRevision:s.modelState.revision,selectionId:models[1].selectionId,catalogRevision:models[1].selectionRevision});
  assert.equal(wires.length,0);
  const played=await send(h1,s.id,'灰场的归名牌在哪里？');assert.equal(played.data.operation.status,'complete');assert.equal(wires[0].selectionId,models[1].selectionId);assert.deepEqual(wires[0].messages,one.assemble({history:[]},'灰场的归名牌在哪里？').messages);
  await handle(h1,'api/sessions/'+s.id+'/send',played.intent);assert.equal(wires.length,1);
  await send(h2,other.id,'我想先看本地的档案。');assert.equal(wires.length,2);assert.equal(wires[1].messages[0].content,two.system);
  assert.notEqual((await send(h2,other.id,'多发一轮')).data.operation.status,'complete');assert.equal(wires.length,2);
  const entries=await readdir(join(control.publishedDispatchDirectory,'published'));assert.equal(entries.filter(n=>/^slot-\d+$/.test(n)).length,2);
  for(const [i,c] of [one,two].entries()){const r=JSON.parse(await readFile(join(control.publishedDispatchDirectory,'published','slot-'+(i+1),'result.json'),'utf8'));assert.equal(r.card,c.cardId);}
});

test('illustration rewrite charges a distinct sublimit plus the shared published story allowance',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'hall-images-')), {control,wires}=fixture(dir,2);
  const c=await card('normal/normal-c009.json',1),b=await card('raw/raw-c034.json',2);
  const writer=await createPublishedIllustrationProvider({cardId:c.cardId,control,rewriteControl:{...control,model:models[0].model,limit:1},modelPolicy:createModelPolicy({cardId:c.cardId,parametersFor:()=>parameters})});
  const h=await createPublishedArchiveHost(join(dir,b.cardId),control,{card:b});t.after(()=>h.plugins.close());
  const user=await h.store.create({opening:''});
  const select=(await writer.catalog())[0];const data={sessionId:randomUUID(),requestId:randomUUID(),selection:select,messages:[{role:'system',content:'画面'}, {role:'user',content:'钟楼'}],beforeDispatch:start=>({response:start()})};
  assert.equal((await writer.status()).remaining,1);await writer.generate(c.cardId,data);assert.equal(wires.length,1);
  assert.equal((await writer.status()).remaining,0);
  await assert.rejects(writer.generate(c.cardId,{...data,requestId:randomUUID()}));assert.equal(wires.length,1);
  await send(h,user.id,'自由开局。');assert.equal(wires.length,2);
  assert.notEqual((await send(h,user.id,'额度已用尽。')).data.operation.status,'complete');assert.equal(wires.length,2);
});
test('simultaneous versions share one last slot, retain receipts on restart and never repeat a send',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'hall-concurrent-')), {control,wires}=fixture(dir,1);
  const cards=await Promise.all([card('normal/normal-c009.json',1),card('raw/raw-c034.json',2)]);
  const open=c=>createPublishedArchiveHost(join(dir,c.cardId),control,{card:c});
  const hosts=await Promise.all(cards.map(open));
  const sessions=await Promise.all(hosts.map(h=>h.store.create({opening:''})));
  const rows=await Promise.all(hosts.map((h,i)=>send(h,sessions[i].id,'我想先自由开场。')));
  assert.equal(wires.length,1);
  const winner=rows.findIndex(r=>r.data.operation.status==='complete');assert(winner>=0);
  assert.notEqual(rows[1-winner].data.operation.status,'complete');
  await Promise.all(hosts.map(h=>h.plugins.close()));
  const h=await open(cards[winner]);t.after(()=>h.plugins.close());
  const s=await h.store.read(sessions[winner].id);assert.equal(h.store.status(s).compatible,true);
  assert.equal(s.turns.length,1);await handle(h,'api/sessions/'+s.id+'/send',rows[winner].intent);
  assert.equal(wires.length,1);
});

test('all long raw originals use the bounded published wire without dropping source text; the default route is never called',async t=>{
  const directory=await mkdtemp(join(tmpdir(),'hall-long-originals-'));
  const {control,wires}=fixture(directory,40);
  const {createControlledProvider}=await import('./published-controlled-provider.mjs');
  const root=new URL('../story-hall/',import.meta.url);
  const manifest=JSON.parse(await readFile(new URL('manifest.json',root),'utf8'));
  let count=0,maximum=0;
  for(const row of manifest.entries.filter(e=>e.category==='no-frontend')){
    const pack=JSON.parse(await readFile(new URL(row.config,root),'utf8')),doc=(pack.configuration||pack).document;
    if(Buffer.byteLength(JSON.stringify(doc.sources.system))<=1048576)continue;
    const workId='work-'+sha(row.id),versionId='version-'+row.configSha256;
    const id='hall-'+sha(workId+'/'+versionId).slice(0,48);
    const c=createPublishedArchiveCard({cardId:id,workId,versionId,document:doc});
    const fetcher=async(url,opts)=>{assert.equal(new URL(url).searchParams.get('profile'),'published-hall-v1');assert.equal(opts.headers['X-Rpg-Published-Card'],id);return control.fetcher(url,opts);};
    const p=await createControlledProvider({...control,fetcher,directory,cardId:id,parameterProfile:'published-hall-v1',modelPolicy:createModelPolicy({cardId:id,parametersFor:()=>parameters})});
    const messages=c.assemble({history:[]},'由我决定第一步。').messages;
    const args={sessionId:randomUUID(),requestId:randomUUID(),selection:models[0],messages};
    await p.generate(id,args);
    assert.equal(wires.at(-1).messages[0].content,doc.sources.system);
    maximum=Math.max(maximum,Buffer.byteLength(JSON.stringify(wires.at(-1))));count++;
    if(count===1){
      await assert.rejects(p.generate(id,{...args,requestId:randomUUID(),messages:[{role:'system',content:'x'.repeat(4*1024*1024)},messages[1]]}),{code:'PUBLISHED_REQUEST_TOO_LARGE'});
      assert.equal(wires.length,1);
    }
  }
  assert.equal(count,31);assert.equal(wires.length,31);assert(maximum>2*1024*1024 && maximum<4*1024*1024);
  t.diagnostic('31 intact raw originals; largest fixture request '+maximum+' bytes');
});
test('player receives model capacity before a work or gateway reservation',async t=>{
  const dir=await mkdtemp(join(tmpdir(),'hall-preflight-')),{control,wires}=fixture(dir,2),original=control.fetcher;
  control.fetcher=(url,opts)=>opts.method==='GET'?Response.json({models:models.map(m=>({...m,contextLength:40000}))}):original(url,opts);
  const c=await card('raw/raw-c100.json',1),h=await createPublishedArchiveHost(join(dir,c.cardId),control,{card:c});
  t.after(()=>h.plugins.close());const s=await h.store.create({opening:''}),m=await handle(h,'api/sessions/'+s.id+'/memory-palace');
  const data={operationId:randomUUID(),expectedSessionRevision:m.sessionRevision,expectedMemoryRevision:m.memoryRevision,expectedContextPolicyRevision:m.effectivePolicy.revision,input:'我来看看集市。'};
  let result;await h.handle({method:'POST',route:'api/sessions/'+s.id+'/send',data,plugins:h.plugins,query:new URLSearchParams(),send:(status,body)=>{result={status,body};}});
  assert.equal(result.status,409);assert.equal(result.body.error,'PUBLISHED_CONTEXT_CAPACITY_EXCEEDED');
  const expected=c.assemble({history:[]},data.input).messages.reduce((v,x)=>v+Buffer.byteLength(x.content)+32,256)+parameters.max_tokens;
  assert.equal(result.body.capacity.required,expected);assert.equal(result.body.capacity.contextLength,40000);assert.equal(wires.length,0);
  assert.equal((await readdir(join(control.publishedDispatchDirectory,'published'))).filter(n=>/^slot-\d+$/.test(n)).length,0);
});
