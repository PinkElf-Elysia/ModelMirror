import test from 'node:test';
import assert from 'node:assert/strict';
import {textEvidence} from './text-evidence.mjs';

const make=(f={},d='',k='x')=>({id:k,model:'x',choices:[{index:0,delta:{content:d},...f}]});
const stop=make({finish_reason:'stop'},'文');
const echo={...make({finish_reason:'stop'}),usage:{total_tokens:5}};
const wire=(frames,done=true)=>frames.map(v=>'data: '+JSON.stringify(v)+'\n\n').join('')+(done?'data: [DONE]\n\n':'');
test('accept a single stop followed by a usage-only frame',()=>{
  assert.equal(textEvidence(wire([stop,{choices:[],usage:{}}]),'文','x').echo,false);
});
test('an accounting echo for the same choice is not a second generation',()=>{
  assert.equal(textEvidence(wire([stop,echo]),'文','x').echo,true);
});
test('reject changed id, different reason, additional text, repeated usage, incomplete or tool streams',()=>{
  for(const frames of [
    [stop,{...echo,id:'y'}],[stop,{...make({finish_reason:'length'}),usage:{}}],
    [stop,{...make({finish_reason:'stop'},'文'),usage:{}}],[stop,echo,echo],
    [make({finish_reason:'length'},'文'),echo],[stop,make({finish_reason:'stop'}),echo],
    [make({finish_reason:'tool_calls'},'文'),echo],[make({},'文'),{choices:[],usage:{}}]
  ])assert.throws(()=>textEvidence(wire(frames),'文','x'));
  assert.throws(()=>textEvidence(wire([stop,echo],false),'文','x'));
  assert.throws(()=>textEvidence(wire([stop,echo]),'字','x'));
});
