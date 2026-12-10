import test from 'node:test';
import {get} from 'node:http';
import assert from 'node:assert/strict';
import {mkdtemp,mkdir,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {startAuthoringServer} from './server.mjs';
import {blankDocument} from './contracts.mjs';
const root=fileURLToPath(new URL('../.rpg04-work/published-player-tests/',import.meta.url));await mkdir(root,{recursive:true});
test('published player reads a pinned version, redirects old links and never creates sessions',async t=>{
 const host=await startAuthoringServer({directory:await mkdtemp(join(root,'case-')),creatorExperience:true});t.after(()=>host.close());
 const api=async(path,body)=>{const r=await fetch(host.origin+'/rpg-app/api/authoring'+path,body?{method:'POST',headers:{Origin:host.origin,'X-Authoring-Request':'1','Content-Type':'application/json'},body:JSON.stringify(body)}:{});assert.equal(r.status,200);return r.json();};
 const document=blankDocument();document.metadata.name='独立游玩';document.metadata.audience='female';document.sources.system='固定设定';
 const w=await api('/works',{operationId:'create',expectedRevision:null,document});
 const v=await api('/works/'+w.workId+'/publish',{operationId:'publish',expectedRevision:0});
 const search='?work='+w.workId+'&version='+v.result.versionId+'&library='+encodeURIComponent('http://localhost:5173/rpg');
 const old=await fetch(host.origin+'/'+search,{redirect:'manual'});assert.equal(old.status,302);assert.equal(old.headers.get('location'),'/play'+search);
 const before=await api('/works/'+w.workId);
 const r=await new Promise((resolve,reject)=>get(host.origin+'/play'+search,{headers:{'Sec-Fetch-Site':'cross-site','Sec-Fetch-Mode':'navigate','Sec-Fetch-Dest':'document',Referer:'http://localhost:5173/rpg'}},res=>{let body='';res.setEncoding('utf8');res.on('data',chunk=>body+=chunk);res.on('end',()=>resolve({status:res.statusCode,text:async()=>body,headers:res.headers}));}).on('error',reject));assert.equal(r.status,200);
 const html=await r.text();assert.match(html,/data-player="true"/);assert.match(html,/published-player.css/);assert.match(html,/player-chat-workspace.css/);assert.match(html,/published-chat.css/);assert.match(r.headers['content-security-policy'],/frame-src http:\/\/127.0.0.1/);
 for(const file of ['published-player.css','published-player.mjs','published-chat.mjs','published-chat.css','player-chat-workspace.css','joint-client.mjs','session-selection.mjs'])assert.equal((await fetch(host.origin+'/'+file)).status,200);
 assert.deepEqual(await api('/works/'+w.workId),before);assert.equal((await api('/state')).runtimeReady,false);
 document.metadata.name='未发布修改';await api('/works/'+w.workId+'/save',{operationId:'save',expectedRevision:before.revision,document});
 const frozen=await api('/works/'+w.workId+'/published?version='+v.result.versionId);assert.equal(frozen.draft.metadata.name,'独立游玩');
 assert.equal((await fetch(host.origin+'/play')).status,422);
 assert.equal((await fetch(host.origin+'/play'+search,{headers:{Origin:'https://outside.example'}})).status,403);
 assert.equal((await fetch(host.origin+'/play'+search+'&extra=1')).status,422);
 assert.equal((await fetch(host.origin+'/play'+search.replace(v.result.versionId,'version-'+'0'.repeat(64)))).status,404);
});
test('only a pinned hall version transfers its opening to the trusted chat origin',async t=>{
 const directory=await mkdtemp(join(root,'hall-'));
 const prepare=await startAuthoringServer({directory,creatorExperience:true});
 const post=async(path,body)=>{
  const r=await fetch(prepare.origin+'/rpg-app/api/authoring'+path,{method:'POST',headers:{Origin:prepare.origin,'X-Authoring-Request':'1','Content-Type':'application/json'},body:JSON.stringify(body)});
  assert.equal(r.status,200);return r.json();
 };
 let work,version,other;
 try{
  const document=blankDocument();document.metadata.name='同名世界';document.metadata.audience='female';document.sources.system='世界规则';
  work=(await post('/works',{operationId:'first',expectedRevision:null,document})).workId;
  version=(await post('/works/'+work+'/publish',{operationId:'publish',expectedRevision:0})).result.versionId;
  const revision=(await (await fetch(prepare.origin+'/rpg-app/api/authoring/works/'+work)).json()).revision;
  document.sources.system+='第二版';
  const changed=await post('/works/'+work+'/save',{operationId:'save',expectedRevision:revision,document});
  other=(await post('/works/'+work+'/publish',{operationId:'publish-2',expectedRevision:changed.revision})).result.versionId;
 }finally{await prepare.close();}
 const catalog=join(directory,'rpg-hall.json');
 await writeFile(catalog,JSON.stringify({format:'modelmirror.rpg.hall/1',entries:[{id:work,versionId:version,mods:[]}]}));
 const beforeOrigin=process.env.RPG_HALL_CHAT_ORIGIN,beforeCatalog=process.env.RPG_HALL_CATALOG;
 let host;
 try{
  process.env.RPG_HALL_CHAT_ORIGIN='http://127.0.0.1:5173';process.env.RPG_HALL_CATALOG=catalog;
  host=await startAuthoringServer({directory,creatorExperience:true});
 }finally{
  if(beforeOrigin===undefined)delete process.env.RPG_HALL_CHAT_ORIGIN;else process.env.RPG_HALL_CHAT_ORIGIN=beforeOrigin;
  if(beforeCatalog===undefined)delete process.env.RPG_HALL_CATALOG;else process.env.RPG_HALL_CATALOG=beforeCatalog;
 }
 t.after(()=>host.close());
 const page=async(v,library)=>(await fetch(host.origin+'/play?'+new URLSearchParams({work,version:v,library}))).text();
 assert.match(await page(version,'http://localhost:5173/rpg'),/data-hall-chat="http:\/\/localhost:5173\/rpg\/hall\//);
 assert.match(await page(version,'http://localhost:9000/rpg'),/data-hall-chat="http:\/\/127.0.0.1:5173\/rpg\/hall\//);
 assert.doesNotMatch(await page(other,'http://localhost:5173/rpg'),/data-hall-chat=/);
});
test('standalone player stays unavailable when creator experience is disabled',async t=>{
 const host=await startAuthoringServer({directory:await mkdtemp(join(root,'off-'))});t.after(()=>host.close());assert.equal((await fetch(host.origin+'/play')).status,404);
});
