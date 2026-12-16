import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {controls} from './evolution-controls.mjs';

for(const shop of [false,true]){
  test('R6 · injected narration, adopted speech, memory and false native intent cannot reopen '+(shop?'sale':'registration'),async t=>{
    const dir=await mkdtemp(join(tmpdir(),'r6-negative-'));
    t.after(()=>rm(dir,{recursive:true,force:true}));
    await controls(dir,shop);
  });
}
