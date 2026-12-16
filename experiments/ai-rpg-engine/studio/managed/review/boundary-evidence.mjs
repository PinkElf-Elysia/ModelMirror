// Run under a completely separate local temp root. No provider credentials,
// live request code, or write access to the source archive is needed.
import {mkdtemp,realpath,writeFile} from 'node:fs/promises';
import {join,isAbsolute,relative} from 'node:path';
import {need,hash} from '../../../agent-core/contracts.mjs';
import {verifiedPair} from './boundary-archive.mjs';
import {workshop,paper,citations} from './boundary-replay.mjs';
import {compare} from './boundary-metrics.mjs';

const [src,dest]=process.argv.slice(2);
need(src&&dest&&isAbsolute(src)&&isAbsolute(dest),'REPLAY_PATHS');
const input=await realpath(src),root=await realpath(dest);
const distance=relative(input,root);
need(isAbsolute(distance)||distance==='..'||/^\.\.[/\\]/.test(distance),'REPLAY_OUTPUT_PATH');
const saved=await verifiedPair(input);
const dir=await mkdtemp(join(root,'paired-'));
console.log(dir);
async function run(fn,boundary) {
  let close;
  try{return await fn({after:f=>{close=f;}},join(dir,boundary?'r4':'r3'),boundary);}
  finally{await close?.();}
}
const runLamp=(t,d,b)=>workshop(t,d,saved,b);
const make=async fn=>{
  const previous=await run(fn,false),current=await run(fn,true);
  return {previous,current,metrics:compare(previous.stages,current.stages)};
};
const lamp=await make(runLamp);
const shop=await make(paper);
const {actor,story,display,brief,spoken}=saved;
const pair={format:'managed-context-evidence/1',calls:0,archive:{actor:actor.receipt,story:story.receipt,
  brief,spoken,raw:story.raw,prose:display.prose},lamp,shop,citations:citations(brief)};
need(hash(saved)===hash(await verifiedPair(input)),'ORIGINAL_CHANGED');
await writeFile(join(dir,'comparison.json'),JSON.stringify(pair),{flag:'wx',mode:0o600});
for(const [id,{metrics}] of Object.entries({lamp,shop}))console.log(id,JSON.stringify({
  callsPerArm:metrics.count,previous:metrics.previous,current:metrics.current}));
console.log('Validated offline. Provider dispatches',pair.calls);
