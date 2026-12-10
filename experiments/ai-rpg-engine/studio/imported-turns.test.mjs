import test from 'node:test';
import assert from 'node:assert/strict';
import {importedId,importedIndex,visibleImportedTurns,nativeEvidenceContext} from './imported-turns.mjs';

const pair={input:'第一行\n第二行',raw:'<details><summary>档案</summary>同一段回复</details>'};
const session={transcriptDigest:'b'.repeat(64),importedTurns:Array(8).fill(pair),turns:[{requestId:'native-1',raw:'续写'}]};

test('eight imported targets remain distinct from native turns and survive serialization and prefix cuts',()=>{
 const original=structuredClone(session),rows=visibleImportedTurns(session),ids=rows.map(t=>t.requestId);
 assert.equal(rows.length+session.turns.length,9);
 assert.equal(new Set(ids).size,8);
 for(const [i,id] of ids.entries()){
  assert.equal(importedIndex(session,id),i);
  assert.equal(importedId(JSON.parse(JSON.stringify(session)),i),id);
  assert.equal(importedIndex({...session,importedTurns:session.importedTurns.slice(0,6)},id),i<6?i:-1);
  assert.equal(importedIndex({...session,transcriptDigest:'c'.repeat(64)},id),-1);
 }
 for(const key of ['',1,'native-1','import-0',ids[0]+'x'])assert.equal(importedIndex(session,key),-1);
 assert.deepEqual(session,original);
});

test('native replay takes only historical context and requires a unique turn binding',()=>{
 const turn={requestId:'kept',input:'walk',raw:'bridge'};
 const history=[{role:'user',content:'walk'},{role:'assistant',content:'bridge'}];
 const saved={requests:['kept'],turns:[turn],history,importedTurns:[],outputEdits:[],runtime:{hash:'untrusted'}};
 const active={turns:[turn],history,requests:{kept:{status:'complete'}},runtime:{hash:'current'},nativeReplayContexts:[saved]};
 const replay=nativeEvidenceContext(active,0);
 assert.equal(replay.session.runtime,active.runtime);
 assert.equal(replay.session.requests,active.requests);
 assert.throws(()=>nativeEvidenceContext({...active,nativeReplayContexts:[saved,saved]},0),/NATIVE_TURN_EVIDENCE_INVALID/);
 assert.throws(()=>nativeEvidenceContext({...active,nativeReplayContexts:[{...saved,turns:[turn,turn]}]},0),/NATIVE_TURN_EVIDENCE_INVALID/);
});
