import test from 'node:test';
import assert from 'node:assert/strict';
import {randomUUID} from 'node:crypto';
import {mkdir, mkdtemp, readFile, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sha} from '../plugins/catalog.mjs';
import {start} from './server.mjs';

test('fixed published versions use the native chat, free opening, isolated grant and image pipeline', async t => {
  const root = await mkdtemp(join(tmpdir(), 'rpg-hall-chat-'));
  t.after(() => rm(root, {recursive:true, force:true}));
  const source = fileURLToPath(new URL('../story-hall/', import.meta.url));
  const manifest = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
  const base = manifest.entries.find(row => row.id === 'normal-c100');
  const raw = manifest.entries.find(row => row.id === 'raw-c100');
  const files = [base, ...base.mods, raw];
  for (const {config} of files) {
    await mkdir(dirname(join(root, config)), {recursive:true});
    await writeFile(join(root, config), await readFile(join(source, config)));
  }
  const reference = (key, item) => ({name:item.name, id:'work-' + sha('authoring-create:hall-' + sha(JSON.stringify([key,item.configSha256]))), versionId:'version-' + sha('test-' + item.id)});
  const normal = reference(base.id, base), original = reference(raw.id, raw);
  const mod = reference([base.id,base.mods[0].id], base.mods[0]);
  await writeFile(join(root, 'manifest.json'), JSON.stringify({...manifest, entries:[base,raw]}));
  await writeFile(join(root, 'published.json'), JSON.stringify({format:'modelmirror.rpg.hall/1',entries:[{...normal,mods:[mod]},{...original,mods:[]}]}));
  await writeFile(join(root, 'index.html'), '<html><title>Chat</title><script src="./assets/chat.js"></script></html>');
  let images = 0;
  const host = await start({port:0, directory:join(root,'state'), hallDirectory:root, cardDist:root, transcript:true, messageTools:true, autoSummaryV2:true,
    illustrationService:{catalog:async()=>({profiles:[{model_id:'test/image',options:{}}]}), generate:async job=>{
      images++;
      return {requested_model:job.model,actual_model:job.model,request_id:'test-receipt',images:[{media_type:'image/png',data_url:'data:image/png;base64,dGVzdA==',output_bytes:4}]};
    }}});
  t.after(async()=>{host.server.close(); await host.closed;});
  const origin='http://127.0.0.1:'+host.server.address().port;
  const url=(entry,path='')=>origin+'/rpg-app/hall/'+entry.id+'/'+entry.versionId+'/chat/'+path;
  const request=(entry,path,body)=>fetch(url(entry,'api/'+path),body===undefined?{}:{method:'POST',headers:{Origin:origin,'Content-Type':'application/json'},body:JSON.stringify(body)});
  async function api(entry,path,body){const r=await request(entry,path,body);const v=await r.json();assert(r.ok,path+' '+JSON.stringify(v));return v;}
  for(const ref of [normal,mod,original]){
    const html=await (await fetch(url(ref))).text();assert(html.includes(ref.name));
    assert(html.includes('/rpg-app/earth/assets/chat.js'));
    const inventory=await api(ref,'plugins');assert(inventory.plugins.some(p=>p.id==='rpg.illustrations'));
  }
  assert.equal((await fetch(url({...normal,versionId:mod.versionId}))).status,404);
  const session=await api(original,'sessions',{opening:''}), path='sessions/'+session.id;
  assert.equal(session.characterText,'');assert.equal(session.turns.length,0);
  const policy=await api(original,path+'/memory-palace');
  const story=await api(original,path+'/send',{operationId:randomUUID(),expectedSessionRevision:policy.sessionRevision,expectedMemoryRevision:policy.memoryRevision,expectedContextPolicyRevision:policy.effectivePolicy.revision,input:'我走进集市，向店主问好。'});
  assert.equal(story.turns.length,1,JSON.stringify(story.requests));assert.equal(images,0);
  const catalog=await api(original,'plugins'),plugin=catalog.plugins.find(p=>p.id==='rpg.illustrations');
  const signature={version:plugin.version,pluginId:plugin.id,artifactSha256:plugin.artifactSha256,manifestSha256:plugin.manifestSha256};
  await api(original,'plugins/'+plugin.id+'/install',{...signature,expectedRegistryRevision:catalog.revision,operationId:randomUUID()});
  const installed=await api(original,'plugins');
  await api(original,path+'/plugins/'+plugin.id+'/enable',{...signature,expectedRegistryRevision:installed.revision,operationId:randomUUID(),sessionId:session.id,expectedSessionRevision:story.revision,permissions:plugin.permissions});
  assert.equal((await api(original,path+'/illustrations/models')).profiles[0].model_id,'test/image');
  assert(!(await api(mod,'plugins')).plugins.find(p=>p.id===plugin.id).installed);
  assert(!(await request(mod,path)).ok);
  const job={operationId:randomUUID(),turn:story.turns[0].requestId,model:'test/image',prompt:'集市门前',options:{}};
  await api(original,path+'/illustrations/jobs',job);
  await api(original,path+'/illustrations/jobs',job);
  let jobs=[];
  for(let n=0;n<100;n++){jobs=await api(original,path+'/illustrations/jobs');if(jobs[0]?.state==='complete')break;await new Promise(r=>setTimeout(r,10));}
  assert.equal(jobs[0]?.state,'complete');assert.equal(images,1);
});
