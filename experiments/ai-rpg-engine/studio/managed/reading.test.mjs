import test from 'node:test';
import assert from 'node:assert/strict';
import {withoutLedger} from './panels.mjs';
import {turnReading,memoryOrigin,attributedRecall} from './reading.mjs';
import {packs} from './packs.mjs';

test('account filtering preserves the other panels and the exact source around multiple matches',()=>{
  const sample='## 读信 &amp; \r\n <details><summary>记事</summary>账簿中有说明。</details>\n';
  const block='<details open><summary>  账<b>簿</b> </summary><details><summary>细目</summary>x</details></details>';
  assert.equal(withoutLedger(sample+block+sample+block,'账簿'),sample+sample);
  assert.equal(withoutLedger('<details><summary>旧账簿</summary></details>','账簿'),'<details><summary>旧账簿</summary></details>');
  const damaged='<details><summary>账簿</summary>…'+sample;
  assert.equal(withoutLedger(damaged,'账簿'),damaged);
  const raw='<details><summary>'+packs[0].ledger+'</summary>duplicate</details>';
  const before={turns:[{}],managed:{binding:{adapterVersion:'3',sourceHash:packs[0].sha},voices:{lines:[]}}};
  assert.equal(turnReading(before,1,raw),raw);
  before.managed.binding.adapterVersion='4';
  assert.match(turnReading(before,1,raw),/无可用旁白/);
  assert.equal(turnReading(before,1,raw+sample),sample);
});
test('the effective content author survives protection and a manual edit does not inherit model authority',()=>{
  const revisions=[{source:{kind:'model',sourceTurns:[2]}},{source:{kind:'manual',action:'protect'}}];
  assert.deepEqual(memoryOrigin({revisions}),{kind:'model',sourceTurns:[2]});
  const text={name:'n',content:'text'};
  const e={id:'e',version:3,value:text,revisions:[...revisions,{source:{kind:'manual',action:'update'}}]};
  const recall={entries:[text],record:{results:[{id:'e',version:3,selected:true}]}};
  assert.deepEqual(attributedRecall([e],recall),[{...text,source:{kind:'manual'}}]);
  assert.throws(()=>attributedRecall([{...e,version:4}],recall),/MANAGED_RECALL_BINDING/);
});
