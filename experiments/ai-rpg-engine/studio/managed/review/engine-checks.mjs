// Run locally after the R10 acceptance groups. Never expose raw log lines.
import {readFile,writeFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {join} from 'node:path';
import assert from 'node:assert/strict';
const [out,checkpoint,ui,before,...paths]=process.argv.slice(2);
const sha=s=>createHash('sha256').update(s).digest('hex');
const read=p=>readFile(p,'utf8');
const list=async d=>JSON.parse(await read(d));
const [sample]=await list(checkpoint);
assert.equal(sample.step,4);assert.equal(sample.revision,3);
assert.equal(sample.posts.length+sample.errors.length,0);
const browser=await list(ui);
assert.deepEqual(browser.map(r=>r.width),[1365,390]);
for(const row of browser){
  assert.equal(row.errors.length,0);assert.equal(row.early,4);
  assert.equal(row.writes.filter(x=>x==='confirm').length,5);
  assert.equal(row.writes.filter(x=>x==='send').length,8);
}
const categories=['新增专项','原有托管','普通宿主','摘要与记忆','前端与构建','旧档改动前','旧档改动后'];
assert.equal(paths.length,categories.length);
const rows=[],failed=[];
const signature=s=>s.split(/\r?\n/).filter(x=>/^(✖ |\s*AssertionError)|actual:|expected:|operator:/.test(x))
  .map(x=>x.replace(/ \([\d.]+ms\)$/,'')).join('\n');
const fingerprint=sha(signature(await read(before)));
for(const [i,p] of paths.entries()){
  const s=await read(p);
  const count=k=>Number(s.match(new RegExp('^ℹ '+k+' (\\d+)','m'))?.[1]);
  const tests=count('tests'),pass=count('pass'),fail=count('fail');
  assert.ok(pass>0&&pass+fail===tests&&count('skipped')===0&&count('cancelled')===0&&count('todo')===0);
  if(i===4)assert.match(s,/✓ built in /);
  if(i>=5){
    assert.equal(fingerprint,sha(signature(s)));assert.equal(fail,8);
    assert.match(s,/MEMORY_SUMMARY_GAP/);
    if(i===6)failed.push(...signature(s).split('\n').filter(x=>x.startsWith('✖ ')).slice(0,8));
  }else assert.equal(fail,0);
  rows.push({category:categories[i],pass,tests,sha:sha(s)});
}
const data={checkpoint:sample.href,browser:browser.map(x=>x.width),rows,failed,fingerprint};
await writeFile(join(out,'checks.json'),JSON.stringify(data,null,2),{flag:'wx'});
console.log('verified',rows.map(r=>r.pass+'/'+r.tests),fingerprint);
