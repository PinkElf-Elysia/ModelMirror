import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
import {managedAdapter} from './adapter.mjs';
import {openFixture} from './fixture.mjs';
import {simulatedControl} from './simulation.mjs';
import {canonical,sha} from '../../plugins/catalog.mjs';
import {bindMemoryRuntime,memoryRuntime,memoryRuntimeStatus} from '../memory-runtime.mjs';
import {bindSummaryRuntime,summaryRuntime,summaryRuntimeStatus} from '../summary-runtime.mjs';
import {preserveOutputEditRuntime} from '../output-edit-compatibility.mjs';
import {deadlineRuntimeStatus} from '../generation-deadline-compat.mjs';
import {beforeManagedContext,priorBase} from './prior-context.mjs';

for(const [label,bind,current,validate,digest] of [
  ['summary',bindSummaryRuntime,summaryRuntime,summaryRuntimeStatus,'a5087137115f4da0ef396e4de156b8a24e5203a3cbd5f55291ff7facd93b784f'],
  ['memory',bindMemoryRuntime,memoryRuntime,memoryRuntimeStatus,'dd6942c355b89450618adc6fc425c06577a68041e7eec4a16c83288dac4e00a0']
])test('untouched '+label+' host retains exact pre-boundary binding, no mixtures allowed',()=>{
  const s={characterText:'验收角色',params:{},world:'表世界',mode:'offline'};
  s.runtime=bind(s);
  const descriptor=s.runtime.descriptor;
  descriptor.hostArtifacts=beforeManagedContext(descriptor.hostArtifacts);
  descriptor.baseRuntimeHash=priorBase(descriptor.baseRuntimeHash);
  s.runtime.hash=sha(canonical(descriptor));
  assert.equal(s.runtime.hash,digest);
  const before=canonical(s);
  const store={status:validate};
  preserveOutputEditRuntime(store);
  const check=t=>deadlineRuntimeStatus(t,current.descriptor,validate);
  for(const status of [store.status,check]){
    assert.deepEqual(status(s),{compatible:true,code:null,hash:digest});
    assert.equal(status({...s,managed:{}}).compatible,false);
    assert.equal(status({...s,characterText:'别人'}).compatible,false);
    assert.equal(status({...s,runtime:{...s.runtime,hash:current.hash}}).compatible,false);
    const tamper=fn=>{
      const v=structuredClone(s);
      fn(v.runtime.descriptor);
      v.runtime.hash=sha(canonical(v.runtime.descriptor));
      assert.equal(status(v).compatible,false);
    };
    tamper(d=>{d.hostArtifacts['studio/default-summary-v2.mjs']='a'.repeat(64);});
    tamper(d=>{d.hostArtifacts['reviewed-by-nobody.mjs']='b'.repeat(64);});
    if(label==='memory'){
      tamper(d=>{d.baseRuntimeHash=current.descriptor.baseRuntimeHash;});
      tamper(d=>{d.hostArtifacts['studio/memory-assembly.mjs']=current.descriptor.hostArtifacts['studio/memory-assembly.mjs'];});
    }
  }
  assert.equal(canonical(s),before);
});

test('one private hall root keeps v3 and v4 separate, with no controlled boundary route',async t=>{
  assert.throws(()=>managedAdapter({},'dummy','controlled',true,()=>true,true),/MANAGED_BOUNDARY_OFFLINE/);
  const dir=await mkdtemp(join(tmpdir(),'managed-mode-'));
  t.after(()=>rm(dir,{recursive:true,force:true}));
  const open=boundary=>openFixture(dir,51,false,undefined,simulatedControl({dialogue:true,boundary}));
  const first=async f=>{
    const s=await f.provision(await f.create());
    const story=await f.send(s,s.managed.opening);
    assert.equal(story.operation.status,'complete');
    return f.host.store.read(story.id);
  };
  let legacy,legacyPath;
  let f=await open(false);
  try{
    legacy=await first(f);
    legacyPath=f.host.store.directory;
    assert.equal(legacy.managed.binding.adapterVersion,'3');
  }finally{await f.close();}
  f=await open(true);
  try{
    const current=await first(f);
    assert.equal(current.managed.binding.adapterVersion,'4');
    assert.notEqual(f.host.store.directory,legacyPath);
    assert.throws(()=>f.host.managed.verify(legacy),/MANAGED_BINDING/);
  }finally{await f.close();}
  f=await open(false);
  try{
    const reopened=await f.get(legacy.id);
    assert.equal(reopened.managed.basis,undefined);
    assert.equal(sha(canonical(await f.host.store.read(legacy.id))),sha(canonical(legacy)));
  }finally{await f.close();}
});
