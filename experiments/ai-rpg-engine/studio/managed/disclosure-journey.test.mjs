import assert from 'node:assert/strict';
import test from 'node:test';
import {walkthrough} from './review/disclosure-paths.mjs';

for(const shop of [false,true])test(shop?'sealed quote reaches an artist equally before and after a sale':'late, silent, misreported, documented, unsigned and punctual branches',async t=>{
  const {snapshots,calls}=await walkthrough(t,shop);
  assert.ok(calls.some(c=>c.task==='continued'));
  assert.ok(calls.some(c=>c.task==='speaker'));
  assert.ok(snapshots.some(s=>s.actor&&s.source.length));
});
