import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {study} from './evolution-paths.mjs';

test('matched saves across A/B/C and A/B · cold restart, dialogue, two branches and five isolated goal pairs',async t=>{
  const root=await mkdtemp(join(tmpdir(),'r6-study-'));
  t.after(()=>rm(root,{recursive:true,force:true}));
  await study(root);
});
