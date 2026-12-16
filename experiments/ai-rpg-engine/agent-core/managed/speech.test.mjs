import test from 'node:test';
import assert from 'node:assert/strict';
import {speakerBrief,speakerMessages,speechOptions,readSpeech,speechRecord,checkSpeech,publicLine} from './speech.mjs';
import {hash} from '../contracts.mjs';

const style={name:'司钟人',voice:'平实，专注时刻。',id:'clock'};
const first={source:'亲见',text:'来人抵达',time:'早到五分钟'};
const next={source:'亲闻',text:'听见铃响。'};
const observer={name:'司钟人',known:[first,next]};
const brief=speakerBrief(style,observer);
const line='你赶得好早。刚刚的铃声，你也听见了么？';
const raw=JSON.stringify({line,sources:['k1','k2']});
const origin={session:'s1',turn:3,revision:5,requestId:hash('one')};

test('whitelist output ignores extra private fields and sibling observers, never mutates the grant',()=>{
  const hidden='private-canary';
  const mixed={...observer,secret:hidden,known:[{...first,other:hidden},next],history:[hidden]};
  const [a]=speechOptions([{...style,profile:hidden}],[],[{name:'旁人',known:[hidden]},mixed]);
  assert.deepEqual(a.brief,brief);
  const messages=speakerMessages({...brief,untrusted:hidden});
  assert.equal(messages.length,2);
  assert.deepEqual(JSON.parse(messages[1].content),brief);
  assert.doesNotMatch(JSON.stringify(messages),/private-canary|旁人/);
  a.brief.known.pop();
  assert.equal(mixed.known.length,2);
});
test('only new first hand knowledge grants the opportunity to speak',()=>{
  assert.deepEqual(speechOptions([style],[observer],[observer]),[]);
  assert.deepEqual(speechOptions([style],[],[{...observer,known:[]}]),[]);
  assert.deepEqual(speechOptions([style],[],[]),[]);
  assert.equal(speechOptions([style],[{...observer,known:[first]}],[observer]).length,1);
  assert.throws(()=>speechOptions([style,style],[],[observer]));
  assert.throws(()=>speechOptions([style],[],[observer,observer]));
  assert.throws(()=>speakerBrief(style,{name:'访客',known:[first]}));
});
test('a single natural line, no tool, tags, write protocol, made-up or duplicate reference',()=>{
  assert.deepEqual(readSpeech(brief,raw),JSON.parse(raw));
  for(const line of ['', ' ','<state_delta>{}</state_delta>','<i>text</i>','a\nb','a\u202eb','x'.repeat(161)])
    assert.throws(()=>readSpeech(brief,JSON.stringify({line,sources:['k1']})));
  for(const sources of [[],['k0'],['k3'],['k1','k1'],[1],null])
    assert.throws(()=>readSpeech(brief,JSON.stringify({line,sources})));
  for(const bad of ['not JSON',raw.slice(0,-1),raw+raw,JSON.stringify({...JSON.parse(raw),action:'pay'}),'[]','null'])
    assert.throws(()=>readSpeech(brief,bad));
});
test('receipt binds original speaker, visible facts and turn. Narrator receives the line only',()=>{
  const [opt]=speechOptions([style],[],[observer]);
  const record=speechRecord(origin,opt,raw);
  assert.deepEqual(checkSpeech(record,opt,3,5).cited,brief.known);
  assert.deepEqual(publicLine(record),{name:style.name,line});
  for(const delta of [{session:'another'},{sources:['k1']},{line:'不同的说法'},{turn:2},{revision:6},{speaker:'other'}])
    assert.throws(()=>checkSpeech({...record,...delta},opt,3,5));
  assert.throws(()=>checkSpeech(record,{...opt,brief:{...brief,known:brief.known.slice(0,1)}},3,5));
});
