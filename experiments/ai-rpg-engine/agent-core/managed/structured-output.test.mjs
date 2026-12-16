import assert from 'node:assert/strict';
import test from 'node:test';
import {readStructuredObject} from './structured-output.mjs';
import {speakerBrief,readSpeech,speechRecord} from './speech.mjs';
import {hash} from '../contracts.mjs';

const fence='\x60'.repeat(3);
const block=(s,tag='json',mark=fence)=>mark+tag+'\n'+s+'\n'+mark;
const item={kind:'archive',notes:['  keep space  ',fence+'json', '“第三层”']};
const raw=JSON.stringify(item);
test('one object, bare or in one whole unlabelled or JSON fence, preserves every value',()=>{
  for(const text of [raw,' \r\n'+raw+'\t',block(raw),block(raw,'JSON'),block(raw,''),
    block(raw,' json ','~~~'),block(raw,'json',fence+'\x60'),
    '\n'+block(JSON.stringify(item,null,2)).replaceAll('\n','\r\n')+'\n'])
    assert.deepEqual(readStructuredObject(text),item);
});

test('no extraction, ambiguity, duplicate names, invalid Unicode or oversized wrappers',()=>{
  const wrapped=block(raw);
  for(const s of [null,{},'',raw+raw,'null','false','[]',JSON.stringify(raw),block('[]'),block(''),
    'intro\n'+wrapped,wrapped+'\nextra',wrapped+'\n'+wrapped,wrapped+'\n{}',raw+'\n'+wrapped,
    block(raw,'javascript'),block(raw,'json5'),block(raw,'json anything'),wrapped.slice(0,-1),
    wrapped.replace(fence,'~~~'),fence+raw+fence,block(raw.slice(0,-1)),block('{"key": 3,}'),
    '{"x":"\u0000"}','{"x":"\\ud800"}','{"__proto__":{}}','{"a":1,"a":2}',
    block('{"a":{"x":1,"\\u0078":2}}'),block('{"x":"'+'文'.repeat(1400)+'"}'),' '.repeat(4096)+raw])
    assert.throws(()=>readStructuredObject(s),{code:'STRUCTURED_OUTPUT_INVALID'});
});

test('speaker uses the same envelope, original receipt hash and exactly its own observations',()=>{
  const style={id:'guide',name:'引导员',voice:'简短'};
  const brief=speakerBrief(style,{name:style.name,known:[{source:'亲见',text:'门开了'}]});
  const answer={line:'请进。',sources:['k1']};
  const plain=JSON.stringify(answer),wrapped=block(plain);
  const origin={session:'local',turn:2,revision:1,requestId:hash('one')};
  const r=speechRecord(origin,{id:style.id,brief},wrapped);
  assert.deepEqual(readSpeech(brief,wrapped),readSpeech(brief,plain));
  assert.equal(r.rawHash,hash(wrapped));
  assert.notEqual(r.rawHash,hash(plain));
  for(const bad of [{line:answer.line},{...answer,sources:[]},{...answer,sources:['k2']},
    {...answer,sources:['k1','k1']},{...answer,choice:null},{...answer,line:'<state_delta>'}])
    assert.throws(()=>readSpeech(brief,block(JSON.stringify(bad))));
  assert.throws(()=>readSpeech(brief,block('{"line":"隐去","line":"出现","sources":["k1"]}')));
  assert.throws(()=>readSpeech(brief,block(' '.repeat(1024)+plain)));
});
