// Exact file digests of main #532 and the reviewed shared-host overlays.
// Unrecognized bytes remain in the projection so whole-descriptor validation fails closed.
export const compositionBefore={
  "studio/default-summary-v2.mjs": "479a4dab25230b7d21c695a1848c3460f410324d868bd3b16ab2f16eb9c7cd1d",
  "studio/memory-tasks.mjs": "072703209faf82677b302b796437998927d70fec2a11796fd2d37e4e5fec0172",
  "studio/memory-session-store.mjs": "a1b648a19ce39c2aa6a3d6d284485e00a09fc88f341ca5797dc11de2154231b2",
  "studio/summary-assembly.mjs": "5fd135612f113176ad210bb151879d7c34868ca23c5062abeac0ce238e68a071",
  "studio/history-assembly.mjs": "5bb7f3b2d3c8ec2674847795909a604740454914237260febb1b93e89bd7e22b",
  "studio/history-state.mjs": "18b8d8b67cb62979d3e987a6f48509ddd639604c655098b06e586e7d394fb7d1",
  "studio/memory-branch-archive.mjs": "d1e7ab6e1df92d65dcf517ebf906b0b99da46dc0e6eea990f9ccc0907afacf18",
  "studio/memory-http.mjs": "e71bc4b78dc7fade449be08777a70a85a3be03a6c65d98dcad7d7dd9c0c5d65a",
  "studio/memory-runtime.mjs": "a51bc478295636c73a1aa78703dd1bc081a8e8cf1e9e183ac8cd653c1a3b9913",
  "studio/generation-cards.mjs": "5adad43e20c70cd6910f99124ed6e22ff3e8622ed083dbf099f8170ce3755f82",
  "studio/card-generation.mjs": "7fc6423a39a45ec8083af8ff052b36cc49cd67e207fa22c3ee9f831efe8464dc",
  "cultivation-card/host.mjs": "994271a429f9880d25eee97fd88622aa39d5a17d71f3d00e0c9278d93dab3565",
  "studio/server.mjs": "097b6a009f803c191e019a0cefbd52bdaae1ef670dc2b75ff7d763b09c62ea30",
  "studio/card-comparison.mjs": "ce7a369bcc39e40ee6fb11ccc16f5688256c0331cc1e2ff7eebd89c2c6703bc0",
  "authoring/comparison-contract.mjs": "85955fe6ac8fdd3f54e2f3cecc303d9c41d9d11f1c16155e2958bc7986265680"
};
export const compositionSharedBefore={...compositionBefore,...{"studio/memory-tasks.mjs":"4f6e453bd3410f46cf07b5ad25dd250a32df6737ae847372ef4a1225ba159c9a","studio/memory-runtime.mjs":"8c12c22bbd26d3fc0248c0246b89948bc7b5ae76d619273d9772bcc7e7513696","studio/card-generation.mjs":"ea48e76277f253f34c7e13479d08b22b57f1296b6428cf3396163ad33fea4071","studio/server.mjs":"ebbe12254c5159f280645b7782ecb801b7803e6022d4c45b851000acae35fdf8"}};
export const compositionBases=["afd2204a6fa78049f37ce2d02de7a06bdb03e0cc608a0ab92e1ce44c08e795e6","14b31129e4792063017ffbf61105c2c257feebbb30d4fc35496d59c4d07698cb","d7021cea57d77ab259c45c26bda2abd1b746f40813877b34fb345ec9b9cba0f5","e3b9e93413c4b9c5f2e770c6fb09039ce5c297a5227c9f9901e30b2801f872e4","e1743e92d4b141326b7952d84a2aedbb2f4ce070a9fa4c06286ff3c21518c73d"];
export const compositionSharedBases=["9473997b619597af4909e58dfab62972d30f6bf82915ea4f7761a5282f33fa37","66db7de25c195e270277f4a7aed2e5ece11b354cd81db683312bafc529fe8bc4","62ab6325966edfe77c0cacf5fffa88b3c189938719a7c53edbcb85f6b6992a4e","3c249973eb25b474847f1690bccc7aaf056917e3f09b5a98d33107507d92fc24","fa90aba091795c94ea31824bbce83f09ce2fabddfebb9026fce71f4292774d51"];
const reviewed={
  "studio/memory-composition.mjs": [
    "4f6cce3567da20eb37497f1d16f0cabe230b1dc95222a88ffc7021b0d9bea1b5"
  ],
  "studio/default-summary-v2.mjs": [
    "409995e9908521c991a48ebc2bfc329d539606aeb5c60c5633897edc54446005"
  ],
  "studio/memory-tasks.mjs": [
    "a917acd3049fb2a4c3c8d2363690dc418e04dbefe785d6078e3b90ce719ac3f0",
    "b421ff4fb0d22d48a9698d5d1e9cc8027905b1b819a56fb73ca871040f417afc"
  ],
  "studio/memory-session-store.mjs": [
    "f50f8466a9cb142fca2d08c8fa43e1d3a7bf26f3bfd86671c0ade02ec7ae1739"
  ],
  "studio/summary-assembly.mjs": [
    "45ed736a23258609c75c544281eef347cbb1cf5bad0a027db76db63763e2d244"
  ],
  "studio/history-assembly.mjs": [
    "b448d85dae970ceab3fe9c8005910cef49752ac390bc54b318f856b4f648c9f4"
  ],
  "studio/history-state.mjs": [
    "624d9cbcb274376ee84661e20f9e20189e59e0198b5d16cbe162e73dc7c78c8a"
  ],
  "studio/memory-branch-archive.mjs": [
    "6d133850e7a4cead5ea03513e5445454b946c06841ed38a2be4a9a21737138b1"
  ],
  "studio/memory-http.mjs": [
    "32217339e57dcfd7892865eee8798df3e0e98f9568d9ffc837666b99615cb000"
  ],
  "studio/memory-runtime.mjs": [
    "fdfc15da75c1074f83244b34291a366502b9c22f0e938dfb1489f6d146353f94",
    "6b0f8c71666f273d3d86def467ad3f58e45e61b3be3e082c396107753b853a82"
  ],
  "studio/generation-cards.mjs": [
    "9535e69ce5773f2288dc3d2596ebdd59c2c28c4d1998db52852f6d5110283510"
  ],
  "studio/card-generation.mjs": [
    "fb993f46164ee201c4ea91400da29849859843f7f77a450d36a05139bca760e3",
    "6e1251338fd1cf3de2225207b416c8825bd448e0f3ebf66f3d811be299043915"
  ],
  "cultivation-card/host.mjs": [
    "5b0c556a0e0bfaf6cc5f0788759b46521c02405f446aae159984858d45d34eab"
  ],
  "studio/server.mjs": [
    "663a4f15733313656bc653ea6c60764142ed0dcbf446c2f89d583779c26674e6",
    "45438df34e219c007485dc0734bd82f2ca2587a20e86cf9324238d1dd2e7ab71"
  ],
  "studio/card-comparison.mjs": [
    "9ba83a740d96d275a4eca6b336af4808627d315304c62e937cc89a39eb25cb17"
  ],
  "authoring/comparison-contract.mjs": [
    "c33e3742d8a10c61987891ed555620588b960a991bc9efa818fbfc85c538e29d"
  ],
  "studio/memory-assembly.mjs": [
    "77bebf174063dbc13e23e41e897f0a6e3e4b826fc9598dcb268377def250638e"
  ]
};
// Exact predecessor bytes for the transcript admission release. Unrelated
// descriptor fields are always checked by the original card runtime.
const importUpgrade={
 'studio/memory-assembly.mjs':['77bebf174063dbc13e23e41e897f0a6e3e4b826fc9598dcb268377def250638e','20a51d212ce0a18bae2146c0844d19a28c9cf27a178860012c6c1ef2240ad599'],
 'studio/generation-cards.mjs':['9535e69ce5773f2288dc3d2596ebdd59c2c28c4d1998db52852f6d5110283510','b228c51dfc3ec76837c167cafc84314948dc77c67c37a2510724049740c56556']
};
export function beforeImportArtifacts(artifacts){
 const assembly='studio/memory-assembly.mjs';
 if(['b280154433d457c202b12b4accd7403d1045f1355b545eab65e1b894c3dfda2c','5e325b657ae62337a4dd00351bb1636f77b7f64ec63231fefe9a47036babac76'].includes(artifacts[assembly]))artifacts={...artifacts,[assembly]:importUpgrade[assembly][1]};
 if(artifacts[assembly]!==importUpgrade[assembly][1])return null;
 const prior={...artifacts};
 for(const [name,[before,after]] of Object.entries(importUpgrade))if(prior[name]===after)prior[name]=before;
 if(prior['studio/memory-composition-compat.mjs'])prior['studio/memory-composition-compat.mjs']='bb0350fde96c3a43d28504c59ebdfa622f97890bf93ba49924b9d626837e4e52';
 return prior;
}
export const reviewedCompositionFile=(path,hash)=>reviewed[path]?.includes(hash)===true||importUpgrade[path]?.[1]===hash;
export function beforeCompositionArtifacts(artifacts,kind='ordinary'){
 artifacts=beforeImportArtifacts(artifacts)||artifacts;
 const result={...artifacts};
 delete result['studio/memory-composition-compat.mjs'];
 for(const [path,hash] of Object.entries(artifacts)){
  if(!reviewedCompositionFile(path,hash))continue;
  if(path==='studio/memory-composition.mjs'||kind==='typed'&&['studio/summary-assembly.mjs','studio/memory-assembly.mjs'].includes(path)) delete result[path];
  else if(compositionBefore[path])result[path]=reviewed[path].length>1&&hash===reviewed[path][1]?compositionSharedBefore[path]:compositionBefore[path];
 }
 return result;
}
