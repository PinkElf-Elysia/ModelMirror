// Rendering is a separate step. Rebuilding the HTML never dispatches a request.
import {readFile,writeFile} from 'node:fs/promises';
import {join,isAbsolute} from 'node:path';
import assert from 'node:assert/strict';
import {hash} from '../../../agent-core/contracts.mjs';

const [directory,hallPort='19461',name='review']=process.argv.slice(2);
assert.ok(isAbsolute(directory)&&/^[1-9]\d{3,4}$/.test(hallPort)&&+hallPort<=65535&&/^[a-z0-9-]+$/.test(name));
const {digest,...record}=JSON.parse(await readFile(join(directory,'evidence.json'),'utf8'));
assert.equal(digest,hash(record));
assert.equal(record.format,'managed-evolution-evidence/1');
assert.equal(record.type,'simulation');
const load=file=>readFile(new URL(file,import.meta.url),'utf8');
const template=await load('evolution-review.html');
const source=await load('evolution-client.js');

// Only the limited director and witness documents, narrative scene, and
// synthetic excerpts are shown. Do not copy work prompts or runtime ids.
function safeCall(c){
  const {task,read,write,ms}=c;
  return {task,read,write,ms};
}
const paths=record.paths.map(({shop,mode,pairs,calls,snapshots,mainCount,mainMs,ms})=>({
  shop,mode,mainCount,mainMs,ms,calls:calls.map(safeCall),
  pairs:pairs.map(({goal,input,answer,dispatched,ms,time,hash,from,to})=>({goal,input,answer,dispatched,ms,time,hash,from,to})),
  snapshots:snapshots.map(({receipt,trace,...s})=>({
    ...s,trace:trace?.map(({name,args,error})=>({name,args,error})),
    receipt:receipt&&{ruleVersion:receipt.ruleVersion,start:receipt.start,end:receipt.end,changes:receipt.changes}
  }))
}));
const negative=record.negative.map(({calls,...n})=>({...n,calls:calls.map(safeCall)}));
const doc={created:record.created,digest,paths,negative};
const serialized=JSON.stringify(doc).replaceAll('<','\\u003c');
const output=template.replace('__HALL__','http://127.0.0.1:'+hallPort+'/rpg')
  .replace('__DATA__',()=>serialized).replace('__SOURCE__',()=>source);
assert.doesNotMatch(output,/thought_signature|selectionId|Authorization: Bearer|systemPrompt|sessionId|originSession|__DATA__/);
await writeFile(join(directory,name+'.html'),output,{flag:'wx'});
console.log(name+'.html',Buffer.byteLength(output),'bytes',hash(output));
