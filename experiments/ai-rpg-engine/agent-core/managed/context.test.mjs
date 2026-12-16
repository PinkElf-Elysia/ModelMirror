import {test} from 'node:test';
import assert from 'node:assert/strict';
import {actionFacts,speechForTurn,spokenHistory,usesBoundary} from './context.mjs';

test('a neutral registry projects only referenced events and never the alternative route',()=>{
  const events=[1,2,3,4].map(number=>({number,at:'t'+number,action:'move'+number,privateNote:'unrelated'}));
  const frame={turn:8,revision:3,values:[['hall','atrium']],receipts:[{number:3,action:'move3'}],
    openingSpeech:'talk',observers:['private']};
  const reasons=[{comparison:'alternate',via:[{number:3},{number:2,action:'forged'}]},{via:[{number:2}]}];
  const v=actionFacts(frame,reasons,events);
  assert.deepEqual(v,{turn:8,revision:3,values:frame.values,receipts:frame.receipts,
    prior:[{number:2,at:'t2',action:'move2'}]});
  v.values[0][1]='mutated';
  assert.equal(frame.values[0][1],'atrium');
  assert.throws(()=>actionFacts(frame,[{via:[{number:4}]}],events),/MANAGED_CONTEXT_EVENT/);
  for(const receipts of [[events[3]],[events[2],events[2]]])
    assert.throws(()=>actionFacts({...frame,receipts},[],events),/MANAGED_CONTEXT_RECEIPT/);
});
test('quotes are selected by turn and preserve the actual speaker and local reference scope',()=>{
  const line={speaker:'guide',name:'May',turn:2,line:'It might rain.',sources:['k1'],requestId:'private'};
  const s={turns:[{},{}],managed:{binding:{adapterVersion:'4'},voices:{lines:[line,{...line,turn:3}],draft:line}}};
  assert.ok(usesBoundary(s));
  assert.equal(speechForTurn(s,1),null);
  assert.throws(()=>speechForTurn(s,3),/MANAGED_CONTEXT_TURN/);
  const picked=speechForTurn(s,2);
  assert.deepEqual(picked,{speaker:'guide',name:'May',turn:2,line:line.line,sources:['k1']});
  picked.sources.push('changed');
  assert.deepEqual(line.sources,['k1']);
  assert.equal(spokenHistory('abc',null),'abc');
  assert.match(spokenHistory('abc',picked),/It might rain\.[\s\S]+abc$/);
  assert.equal(usesBoundary({managed:{binding:{adapterVersion:'3'}}}),false);
});
