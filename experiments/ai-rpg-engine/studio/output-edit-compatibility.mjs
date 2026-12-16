import {beforeManagedContext,priorContextStatus,priorBase} from './managed/prior-context.mjs';
import {beforeGenerationDeadline,beforeTranscriptImport} from './generation-deadline-compat.mjs';
import {compositionBefore,compositionSharedBefore,compositionBases,compositionSharedBases, reviewedCompositionFile} from './memory-composition-compat.mjs';
import {beforeVoiceLibrary,beforeVoiceLibraryBases} from './voice-library-compatibility.mjs';
import {beforeSpeech,beforeSpeechBases,beforeSpeechMain,beforeSpeechMainBases,beforeSpeechShop,beforeSpeechShopBases,beforeSpeechRelease,beforeSpeechReleaseBases,beforeSpeechUpgrade,beforeSpeechUpgradeBases,beforeSpeechSynced,beforeSpeechSyncedBases} from './speech-compatibility.mjs';
import {readFile} from 'node:fs/promises';
import {sha,canonical} from '../plugins/catalog.mjs';
import {earthRuntime} from './runtime-binding.mjs';
import {modelRuntime} from './model-runtime.mjs';
import {historyRuntime} from './history-runtime.mjs';
import {summaryRuntime} from './summary-runtime.mjs';
import {memoryRuntime} from './memory-runtime.mjs';
// Exact pre-edit digests from main d9f20fe6. Translate only these reviewed
// host changes, then run the original complete runtime validator. Saved
// descriptors, request hashes and receipts are never rewritten.
const before={
  "card-replica/lib/store.mjs": "a14fd94f2e86f091d1088a256817c7724f3a4965d9effdaa3963ac12aa624bec",
  "card-replica/lib/assembly.mjs": "7507921b7c15695d62a71e65acc4f7bf5f8d8083a9812b855f17bd5585905bed",
  "card-replica/src/main.tsx": "56aff4ac4476151b6077f5a795b30886dbafb511340b44f4beec36fa06d6d9f9",
  "studio/branch-archive.mjs": "f6afcf958ba27c795fe069a7a1ce8da828a3d8b231a76de46b3a3a2964081a5b",
  "studio/runtime-binding.mjs": "e603069d121e0d0b1e99daeeb671fbb04e65df5a85c642edb34adeb9e2ee57b0",
  "studio/model-runtime.mjs": "f9c48f349527caa42952fe452996214fa333db09ab90e2b2ff01e90a043338ba",
  "studio/model-session-store.mjs": "971ab21ae87206e622bca075b3fa358b5c173e458a564ac2ca7aa60d7877b56e",
  "studio/controlled-provider.mjs": "ccf787c085080d84652a671c7f23a67be97f60933d3838d42b520ea4f7fe3210",
  "studio/server.mjs": "5e78f75b108ec233be8b83844fc82b3739e0b6bf7fd27ba6ecfcee4fff2e1793",
  "plugins/catalog.mjs": "986b1e55645f347506a8f39bf6c86af152cf9fecde225a1b4ff6be7bcb5452ad",
  "plugins/host.mjs": "f8c541d8016d3cf5f46b6a9823a4c763edb27b9fc9113d45591458f65ca7f469",
  "studio/history-runtime.mjs": "fe06dbf79790c2c0fa73ad0272ed1ec72aaf70cd4dace11b47ea1a0c8a3ebc2d",
  "studio/history-assembly.mjs": "fe64f6b8b29adf075726c65d9f7194b13d7dcf06848999500f4734e8772621e1",
  "studio/summary-assembly.mjs": "898ab39801e6272cc854305ce349d81531285c71341c00f3e7e1b9482a8e19e4",
  "studio/summary-state.mjs": "3198f0eed48f774f0ae349d2f29013818983f249b7accada2a469b0444cef8f4",
  "studio/summary-runtime.mjs": "b6de504e932ca25cb77a1dd636a78d6b9c37ae48063d2df6c7450b338d1f4167",
  "studio/summary-session-store.mjs": "b2780c0a5e57a9e0585adfa838f0f77a14f34347d7f9d97d4c4fc40c1ac3687c",
  "studio/summary-tasks.mjs": "6d2c4138360e553fce62fd22adf1fcc62d68fc12f2ce1255254433ff2a6e01bb",
  "studio/memory-runtime.mjs": "135cf0a630995cef26ca99ef630b697888424b550bbb7bd6467a5452ed4b2954",
  "studio/memory-assembly.mjs": "e32cb564f08efbd2c2ee2ad03c2c677dd7d45a12942c17a15c5d7f1065599cf1",
  "studio/memory-branch-archive.mjs": "ae5d6b9bc047940d47aa795b01df5ad597d58026827e2f15d81f29762623ff4a",
  "studio/memory-session-store.mjs": "2cd578a9d8723e6fe548f1dd00dc8d30f9ce8ad79a03a32ed612e6d1715be7e6",
  "studio/memory-task-state.mjs": "c08c01dbd27f4910254b4ef09365bfc8375c9e3f42f41952825a6752e2c7323f",
  "studio/memory-tasks.mjs": "d4dce0328da26d0f3a72ad3b64ec670b2f3d036ba72996cd15df99d7bc57126e",
  "studio/memory-task-provider.mjs": "d6070c676307ad2cb8761945443cfcd60fbb2de6807e41dee2528a6bc702b4d2",
  "studio/memory-budget.mjs": "09d29ad6230bbe4e40d5d131dd3983c5d77c705d796fd819ff4ec3194a8d10d0",
  "god-card/lib/adapter.mjs": "e5ef0339be873c0f3fd4e1d33ce20d6d1bd2fbc8ec2be0d91764c59a8dac1aa1",
  "god-card/lib/http.mjs": "8733bb9586635165d8e29314ea6dd1702a32899deb90fd5af5491477c671a308",
  "god-card/lib/plugin-runtime.mjs": "0d14a583c815cab4458f1d2c7e6b07bbd9907842f643ca47703b7e121f059f24",
  "studio/card-context.mjs": "f2ab0d2e6a992287f0aea9b45d18b59c5212a39b3cf6850a236f24741a486c31",
  "studio/card-session-store.mjs": "0e97151e1bae1b66c088a104ca89d73616e0accd818936ff4f1356a1dc00818d",
  "studio/memory-http.mjs": "8611921c2718194bb7ac465cefb0f1715a738f7339255231ab137f39ab7f5e39"
};
const mainBefore={
  "card-replica/lib/store.mjs": "a14fd94f2e86f091d1088a256817c7724f3a4965d9effdaa3963ac12aa624bec",
  "card-replica/src/main.tsx": "7af686e6e5093753d30fb14f224abd1aac098af18569e5f2e165b375af05a1d4",
  "studio/branch-archive.mjs": "f6afcf958ba27c795fe069a7a1ce8da828a3d8b231a76de46b3a3a2964081a5b",
  "studio/runtime-binding.mjs": "ab90568f3825373888f66b0757990507fe9680fde6a1db25d595fd85f3c59b40",
  "studio/model-runtime.mjs": "f9c48f349527caa42952fe452996214fa333db09ab90e2b2ff01e90a043338ba",
  "studio/model-session-store.mjs": "971ab21ae87206e622bca075b3fa358b5c173e458a564ac2ca7aa60d7877b56e",
  "studio/server.mjs": "56b6b047c0eabc3ce04cd95851997208ad9173abc7d5833d7b6656b93e3ffb07",
  "plugins/catalog.mjs": "986b1e55645f347506a8f39bf6c86af152cf9fecde225a1b4ff6be7bcb5452ad",
  "plugins/host.mjs": "f8c541d8016d3cf5f46b6a9823a4c763edb27b9fc9113d45591458f65ca7f469",
  "studio/history-assembly.mjs": "25c43ddcc2f1e4c1cc60e6b4200c5f6295de3e2e7b5abcc862f3417af12c44c8",
  "studio/summary-assembly.mjs": "279c5f71f23ef5fd66703f3e0d796a61ec32af43d79df4950dcad9b2fad62e93",
  "studio/summary-state.mjs": "3198f0eed48f774f0ae349d2f29013818983f249b7accada2a469b0444cef8f4",
  "studio/summary-tasks.mjs": "6d2c4138360e553fce62fd22adf1fcc62d68fc12f2ce1255254433ff2a6e01bb",
  "studio/default-summary-v2.mjs": "2098746629f630883a825e1cd5adfc3f4d207cd6dbd15970863114131b63ccf2",
  "studio/memory-assembly.mjs": "98974c35513e7970cda4cd7eae3927105ba59ae63a116aa0d94f065fc554951d",
  "studio/memory-session-store.mjs": "0bf92f3b6023e51de333988babad055d65a5917b66dc16cafa95d0268a2a46df",
  "studio/memory-task-state.mjs": "c08c01dbd27f4910254b4ef09365bfc8375c9e3f42f41952825a6752e2c7323f",
  "studio/memory-tasks.mjs": "1839c9e3ec5b6642a93c37ee2cc8fdc319e74bd00bcb929cda2abe56c86bf8f3",
  "studio/memory-budget.mjs": "29efc207ceeb9f09991625ed252e60aeb08b8679b084b4809b108fe8dbaa3e77"
};
const mainBases=["ccfd1d747263399fe61c6dad99481d0406623a7a5ba65204117acf7d5b79956b", "b53021718dc0354715cee0bba8138a95586c8d88ea08d3660cd46cac6442b48b", "8828138f0febb3be35eb6e5a6aa6536d968fb794cccd5372aec48fe154d465dc", "c1c4fc4f7332955f144c45b2d72f4f5e852e99043772a26601e138dd94438ace", "69b8c5fbe3b02a5fb20cfa76631646e8b1a0e6b975bf190fb6bc4e37a1f080f1"];
const latestBefore={
  "card-replica/lib/store.mjs": "a14fd94f2e86f091d1088a256817c7724f3a4965d9effdaa3963ac12aa624bec",
  "studio/branch-archive.mjs": "f6afcf958ba27c795fe069a7a1ce8da828a3d8b231a76de46b3a3a2964081a5b",
  "studio/runtime-binding.mjs": "ab90568f3825373888f66b0757990507fe9680fde6a1db25d595fd85f3c59b40",
  "studio/model-runtime.mjs": "f9c48f349527caa42952fe452996214fa333db09ab90e2b2ff01e90a043338ba",
  "studio/model-session-store.mjs": "971ab21ae87206e622bca075b3fa358b5c173e458a564ac2ca7aa60d7877b56e",
  "studio/server.mjs": "31d2630948fd124cb23e4a4b0718f3d7824546cce546d77cd6ae7f191528ffe0",
  "plugins/catalog.mjs": "8e3912af2c74ca86acb1f97cb5fd5df1f1c856ccdfadc90ea1bc22fb639a8828",
  "plugins/host.mjs": "6d1f16f389b9a414f1304e090f21b157f8e35f29e125dd39da571dc9fde8b3b8",
  "studio/history-assembly.mjs": "25c43ddcc2f1e4c1cc60e6b4200c5f6295de3e2e7b5abcc862f3417af12c44c8",
  "studio/summary-assembly.mjs": "279c5f71f23ef5fd66703f3e0d796a61ec32af43d79df4950dcad9b2fad62e93",
  "studio/summary-state.mjs": "3198f0eed48f774f0ae349d2f29013818983f249b7accada2a469b0444cef8f4",
  "studio/default-summary-v2.mjs": "2098746629f630883a825e1cd5adfc3f4d207cd6dbd15970863114131b63ccf2",
  "studio/memory-assembly.mjs": "98974c35513e7970cda4cd7eae3927105ba59ae63a116aa0d94f065fc554951d",
  "studio/memory-task-state.mjs": "c08c01dbd27f4910254b4ef09365bfc8375c9e3f42f41952825a6752e2c7323f"
};
const latestBases=["c8d905effd7d3752e429a40749eae7a3b4fdc73941226420825296fcd7259c0c", "b53021718dc0354715cee0bba8138a95586c8d88ea08d3660cd46cac6442b48b", "685ddd67ce584db29bdb92894fddaeac316f8c5baaabf9276b1e2547f832ca4e", "8859b0e1910046de9f931f569f7225cba1df6270464ff3e2ce907775c181ded5", "233feba0289df548574a7f0a6bba203c4f0c33d421eb26dc2d75df9d9da79e41"];
const oldBases=["05d0d34f2604bbcd547ddad89e183742c55bc769bd99cb0be81fbe34688895ca", "e31d4ff9cd656eb8abf8cb766ecc223b9e7b3548c0b7f179cabe0f2aebae0bbf", "f2a62c8c08b197bae80eb3cf0b76b7b7d013067acd092b417754b961f4e3ae18", "8b9ea914d2c847521c6a69220b3b5cc5bbb595b94ee803e402789269a0e86fed", "923d2b170eb3246da01ca9508000e0858ecd6ee9107de05683fc96eeaff37875"];
// Exact main d9dd7094 fingerprints before failed-turn recovery.
const recoveryBefore={
  "studio/server.mjs": "dcbb09be866cacec44920f5fa31396431de211ff6b0140dedc695e287ffc5400",
  "studio/summary-tasks.mjs": "8eb82f8860831bab1513fb1ba9dd868b166259ba4405c9bab772ac0cba6bf7e9",
  "studio/memory-session-store.mjs": "d138b795386392c74437ebbd6e6bf3d811b685783b84bc61e70b522431710cdd",
  "studio/memory-tasks.mjs": "7881b79feea6c7e252145ab59917668668eb7c9a5fe9661a23c12199f0a06aaf",
  "studio/memory-http.mjs": "65ddd7e76c2369d7f5b3ff7c2f0ce47874984dbd816e76b35cb61ae2fd0243e7"
};
const recoveryBases=[null, null, "d16be3eda5e89e6121f92a2585dacadda25396516a7b25c958595f834e96f358", "bd4d7bdf6b571a2610a324b596e1e383054f05379701c55fc510e962aff3b982", "6cb8819f5485043a6fd08cbd676b0ef94708765ecd95b8c5e0238adeec0a030e"];
// Exact main 425ff762 before atomic plugin upgrade support.
const upgradeBefore={"studio/controlled-provider.mjs": "8f55c5088b8c7a28dcaf0d6e4610805b68620e4512d1a0ebc447583c331873f9", "studio/server.mjs": "dcbb09be866cacec44920f5fa31396431de211ff6b0140dedc695e287ffc5400", "plugins/catalog.mjs": "a6f955f96c1417efe9f3e2c334d045f0b4376b53bc7eaa04d773818c13072486", "plugins/host.mjs": "f5ecc40c20c4482a564b72d1836dfac3bb1f4e2555169e92862132f9b92cad27"};
const upgradeBases=["afd2204a6fa78049f37ce2d02de7a06bdb03e0cc608a0ab92e1ce44c08e795e6", "a1bf4555ec41de75ce577419abac97a04329198cd2482950171af5eb6772f7c5", "d16be3eda5e89e6121f92a2585dacadda25396516a7b25c958595f834e96f358", "e1b18267c48e05304d9f082e8a87ef6eca5a807b3e8d09219244b7e68082dd2a", "f571791c505013e1d6c30e15339b21f6a1a7c5f5d7cb62304f9210c33379b11c"];
const currentMainBefore={"studio/server.mjs": "4866d319abda899b1eedd01853ab1bc127a9f856e86c478bceedaa5ae34f149a", "plugins/host.mjs": "bd43d839c5023c8f06fe068fc434452897ed798558bb1333798cf331c6e5dabd"};
const currentMainBases=["afd2204a6fa78049f37ce2d02de7a06bdb03e0cc608a0ab92e1ce44c08e795e6", "14b31129e4792063017ffbf61105c2c257feebbb30d4fc35496d59c4d07698cb", "55a13599de28f33e1567ae6b86f6c4bb35a2a07a6d4038f91232af027524a8cf", "cd46068710b2b8ea06635feb594e3ae1192fa17501f6a17d17dde673244003b6", "c053b940b0925ae4b54c62b6380c237477ed6ac186f0c98045c067954ca4278b"];
const {groups:sharedBefore}=JSON.parse(await readFile(new URL('./shared-runtime-baselines.json',import.meta.url),'utf8'));
const importBaseline=JSON.parse(await readFile(new URL('./imported-runtime-baseline.json',import.meta.url),'utf8'));
const nativeBases=[earthRuntime,modelRuntime,historyRuntime,summaryRuntime,memoryRuntime].map(r=>r.hash);
const installedBases=nativeBases.map(priorBase);
const nativeFiles=Object.fromEntries(await Promise.all([...new Set([...Object.keys(importBaseline.artifacts),'studio/provider.mjs','studio/memory-composition.mjs','studio/memory-composition-compat.mjs',...Object.keys(compositionBefore),...Object.keys(beforeVoiceLibrary),...Object.keys(beforeSpeechUpgrade),...Object.keys(beforeSpeechSynced),...Object.keys(beforeSpeechShop),...Object.keys(beforeSpeechRelease),...Object.keys(beforeSpeechMain),...Object.keys(beforeSpeech),...Object.keys(before),...Object.keys(mainBefore),...Object.keys(latestBefore),...Object.keys(recoveryBefore),...Object.keys(upgradeBefore),...Object.keys(currentMainBefore),...sharedBefore.flatMap(([p])=>Object.keys(p)),'studio/summary-v2-runtime-compat.mjs','studio/free-opening-runtime-compat.mjs','studio/default-summary-v2.mjs','plugins/auto-summary-v2.mjs','studio/output-edits.mjs'])].map(async p=>[p,sha(await readFile(new URL('../'+p,import.meta.url)))])));
const installed=beforeManagedContext(nativeFiles);
const promoted=Object.entries(importBaseline.artifacts).filter(([path,[,after]])=>installed[path]===after);
const current={...installed,...Object.fromEntries(promoted.map(([path,[before]])=>[path,before]))};
const newBases=importBaseline.bases;
// The hall adds a separately routed host. The original earth/god archive assembly
// and their controlled model contracts remain byte-for-byte the same.
const serverPath='studio/server.mjs';
const previousServer={
 'a531d5ddbf19ec4aa47bcd36b861a6f25d5674d772202b67a43e8fc37a428d87':'663a4f15733313656bc653ea6c60764142ed0dcbf446c2f89d583779c26674e6',
 '738a68a789d98f9d9193ee7271f7cb46584991c9f155549ff4595db42862f202':'45438df34e219c007485dc0734bd82f2ca2587a20e86cf9324238d1dd2e7ab71',
}[current[serverPath]];
const beforeDeadline=beforeGenerationDeadline(previousServer ? {...current,[serverPath]:previousServer} : current);
const hallBases=[];
if(previousServer){
 for(const runtime of [earthRuntime,modelRuntime,historyRuntime,summaryRuntime,memoryRuntime]){
  const previous=structuredClone(runtime.descriptor);
  for(const key of ['artifacts','hostArtifacts'])if(previous[key])previous[key]=beforeTranscriptImport(previous[key]);
  if(previous.hostArtifacts?.[serverPath]===current[serverPath])previous.hostArtifacts[serverPath]=previousServer;
  if(previous.baseRuntimeHash===nativeBases[hallBases.length-1] && previous.baseRuntimeHash)previous.baseRuntimeHash=hallBases.at(-1);
  hallBases.push(sha(canonical(previous)));
 }
}
// A pre-output-edit layer can be applied over a newer host. Files outside
// that layer must all come from the same installation. Require an exact
// whole-descriptor match before lowering those shared files for validation.
const editBaseline=JSON.parse(await readFile(new URL('./output-edit-baseline.json',import.meta.url),'utf8'));
function editLayerHash({descriptor},base){
 const copy=structuredClone(descriptor);
 for(const [path,digest] of Object.entries(editBaseline.artifacts))
  if(Object.hasOwn(copy.hostArtifacts,path))copy.hostArtifacts[path]=digest;
 delete copy.hostArtifacts['studio/output-edits.mjs'];
 copy.baseRuntimeHash=base;
 return sha(canonical(copy));
}
const installedEditLayers=new Set([editLayerHash(summaryRuntime,oldBases[2]),editLayerHash(memoryRuntime,oldBases[3])]);
export function preserveOutputEditRuntime(store){
 const nativeStatus=store.status.bind(store);
 const validate=s=>priorContextStatus(s,nativeStatus);
 function original(s){
  const status=validate(s);
  if(status.code!=='RUNTIME_VERSION_MISMATCH'||s.runtime.hash!==sha(canonical(s.runtime.descriptor)))return status;
  const descriptor=structuredClone(s.runtime.descriptor);
  for(const group of [descriptor.artifacts,descriptor.hostArtifacts,descriptor.content?.cardArtifacts]){
   if(group)for(const [path,[before,after,prior]] of promoted)if(group[path]===before || (prior && group[path]===prior))group[path]=after;
  }
  const i=newBases.indexOf(descriptor.baseRuntimeHash);
  if(i>=0)descriptor.baseRuntimeHash=installedBases[i];
  const probe=validate({...s,runtime:{...s.runtime,descriptor,hash:sha(canonical(descriptor))}});
  return probe.compatible?{...probe,hash:s.runtime.hash}:status;
 }
 store.status=s=>{
  const result=original(s);
  if(result.code!=='RUNTIME_VERSION_MISMATCH')return result;
  for(const [previous,bases] of [[compositionBefore,compositionBases],[compositionSharedBefore,compositionSharedBases],...sharedBefore,[beforeVoiceLibrary,beforeVoiceLibraryBases],[beforeSpeechUpgrade,beforeSpeechUpgradeBases],[beforeSpeechSynced,beforeSpeechSyncedBases],[currentMainBefore,currentMainBases],[upgradeBefore,upgradeBases],[beforeSpeechShop,beforeSpeechShopBases],[beforeSpeechRelease,beforeSpeechReleaseBases],[beforeSpeechMain,beforeSpeechMainBases],[{...beforeSpeech,...recoveryBefore},beforeSpeechBases],[recoveryBefore,recoveryBases],[latestBefore,latestBases],[mainBefore,mainBases],[before,oldBases]]){
   const descriptor=structuredClone(s.runtime.descriptor);
   if(previous===before&&!s.managed&&installedEditLayers.has(s.runtime.hash)&&s.runtime.hash===sha(canonical(descriptor)))
    descriptor.hostArtifacts=beforeManagedContext(descriptor.hostArtifacts);
   let changed=false;
   for(const artifacts of [descriptor.artifacts,descriptor.hostArtifacts,descriptor.content?.cardArtifacts]){
    if(!artifacts)continue;
    const assembly='studio/memory-assembly.mjs';
    const compat='studio/memory-composition-compat.mjs';
    if(current[assembly]==='5e325b657ae62337a4dd00351bb1636f77b7f64ec63231fefe9a47036babac76'&&current[compat]==='a924278d6ebdb1ddf99fec90ea1144a96eb9a941fce5abc98e5dcdf58aa0c469'&&
      ((artifacts[assembly]==='b280154433d457c202b12b4accd7403d1045f1355b545eab65e1b894c3dfda2c'&&artifacts[compat]==='5e2ce4035e9aad5c5085fda6d8838ea4da030220b4574c49701de3fc1c0545dc')||
       (artifacts[assembly]==='77bebf174063dbc13e23e41e897f0a6e3e4b826fc9598dcb268377def250638e'&&(artifacts[compat]==='bb0350fde96c3a43d28504c59ebdfa622f97890bf93ba49924b9d626837e4e52'||
         !Object.hasOwn(artifacts,compat)&&['f571791c505013e1d6c30e15339b21f6a1a7c5f5d7cb62304f9210c33379b11c','c053b940b0925ae4b54c62b6380c237477ed6ac186f0c98045c067954ca4278b'].includes(s.runtime.hash)))||
       (artifacts[assembly]==='20a51d212ce0a18bae2146c0844d19a28c9cf27a178860012c6c1ef2240ad599'&&artifacts[compat]==='70961b45126917335e102c5c98e18d70429e17ca139fe448081a0ac825db07e0'))){
     artifacts[compat]=current[compat];
     artifacts[assembly]=current[assembly];changed=true;
    }
    for(const [path,hash] of Object.entries(artifacts)){
     if(beforeDeadline[path]!==current[path]&&hash===beforeDeadline[path]){artifacts[path]=current[path];changed=true;}
    }
    const transport='studio/memory-task-provider.mjs';
    if(['826c8654437dfcd818ca9d16c4ace39b4316593e35fb8fb71e2d894065b14198','b7fb99b97ce6c2510ac624cfb7901ff028759522aa7c28f87e296136006b861f'].includes(artifacts[transport])&&current[transport]==='d70421249a42ce49e32813ff6697f1e31af33ae6e462c682bd40222538ad6165'){artifacts[transport]=current[transport];changed=true;}
    for(const [path,old] of Object.entries({...compositionBefore,...upgradeBefore,...previous})){
     if(artifacts[path]===old&&(!Object.hasOwn(compositionBefore,path)||reviewedCompositionFile(path,beforeDeadline[path]))){artifacts[path]=current[path];changed=true;}
    }
   }
   for(const key of ['artifacts','hostArtifacts'])if(descriptor[key]&&!Object.hasOwn(descriptor[key],'studio/output-edits.mjs'))descriptor[key]['studio/output-edits.mjs']=current['studio/output-edits.mjs'];
   if(sharedBefore.some(([p])=>p===previous)&&descriptor.cardId==='earth')for(const p of ['studio/summary-v2-runtime-compat.mjs', 'studio/free-opening-runtime-compat.mjs', 'studio/default-summary-v2.mjs', 'plugins/auto-summary-v2.mjs'])if(descriptor.hostArtifacts&&[earthRuntime,modelRuntime,historyRuntime,summaryRuntime,memoryRuntime][descriptor.format-1]?.descriptor.hostArtifacts?.[p]&&!Object.hasOwn(descriptor.hostArtifacts,p))descriptor.hostArtifacts[p]=current[p];
   if(descriptor.format===5&&descriptor.hostArtifacts?.['studio/memory-runtime.mjs']){
    for(const path of ['studio/memory-composition.mjs','studio/memory-composition-compat.mjs'])descriptor.hostArtifacts[path]??=current[path];
   }
   const hallIndex=hallBases.indexOf(descriptor.baseRuntimeHash);
   if(hallIndex>=0 && hallBases[hallIndex]!==newBases[hallIndex]){
    descriptor.baseRuntimeHash=newBases[hallIndex];
    changed=true;
   }
   const index=bases.indexOf(descriptor.baseRuntimeHash);
   if(index>=0)descriptor.baseRuntimeHash=newBases[index];
   if(!changed)continue;
   const probe=original({...s,runtime:{...s.runtime,descriptor,hash:sha(canonical(descriptor))}});
   if(probe.compatible)return {compatible:true,code:null,hash:s.runtime.hash};
  }
  return result;
 };
}
