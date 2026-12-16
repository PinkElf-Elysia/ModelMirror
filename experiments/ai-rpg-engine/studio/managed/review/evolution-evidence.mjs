// Run only inside the experiment. The full work prompts and simulated
// receipts live under the chosen private directory, never under the web root.
import {mkdtemp,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import assert from 'node:assert/strict';
import {hash} from '../../../agent-core/contracts.mjs';
import {study} from './evolution-paths.mjs';
import {controls} from './evolution-controls.mjs';

const parent=process.argv[2];
assert.ok(parent&&isAbsolute(parent));
const directory=await mkdtemp(join(parent,'evolution-run-'));
console.log('Evidence',directory);
const {paths,pairs}=await study(directory);
const negative=[await controls(directory,false),await controls(directory,true)];
const all=[...paths,...negative].flatMap(p=>p.calls);
assert.ok(all.every(c=>c.receipt.retries===0&&c.receipt.status==='complete'));
const result={format:'managed-evolution-evidence/1',type:'simulation',created:new Date().toISOString(),
  paths,pairs,negative};
// Optional view fields may be undefined in memory. Bind the exact JSON
// representation that can be recovered from disk, then check it on read.
const persisted=JSON.parse(JSON.stringify(result));
const digest=hash(persisted);
await writeFile(join(directory,'evidence.json'),JSON.stringify({digest,...persisted},null,2),{flag:'wx'});
for(const p of paths){
  const main=p.calls.slice(0,p.mainCount);
  console.log(p.shop?'paper':'tower',p.mode,main.map(c=>c.task).join('/'),p.mainMs+'ms',p.calls.length-p.mainCount,'extra');
}
console.log('Negative controls',negative.map(n=>n.calls.length).join('/'));
console.log('Simulated requests',all.length,'digest',digest);
