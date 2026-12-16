// A local acceptance host. The player uses the production authoring APIs and a fixed,
// offline response. No credentials or outbound model transport are configured.
import {resolve,join} from 'node:path';
import {readFile,unlink} from 'node:fs/promises';
import {fileURLToPath,pathToFileURL} from 'node:url';
import {createRequire} from 'node:module';
import {sha256} from './contracts.mjs';
import {OfflineModelControl} from './model-control.mjs';
import {JointFixtureProvider} from './joint-fixture.mjs';
import {start as startArchive} from '../studio/server.mjs';
import {startAuthoringServer} from './server.mjs';

const engine=process.argv.includes('--managed-engine');
if(engine&&process.argv.some(x=>x.startsWith('--managed')&&x!=='--managed-engine'))throw Error('Choose exactly one managed preview mode');
const agreement=process.argv.includes('--managed-consent');
if(agreement&&process.argv.some(x=>x.startsWith('--managed')&&x!=='--managed-consent'))throw Error('Choose exactly one managed preview mode');
const participant=process.argv.includes('--managed-participant');
if(participant&&process.argv.includes('--managed-evolution'))throw Error('Choose exactly one managed preview mode');
const evolution=participant||process.argv.includes('--managed-evolution');
if(evolution&&process.argv.includes('--managed-disclosure'))throw Error('Choose exactly one managed preview mode');
const disclosure=evolution||process.argv.includes('--managed-disclosure');
if(disclosure&&process.argv.includes('--managed-boundary'))throw Error('Choose exactly one managed preview mode');
const boundary=disclosure||process.argv.includes('--managed-boundary');
if(boundary&&process.argv.includes('--managed-dialogue'))throw Error('Choose exactly one managed preview mode');
const dialogue=boundary||process.argv.includes('--managed-dialogue');
if(dialogue&&process.argv.includes('--managed-trial'))throw Error('Choose exactly one managed preview mode');
const trial=engine||agreement||dialogue||process.argv.includes('--managed-trial');
if(trial&&process.argv.includes('--managed'))throw Error('Choose exactly one managed preview mode');
const [storagePath,catalogPath,sitePort='19253',playerPort='19254']=process.argv.slice(2).filter(value=>!['--recover','--managed','--managed-trial','--managed-dialogue','--managed-boundary','--managed-disclosure','--managed-evolution','--managed-participant','--managed-consent','--managed-engine'].includes(value));
if(!storagePath||!catalogPath)throw Error('Usage: node hall-offline.mjs data-root catalog.json [site-port player-port] [--managed | --managed-trial | --managed-dialogue | --managed-boundary | --managed-disclosure | --managed-evolution | --managed-participant | --managed-consent | --managed-engine]');
if ([sitePort,playerPort].some(value => !/^[1-9]\d{0,4}$/.test(value) || Number(value)>65535) || sitePort===playerPort) {
  throw Error('Select two different local ports between 1 and 65535');
}
const root=resolve(storagePath), catalog=resolve(catalogPath);
const client=fileURLToPath(new URL('../../../client/',import.meta.url));
const requireClient=createRequire(join(client,'package.json'));
const {createServer}=await import(pathToFileURL(requireClient.resolve('vite')).href);
const fixed=text=>({status:'completed',finishReason:'stop',text});
const control=new OfflineModelControl({catalogId:'hall-local-v2',models:['story','summary','memory'].map(purpose=>({
 selectionId:purpose,selectionRevision:sha256('hall-local-v2:'+purpose),modelId:'fixture/'+purpose,name:'离线固定回放 · '+purpose,
 available:true,contextLength:8000000,maxOutputTokens:16000,parameterPolicy:{kind:'editable',
 fields:{maxOutputTokens:{minimum:1,maximum:16000,defaultValue:4096,required:true,wireName:'max_tokens'}},exclusive:[]}
}))});
const recoverDeadOwner=process.argv.includes('--recover');
const provider=await JointFixtureProvider.open(join(root,'fixture'),{recoverDeadOwner,replies:{story:fixed('【离线固定回放】已收到本回合行动。'),summary:fixed('离线摘要'),compression:fixed('离线压缩'),memory:fixed('{"operations":[]}')}});
let player, frontend, archive;
async function closeArchive() {
  if (archive) { archive.server.close(); await archive.closed; }
}
try {
  const cardDist=fileURLToPath(new URL('../card-replica/dist/',import.meta.url));
  await readFile(join(cardDist,'index.html'));
  process.env.RPG_HALL_CHAT_ORIGIN='http://127.0.0.1:'+sitePort;
  process.env.RPG_HALL_CATALOG=catalog;
  process.env.RPG_HALL_MANAGED_OFFLINE=process.argv.includes('--managed')?'1':'0';
  archive=await startArchive({port:0,directory:join(root,'native-chat'),cardDist,
    hallControl:trial?(await import('../studio/managed/simulation.mjs')).simulatedControl({dialogue,boundary,disclosure,evolution,participant,agreement,engine}):null,
    hallDirectory:fileURLToPath(new URL('../story-hall/',import.meta.url)),hallPublishedCatalog:catalog,
    origins:[process.env.RPG_HALL_CHAT_ORIGIN,'http://localhost:'+sitePort],messageTools:true,transcript:true,autoSummaryV2:true});
  process.env.VITE_RPG_HALL_NATIVE_CHAT='1';
  player=await startAuthoringServer({directory:join(root,'works'),recoverDeadOwner,port:Number(playerPort),creatorExperience:true,
   modelSettings:{directory:join(root,'sessions'),control,provider},historySettings:{directory:join(root,'history')},
   jointSettings:{directory:join(root,'player-joint'),allowance:{id:'hall-local-play',limit:10000}},playbackSettings:{directory:join(root,'display')}});
  process.env.VITE_RPG_HALL_PORT=playerPort;
  process.env.VITE_RPG_HALL_OFFLINE='1';
  process.chdir(client);
  frontend=await createServer({root:client,configFile:join(client,'vite.config.ts'),server:{host:'127.0.0.1',port:Number(sitePort),strictPort:true,proxy:{'/rpg-app':{target:'http://127.0.0.1:'+archive.server.address().port}}},
   plugins:[{name:'isolated-hall',configureServer(server){
    server.middlewares.use('/api',(_req,res)=>{
     res.statusCode=503;res.setHeader('Content-Type','application/json');
     res.end(JSON.stringify({error:'Independent offline hall'}));
    });
    server.middlewares.use('/rpg-hall.json',async (_req,res)=>{
     try{const body=await readFile(catalog);res.setHeader('Content-Type','application/json; charset=utf-8');res.setHeader('Cache-Control','no-store');res.end(body);}
     catch{res.statusCode=503;res.end();}
    });
   }}]});
  await frontend.listen();
} catch (error) {
  try { await frontend?.close(); }
  finally { try { await player?.close(); } finally { try { await closeArchive(); } finally { await provider.close(); } } }
  throw error;
}
console.log('Offline hall http://127.0.0.1:'+sitePort+'/rpg — '+player.origin);
// An operator on Windows can request a graceful release of both store locks.
let stopping=false;
const stopFile=join(root,'hall-stop.request');
const timer=setInterval(async()=>{
 try{await unlink(stopFile);await stop();}catch(error){if(error.code!=='ENOENT')console.error(error.code);}
},1000);
async function stop(){if(stopping)return;stopping=true;clearInterval(timer);await frontend.close();await player.close();await closeArchive();await provider.close();}
for(const signal of ['SIGINT','SIGTERM'])process.once(signal,()=>stop().then(()=>process.exit(0)));
