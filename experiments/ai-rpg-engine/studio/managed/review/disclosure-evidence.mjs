// Usage: node disclosure-evidence.mjs <private output parent> <frozen R4 directory>
// The evidence builder has only the simulated dispatcher. No HTTP client, key
// lookup, provider receipt acceptance or application-server startup here.
import {mkdtemp,writeFile} from 'node:fs/promises';
import {isAbsolute,join} from 'node:path';
import assert from 'node:assert/strict';
import {walkthrough} from './disclosure-paths.mjs';
import {comparison,negative} from './disclosure-controls.mjs';
import {replay} from './disclosure-replay.mjs';

const [out,archive]=process.argv.slice(2);
assert.ok(isAbsolute(out)&&isAbsolute(archive));
const dir=await mkdtemp(join(out,'evidence-'));
console.log('Private folder',dir);
for(const shop of [false,true]){
  const key=shop?'shop':'tower';
  const keep=async(name,value)=>{
    await writeFile(join(dir,key+'-'+name+'.json'),JSON.stringify(value,null,2)+'\n',{flag:'wx'});
    console.log(key,name,'OK');
  };
  for(const [name,run] of Object.entries({
    replay:t=>replay(t,archive,shop),negative:t=>negative(t,shop),
    comparison:t=>comparison(t,shop),walk:t=>walkthrough(t,shop)
  })){
    const clean=[];
    try{await keep(name,await run({after:f=>clean.push(f)}));}
    finally{for(const f of clean.reverse())await f();}
  }
}
