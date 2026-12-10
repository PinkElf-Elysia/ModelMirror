import {installTypeMoon,typeMoonOptions} from '../type-moon-card/integration.mjs';
import {speechService} from './speech.mjs';
import {installModernLife,modernLifeOptions} from '../modern-life-card/integration.mjs';
import {installAmericanHorror,americanHorrorOptions} from '../american-horror-card/integration.mjs';
import {installSlime,slimeOptions} from '../slime-card/integration.mjs';
import {installStarRail,starRailOptions} from '../star-rail-card/integration.mjs';
import {installDoupo,doupoOptions} from '../doupo-card/integration.mjs';
import {installGenshin,genshinOptions} from '../genshin-card/integration.mjs';
import {installCyberpunk,cyberpunkOptions} from '../cyberpunk-card/integration.mjs';
import {installOasis,oasisOptions} from '../oasis-card/integration.mjs';
import {installDaomu,daomuOptions} from '../daomu-card/integration.mjs';
import {installNaruto,narutoOptions} from '../naruto-card/integration.mjs';
import {installAiGirls,aiGirlsOptions} from '../ai-girls-card/integration.mjs';
import {installBlueFish,blueFishOptions} from '../blue-fish-card/integration.mjs';
import {configFetch,installCustomConfig} from '../plugins/custom-config/host.mjs';
// Linux container entrypoint. Keep the session-fingerprinted host files unchanged.
import {mkdir,open,lstat,link,unlink,readFile} from 'node:fs/promises';
import {spawnSync} from 'node:child_process';
import {join,resolve} from 'node:path';
import {fileURLToPath} from 'node:url';
import {canonical,sha} from '../plugins/catalog.mjs';

const stat = async path => lstat(path,{bigint:true}).catch(e=>{if(e.code!=='ENOENT')throw e;return null;});
export async function ownDirectory(directory){
  await mkdir(directory,{recursive:true});
  const fd=await open(directory,'r');
  const owner=join(directory,'owner.lock'), witness=join(directory,'container-owner.inode');
  try {
    const result=spawnSync('flock',['-n','3'],{stdio:['ignore','ignore','ignore',fd.fd]});
    if(result.status!==0)throw Error('PLUGIN_DIRECTORY_LOCK_UNAVAILABLE');
    const previous=await stat(witness),current=await stat(owner);
    if(current){
      // Only our hard link can prove the legacy marker belonged to a managed
      // process. flock excludes any live managed owner; PID and age cannot.
      if(!previous?.isFile()||!current.isFile()||previous.dev!==current.dev||previous.ino!==current.ino)
        throw Error('PLUGIN_STORE_OWNER_UNVERIFIED');
      await unlink(owner);
    }
    if(previous)await unlink(witness);
    return {fd, async remember(){await link(owner,witness);}};
  }catch(e){await fd.close();throw e;}
}

// A catalog refresh may change only the revision of the same controlled choice.
// Ask the original validator to check both bindings; never rewrite a session,
// a grant, its chosen revision for dispatch, or a provider receipt.
export function preserveCatalogRevision(store,current,policy){
  const original=store.status.bind(store);
  store.status=s=>{
    const result=original(s);
    if(result.code!=='RUNTIME_VERSION_MISMATCH')return result;
    const choices=s.runtime?.descriptor?.models;
    const saved=choices?.[0];
    if(choices?.length!==1||!policy.validChoice(saved)||saved.kind!=='controlled'||
       saved.model!==current.model||saved.selectionId!==current.selectionId||
       saved.selectionRevision===current.selectionRevision||
       canonical(saved.parameters)!==canonical(current.parameters))return result;
    const descriptor={...s.runtime.descriptor,models:[current]};
    const probe=original({...s,runtime:{...s.runtime,descriptor,hash:sha(canonical(descriptor))}});
    return probe.compatible?{compatible:true,code:null,hash:s.runtime.hash}:result;
  };
}

