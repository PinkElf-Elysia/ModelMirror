import {canonical,sha} from '../../plugins/catalog.mjs';

// The ordinary Earth, God and typed hosts pin these six shared files. Only
// managed-adapter/4 reads the new projections. Match the exact reviewed pair
// in either direction, without changing any stored binding or request.
const edits={
  "studio/default-summary-v2.mjs": [
    "409995e9908521c991a48ebc2bfc329d539606aeb5c60c5633897edc54446005",
    "97f5b92aaea5e09e41efe1b3f7276ad75b9c44c00e405e5228cdda5d971ca065"
  ],
  "studio/memory-assembly.mjs": [
    "c57ce60fc6126a092cf685fc36d61366ee35ccb99d99ba1618333485664a1984",
    "adf1ccfec9d728574fce878ddeaa5230d674416e93f0c9c53841b23f64eb3021"
  ],
  "studio/memory-composition.mjs": [
    "ce05332f514b2e9c1cd625b84320d6424b00cfe2715f0115546d279c8730ee6e",
    "c5d8f07d0eaefbf820d132cc9745b9a708979364312fd9bdd43db8e1bcb33554"
  ],
  "studio/memory-session-store.mjs": [
    "8a8919a0eeb7edfc7fa181a4ffcb64538d2f3e7374f9dde6f00fac21196343be",
    "b0e6e7061eefde533833df74b2e1faef40f0d990400694932589b4f2903f3cfe"
  ],
  "studio/memory-task-state.mjs": [
    "4093316334edd9eed4997ec0ebe747a568531ce9e76b666e36e545362574ebfd",
    "e9a43d34cf304ea78767431a38257e67cfd842939284aa500fdf64ffd7765c20"
  ],
  "studio/memory-tasks.mjs": [
    "a917acd3049fb2a4c3c8d2363690dc418e04dbefe785d6078e3b90ce719ac3f0",
    "377217e49d1400044c090c5aba3a9449940f31b4984ac6992c7d4c38f6887cd9"
  ]
};
const bases=[
  [
    "a5087137115f4da0ef396e4de156b8a24e5203a3cbd5f55291ff7facd93b784f",
    "1d95fe59257f8cfcd54bd180ec8cbc9ac9d9ebb1bd4d045ca4e0b5acf610508d"
  ],
  [
    "dd6942c355b89450618adc6fc425c06577a68041e7eec4a16c83288dac4e00a0",
    "66daaeb59f83697cde770879b6b43869a4934ce138359d57e6c08aaaf741ad72"
  ]
];

export function beforeManagedContext(files) {
  const prior={...files};
  for(const [path,[old,installed]] of Object.entries(edits))
    if(prior[path]===installed)prior[path]=old;
  return prior;
}
export const priorBase=hash=>bases.find(([,installed])=>installed===hash)?.[0]??hash;

export function priorContextStatus(s,validate) {
  const result=validate(s),saved=s.runtime;
  if(s.managed||result.code!=='RUNTIME_VERSION_MISMATCH'||!saved?.descriptor||
     saved.hash!==sha(canonical(saved.descriptor)))return result;
  const descriptor=structuredClone(saved.descriptor);
  let changed=false;
  for(const group of [descriptor.hostArtifacts,descriptor.artifacts,descriptor.content?.cardArtifacts]){
    if(!group)continue;
    for(const [path,[old,installed]] of Object.entries(edits)){
      if(!Object.hasOwn(group,path))continue;
      if(group[path]===installed)return result; // no hybrid version
      // Earlier releases may pin a different file at this path. Leave it
      // untouched for the original full-descriptor checks (e.g. pre-summary).
      if(group[path]!==old)continue;
      group[path]=installed;
      changed=true;
    }
  }
  if(!changed||priorBase(descriptor.baseRuntimeHash)!==descriptor.baseRuntimeHash)return result;
  const pair=bases.find(([old])=>old===descriptor.baseRuntimeHash);
  if(pair)descriptor.baseRuntimeHash=pair[1];
  const checked=validate({...s,runtime:{...saved,descriptor,hash:sha(canonical(descriptor))}});
  return checked.compatible?{...checked,hash:saved.hash}:result;
}
