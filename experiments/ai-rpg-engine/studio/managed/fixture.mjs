// Test-only adapter around the published HTTP dispatcher. Uses a fresh private
// catalog and data root. The real card packages are verified by the library.
import {randomUUID} from 'node:crypto';
import {mkdir,readFile,writeFile} from 'node:fs/promises';
import {join} from 'node:path';
import {fileURLToPath} from 'node:url';
import {sha} from '../../plugins/catalog.mjs';
import {openPublishedArchiveHttp} from '../published-archive-http.mjs';

const source=fileURLToPath(new URL('../../story-hall/',import.meta.url));
const manifest=JSON.parse(await readFile(join(source,'manifest.json'),'utf8'));
const ref=(key,item)=>({name:item.name,id:'work-'+sha('authoring-create:hall-'+sha(JSON.stringify([key,item.configSha256]))),
  versionId:'version-'+sha('local-test:'+item.configSha256)});
const refs=items=>items.map(item=>({...ref(item.id,item),mods:(item.mods||[]).map(m=>ref([item.id,m.id],m))}));
const catalog={format:'modelmirror.rpg.hall/1',entries:refs(manifest.entries),retainedEntries:refs(manifest.retainedEntries??[])};

export async function openFixture(directory,n=51,enabled=true,installed=catalog,control=null) {
  await mkdir(directory,{recursive:true});
  const publishedCatalog=join(directory,'local-catalog.json');
  await writeFile(publishedCatalog,JSON.stringify(installed));
  const reference=catalog.entries[manifest.entries.findIndex(row=>row.id==='normal-c'+String(n).padStart(3,'0'))];
  const item=installed.entries.find(entry=>entry.id===reference.id);
  if(!item)throw Error('Fixture work not installed');
  const root='/rpg-app/hall/'+item.id+'/'+item.versionId+'/chat/api/';
  let internal,hall;
  const stories=[],tools=[];
  const old=process.env.RPG_HALL_MANAGED_OFFLINE;
  try {
    process.env.RPG_HALL_MANAGED_OFFLINE=enabled?'1':'0';
    hall=await openPublishedArchiveHttp({catalogDirectory:source,publishedCatalog,directory,control,
      features:{messageTools:true,transcript:true},autoSummaryV2:true,async openArchive(path,create){
        internal=await create(path);
        const adapter=internal.managed;
        if(adapter&&!adapter.channel) {
          const {reply,model}=adapter;
          adapter.reply=messages=>{
            const raw=reply(messages);
            if(raw)stories.push({messages,raw});
            return raw;
          };
          adapter.model=async request=>{
            const result=await model(request);
            tools.push({request,result});
            return result;
          };
        }
        return {...internal,close:()=>internal.plugins.close()};
      }});
  } finally {
    if(old===undefined)delete process.env.RPG_HALL_MANAGED_OFFLINE;
    else process.env.RPG_HALL_MANAGED_OFFLINE=old;
  }
  async function api(path,data) {
    const req={method:data===undefined?'GET':'POST',url:root+path};
    const match=hall.match(req.url.split('?')[0]);
    let payload;
    await hall.handle(match,{req,data,send(status,out){
      if(status>=400)throw Error(out.error);
      payload=out;
    }});
    return payload;
  }
  const get=id=>api('sessions/'+id);
  const create=()=>api('sessions',{opening:''});
  async function provision(s,index=0) {
    const {id:preset,hash:bindingHash}=s.managed.options[index];
    await act(s,'enable',{preset,bindingHash});
    return get(s.id);
  }
  function envelope(s,body) {
    return {expectedSessionRevision:s.revision,expectedStateRevision:s.managed?.stateRevision??0,
      operationId:randomUUID(),...body};
  }
  const act=(s,kind,body)=>api('sessions/'+s.id+'/managed/'+kind,envelope(s,body));
  const propose=(s,action)=>act(s,'propose',typeof action==='string'?{input:action}:{action});
  const respond=(s,kind='confirm',extra={})=>act(s,kind,{proposalId:s.managed.review.proposalId,
    proposalHash:s.managed.review.proposalHash,...extra});
  async function run(s,action) {
    const a=await propose(s,action);
    if(a.status!=='review')throw Error('No review: '+JSON.stringify(a));
    const r=await respond(await get(s.id));
    if(!r.receipt)throw Error('No receipt');
    return get(s.id);
  }
  async function send(s,input,operationId=randomUUID()) {
    const base='sessions/'+s.id+'/';
    const m=await api(base+'memory-palace');
    await api(base+'send',{operationId,expectedSessionRevision:s.revision,expectedMemoryRevision:m.memoryRevision,
      expectedContextPolicyRevision:m.effectivePolicy.revision,input});
    await internal.store.memoryTasks.wait(s.id);
    const result=await get(s.id);
    return {...result,operation:result.requests[operationId]};
  }
  async function enablePlugin(s,pluginId) {
    const catalog=await api('plugins'), p=catalog.plugins.find(x=>x.id===pluginId);
    const signature={version:p.version,pluginId,artifactSha256:p.artifactSha256,manifestSha256:p.manifestSha256};
    if(!p.installed)await api('plugins/'+pluginId+'/install',{...signature,expectedRegistryRevision:catalog.revision,operationId:randomUUID()});
    return api('sessions/'+s.id+'/plugins/'+pluginId+'/enable',{...signature,expectedRegistryRevision:(await api('plugins')).revision,
      operationId:randomUUID(),sessionId:s.id,expectedSessionRevision:s.revision,permissions:p.permissions});
  }
  return {api,get,create,provision,act,propose,run,respond,send,enablePlugin,tools,stories,close:()=>hall.close(),
    get host(){return internal;},cardId:hall.match(root).record.cardId};
}
export const row=(s,key)=>s.managed.rows.find(x=>x.key===key).value;
export const command=(actionId,targetId)=>({actionId,targetId});
export const scene=messages=>JSON.parse(messages[0].content.split('【宿主已核准的本轮资料】\n')[1].split('\n')[0]);