async function run(env){
  const directory=resolve(env.RPG_DATA_DIR||'/data');
  const lease=await ownDirectory(join(directory,'plugins'));
  const yes=k=>env[k]==='true',limit=Number(env.RPG_CALL_LIMIT_PER_CARD||1);
  const control={fetcher:configFetch,baseURL:env.RPG_CONTROL_URL,serviceToken:env.RPG_S2S_TOKEN,enabled:yes('RPG_ENABLED')};
  let key=env.OPENROUTER_API_KEY||'';
  if(!key&&env.RPG_CREDENTIAL_FILE){
    const line=(await readFile(env.RPG_CREDENTIAL_FILE,'utf8')).split(/\r?\n/).find(x=>/^OPENROUTER_API_KEY\s*=/.test(x));
    key=(line?.slice(line.indexOf('=')+1)||'').trim().replace(/^['"]|['"]$/g,'');
  }
  const {imageService}=await import('./illustrations.mjs');
  const {start,archiveChatOptions}=await import('./server.mjs');
  const archiveOptions=archiveChatOptions(env);
  for(const route of [archiveOptions.hallControl,archiveOptions.xingjianControl,...Object.values(archiveOptions.archiveControls)])if(route)route.fetcher=configFetch;
  const speech=yes('RPG_SPEECH_ENABLED')?speechService(env.RPG_CONTROL_URL||'http://server:8000/'):null;
  const {server,plugins,god,illustrations}=await start({...archiveOptions,ownArchiveDirectory:ownDirectory,directory,key,limit,fetcher:configFetch,enabled:yes('RPG_ENABLED'),port:Number(env.PORT||18420),
    host:env.RPG_BIND||'127.0.0.1',origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),
    speech,
    illustrationService:env.RPG_IMAGE_ENABLED==='false'?null:imageService(env.RPG_CONTROL_URL||'http://server:8000/'),
    transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',
    messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false',
    godCard:yes('RPG_GOD_CARD_ENABLED'),godBranches:yes('RPG_GOD_BRANCHES_ENABLED'),godPlugins:yes('RPG_GOD_PLUGINS_ENABLED'),
    historyWindow:yes('RPG_HISTORY_WINDOW_ENABLED'),rollingSummary:yes('RPG_ROLLING_SUMMARY_ENABLED'),memoryPalace:yes('RPG_MEMORY_PALACE_ENABLED'),
    autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',
    modelControl:yes('RPG_MODEL_SELECTION_ENABLED')?control:null,godControl:yes('RPG_GOD_REAL_ENABLED')?{...control,limit}:null,
    cultivationControl:yes('RPG_CULTIVATION_ENABLED')?{...control,enabled:true,limit:Number(env.RPG_CULTIVATION_CALL_LIMIT||0)}:null});
  const blueFishControl=blueFishOptions(env);if(blueFishControl)blueFishControl.fetcher=configFetch;
  installBlueFish(server,{directory,speech,control:blueFishControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  const aiGirlsControl=aiGirlsOptions(env);if(aiGirlsControl)aiGirlsControl.fetcher=configFetch;
  installAiGirls(server,{directory,speech,control:aiGirlsControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  const americanHorrorControl=americanHorrorOptions(env);if(americanHorrorControl)americanHorrorControl.fetcher=configFetch;
  const slimeControl=slimeOptions(env);if(slimeControl)slimeControl.fetcher=configFetch;
  const doupoControl=doupoOptions(env);if(doupoControl)doupoControl.fetcher=configFetch;
  const narutoControl=narutoOptions(env);if(narutoControl)narutoControl.fetcher=configFetch;
  installAmericanHorror(server,{directory,speech,control:americanHorrorControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  installSlime(server,{directory,speech,control:slimeControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  installDoupo(server,{directory,speech,illustrations,control:doupoControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  const daomuControl=daomuOptions(env);
  if(daomuControl)daomuControl.fetcher=configFetch;
  installDaomu(server,{directory,speech,control:daomuControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  installNaruto(server,{directory,speech,control:narutoControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  const modernLifeControl=modernLifeOptions(env);if(modernLifeControl)modernLifeControl.fetcher=configFetch;
  installModernLife(server,{directory,speech,control:modernLifeControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  const cyberpunkControl=cyberpunkOptions(env);
  if(cyberpunkControl)cyberpunkControl.fetcher=configFetch;
  installCyberpunk(server,{directory,speech,control:cyberpunkControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  const typeMoonControl=typeMoonOptions(env);if(typeMoonControl)typeMoonControl.fetcher=configFetch;
  installTypeMoon(server,{directory,speech,control:typeMoonControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  const starRailControl=starRailOptions(env);if(starRailControl)starRailControl.fetcher=configFetch;
  installStarRail(server,{directory,speech,control:starRailControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  const oasisControl=oasisOptions(env);
  if(oasisControl)oasisControl.fetcher=configFetch;
  installOasis(server,{directory,speech,control:oasisControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  const genshinControl=genshinOptions(env);
  if(genshinControl)genshinControl.fetcher=configFetch;
  installGenshin(server,{directory,speech,control:genshinControl,origins:(env.RPG_PUBLIC_ORIGINS||'').split(',').filter(Boolean),ownDirectory,autoSummaryV2:env.RPG_AUTO_SUMMARY_V2_ENABLED!=='false',transcript:env.RPG_TRANSCRIPT_ENABLED!=='false',messageTools:env.RPG_MESSAGE_TOOLS_ENABLED!=='false'});
  installCustomConfig(server,(env.RPG_PUBLIC_ORIGINS||('http://127.0.0.1:'+server.address().port)).split(',').filter(Boolean),directory);
  if(!plugins)throw Error('PLUGIN_HOST_UNAVAILABLE');
  await lease.remember();
  if(yes('RPG_GOD_REAL_ENABLED')){
    const {godRealPolicy,GOD_REAL_MODEL}=await import('../god-card/lib/real-profile.mjs');
    const active=(await god.control.catalog()).find(m=>m.available&&m.model===GOD_REAL_MODEL);
    if(active)preserveCatalogRevision(god,godRealPolicy.controlledChoice(active),godRealPolicy);
  }
  // Keep the kernel lease alive until process exit, including async close.
  process.once('exit',()=>void lease.fd);
  for(const signal of ['SIGTERM','SIGINT'])process.once(signal,()=>server.close());
}
if(process.argv[1]&&resolve(process.argv[1])===fileURLToPath(import.meta.url))
  run(process.env).catch(e=>{console.error('RPG container startup failed:',e.code||e.message);process.exit(1);});
