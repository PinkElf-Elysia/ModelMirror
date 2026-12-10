import test from 'node:test';
import assert from 'node:assert/strict';
import {turnTimeline,validTurnTarget} from '../src/turn-timeline.ts';

const prefix=Array.from({length:8},(_,i)=>({requestId:'txt-'+(i+1)+'-'+'a'.repeat(64),input:'一\n二',raw:'<details><summary>记录</summary>相同正文</details>'}));
const native={requestId:'generated-1',input:'续写',raw:'末轮',html:'<p>末轮</p>'};

test('display ordinals never become native action targets in a mixed session',()=>{
  const rows=turnTimeline({importedTurns:prefix,turns:[native],revision:4});
  assert.equal(rows.length,9);
  for(let i=0;i<8;i++){
    assert.deepEqual(rows[i].selection,{turn:prefix[i].requestId,ordinal:i+1,revision:4});
    assert.equal(rows[i].row,prefix[i]);assert.equal(rows[i].imported,true);assert.equal(rows[i].nativeBefore,null);
  }
  assert.deepEqual(rows[8].selection,{turn:1,ordinal:9,revision:4});
  assert.equal(rows[8].nativeBefore,0);assert.equal(rows[8].imported,false);
});

test('legacy imports in the native array keep their native wire address',()=>{
  const rows=turnTimeline({turns:[{...native,origin:'import',requestId:'import-0'},native],revision:1});
  assert.deepEqual(rows.map(r=>[r.imported,r.selection.turn,r.selection.ordinal]),[[true,1,1],[false,2,2]]);
  assert.deepEqual(turnTimeline(null),[]);
});

test('persisted operation targets distinguish numeric addresses and scoped import IDs',()=>{
  assert.equal(validTurnTarget(1),true);assert.equal(validTurnTarget(prefix[0].requestId),true);
  for(const bad of [0,-1,1.5,'1','',null,{},'a/b'])assert.equal(validTurnTarget(bad),false);
});
