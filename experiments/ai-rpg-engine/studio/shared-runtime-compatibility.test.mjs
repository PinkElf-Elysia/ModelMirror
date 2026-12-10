import {beforeTranscriptImport} from './generation-deadline-compat.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {setupHash,earthRuntime,runtimeStatus} from './runtime-binding.mjs';
import {memoryRuntime,memoryRuntimeStatus} from './memory-runtime.mjs';
import {createGodRealProfile} from '../god-card/lib/real-profile.mjs';
import {preserveOutputEditRuntime} from './output-edit-compatibility.mjs';
import {canonical,sha} from '../plugins/catalog.mjs';
const {runtimes}=JSON.parse(await readFile(new URL('./shared-runtime-fixtures.json',import.meta.url)));

for(const fixture of runtimes)test(`shared ${fixture.cardId} format ${fixture.format} ${fixture.hash.slice(0,12)} restores without rewriting or relaxing bindings`,async()=>{
 const session={cardId:fixture.cardId,mode:fixture.mode,characterText:'离线兼容验收角色',world:null,params:{}};
 session.runtime={format:fixture.format,hash:fixture.hash,descriptor:structuredClone(fixture.descriptor),setupHash:setupHash(session)};
 assert.equal(sha(canonical(session.runtime.descriptor)),fixture.hash);
 const original=fixture.cardId==='earth'?(fixture.format===1?s=>runtimeStatus(earthRuntime,s):memoryRuntimeStatus):(await createGodRealProfile({...fixture.descriptor.models[0],available:true})).status;
 const store={status:original};preserveOutputEditRuntime(store);
 const before=JSON.stringify(session);
 assert.deepEqual(store.status(session),{compatible:true,code:null,hash:fixture.hash});
 assert.equal(JSON.stringify(session),before,'compatibility must not migrate the stored descriptor');
 assert.equal(store.status({...session,characterText:'篡改角色'}).compatible,false);
 const broken=structuredClone(session);broken.runtime.hash='0'.repeat(64);
 assert.equal(store.status(broken).compatible,false);
 const mutate=fn=>{const s=structuredClone(session);fn(s.runtime.descriptor);s.runtime.hash=sha(canonical(s.runtime.descriptor));assert.equal(store.status(s).compatible,false);};
 mutate(d=>{const author=d.author||d.content.author;author.system='0'.repeat(64);});
 mutate(d=>{const a=d.hostArtifacts||d.artifacts;a[Object.keys(a)[0]]='0'.repeat(64);});
 mutate(d=>{const a=d.hostArtifacts||d.artifacts;a['unreviewed-host.mjs']='f'.repeat(64);});
 mutate(d=>{d.contextPolicy='unreviewed-context-policy';});
 if(fixture.cardId==='god')mutate(d=>{d.models[0].model='unreviewed/model';});
});

test('the hall host restores the main #534 earth descriptor and rejects unrelated byte changes',()=>{
 const descriptor=structuredClone(memoryRuntime.descriptor);
 descriptor.hostArtifacts=beforeTranscriptImport(descriptor.hostArtifacts);
 descriptor.hostArtifacts['studio/server.mjs']='663a4f15733313656bc653ea6c60764142ed0dcbf446c2f89d583779c26674e6';
 descriptor.baseRuntimeHash='8feb7f77d8299f454efae4fa0bd77f8c42154deadbb26bcf2bb9f7dc18eb31fe';
 const hash=sha(canonical(descriptor));
 assert.equal(hash,'19de6afad01a2c73f8ed55143ff3030fe22e362c680fb971e457ccf351a04111');
 const session={cardId:'earth',mode:'real',characterText:'旧版角色',world:null,params:{}};
 session.runtime={format:5,descriptor,hash,setupHash:setupHash(session)};
 const store={status:memoryRuntimeStatus};
 preserveOutputEditRuntime(store);
 assert.deepEqual(store.status(session),{compatible:true,code:null,hash});
 assert.equal(sha(canonical(session.runtime.descriptor)),hash);
 for(const badField of ['studio/server.mjs','studio/memory-assembly.mjs']){
  const changed=structuredClone(session);
  changed.runtime.descriptor.hostArtifacts[badField]='a'.repeat(64);
  changed.runtime.hash=sha(canonical(changed.runtime.descriptor));
  assert.equal(store.status(changed).compatible,false);
 }
});
