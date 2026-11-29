import {beforeGenerationDeadline} from './generation-deadline-compat.mjs';
import {beforeCompositionArtifacts} from './memory-composition-compat.mjs';
import {beforeSpeechShop} from './speech-compatibility.mjs';
import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {summaryRuntime,summaryRuntimeStatus,bindSummaryRuntime} from './summary-runtime.mjs';
import {memoryRuntime,memoryRuntimeStatus,bindMemoryRuntime} from './memory-runtime.mjs';
import {preserveOutputEditRuntime} from './output-edit-compatibility.mjs';
import {sha,canonical} from '../plugins/catalog.mjs';
for(const file of ['plugin-upgrade-baseline.json','plugin-upgrade-main-baseline.json']){
const baseline=JSON.parse(await readFile(new URL('./'+file,import.meta.url)));
for(const [name,runtime,bind,status,index] of [['summary',summaryRuntime,bindSummaryRuntime,summaryRuntimeStatus,2],['memory',memoryRuntime,bindMemoryRuntime,memoryRuntimeStatus,3]])test(baseline.baseline+' '+name+' plugin upgrade keeps exact binding and rejects tampered content/setup',()=>{
 const source={characterText:'成年旅人',world:'表世界',params:{},mode:'offline'};
 source.runtime=bind(source);const saved=structuredClone(source),d=saved.runtime.descriptor;
 d.hostArtifacts=beforeCompositionArtifacts(beforeGenerationDeadline(d.hostArtifacts));
 // Freeze the transport shipped by both historical releases when reconstructing their descriptors.
 if(name==='memory')d.hostArtifacts['studio/memory-task-provider.mjs']='826c8654437dfcd818ca9d16c4ace39b4316593e35fb8fb71e2d894065b14198';
 for(const [path,digest] of Object.entries({...(baseline.baseline==='c9db3034'?beforeSpeechShop:{}),...baseline.artifacts}))if(path in d.hostArtifacts)d.hostArtifacts[path]=digest;
 d.baseRuntimeHash=baseline.baseHashes[index];saved.runtime.hash=sha(canonical(d));
 assert.notEqual(saved.runtime.hash,runtime.hash);assert.equal(saved.runtime.hash,baseline.baseHashes[index+1]);
 const store={status};assert.equal(store.status(saved).compatible,false);preserveOutputEditRuntime(store);
 assert.equal(store.status(saved).compatible,true);assert.equal(store.status(saved).hash,saved.runtime.hash);
 const bytes=JSON.stringify(saved);store.status(saved);assert.equal(JSON.stringify(saved),bytes);
 const modified=structuredClone(saved);modified.runtime.descriptor.content.author.system='0'.repeat(64);modified.runtime.hash=sha(canonical(modified.runtime.descriptor));assert.equal(store.status(modified).compatible,false);
 assert.equal(store.status({...saved,characterText:'篡改设定'}).compatible,false);
 const badHash=structuredClone(saved);badHash.runtime.hash='0'.repeat(64);assert.equal(store.status(badHash).compatible,false);
});
}
