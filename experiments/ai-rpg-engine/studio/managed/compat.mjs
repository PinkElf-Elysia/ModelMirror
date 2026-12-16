import {canonical,sha} from '../../plugins/catalog.mjs';

// Only the reviewed six-file adapter digests are compatible. Do not
// translate setupHash, source/version, mode or any other descriptor field.
// The stored descriptor and all historical receipts remain byte-for-byte intact.
const before='8f2d81c5dae8c0af4c794535c9610b2e43ade9b65648efc3b689d31d78a1704b';
const firstRound='80c48c813f89fd4c9d55e1f77c22befa0ac87abbf4b610a3cf48023b751d761b';
const installed='02f404f950e5cc4b4cba52b313d3d031c62931754df9974952b2b5111ad66c36';
export const preManaged=s=>s.runtime?.descriptor?.adapterHash===before;
export function publishedDescriptorMatches(s,current) {
  const saved=s.runtime;
  if(!saved?.descriptor||saved.hash!==sha(canonical(saved.descriptor)))return false;
  if(saved.hash===current.hash)return true;
  const old=saved.descriptor.adapterHash;
  // The first-round adapter only ever issued managed archives in offline mode.
  // The managed binding is checked independently before a read or write.
  const eligible=old===before&&!s.managed||old===firstRound&&(!s.managed||
    s.mode==='offline'&&s.managed.binding?.adapterVersion==='1');
  return eligible&&current.descriptor.adapterHash===installed&&
    sha(canonical({...saved.descriptor,adapterHash:installed}))===current.hash;
}
