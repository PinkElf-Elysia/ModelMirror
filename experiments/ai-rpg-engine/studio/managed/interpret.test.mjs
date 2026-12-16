import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {hash} from '../../agent-core/contracts.mjs';
import {initialize,interpret} from '../../agent-core/managed/ledger.mjs';
import {createPublishedArchiveCard} from '../published-archive-card.mjs';
import {compilePublishedWorldbook} from '../published-archive-worldbook.mjs';
import {managedAdapter} from './adapter.mjs';
import {bindInterpretation} from './interpret.mjs';
import {scene} from './fixture.mjs';

async function setup(){
  const raw=await readFile(new URL('../../story-hall/normal/normal-c051.json',import.meta.url),'utf8');
  const {configuration:{document}}=JSON.parse(raw);
  const card=createPublishedArchiveCard({document,cardId:'hall-fixture',workId:'work-'+hash('w'),versionId:'version-'+hash('v')});
  const active=managedAdapter(card,hash(raw),'simulation'), old=managedAdapter(card,hash(raw));
  const {rules,binding}=active.resolve('confirmed');
  const s={turns:[],history:[],managed:initialize(binding,'confirmed',rules)};
  return {s,active,old,card,document,rules,raw};
}
test('separate bindings keep the original card and first-round archives unchanged',async()=>{
  const {card,active,old,s,raw}=await setup();
  active.verify(s);
  assert.throws(()=>old.verify(s),/MANAGED_BINDING/);
  assert.throws(()=>managedAdapter(card,hash(raw),'controlled').verify(s),/MANAGED_BINDING/);
  assert.equal(managedAdapter(card,hash(raw+' '),'simulation'),null);
  const input='查看寄修铺';
  assert.deepEqual(active.assemble({history:[]},input),card.assemble({history:[]},input));
  const legacy=old.resolve('confirmed');
  const record={...s,managed:initialize(legacy.binding,'confirmed',legacy.rules)};
  assert.deepEqual(Object.keys(scene(old.assemble(record,input).messages)),['turn','revision','values','receipts']);
  assert.throws(()=>active.verify(record),/MANAGED_BINDING/);
  assert.equal(active.model,undefined);
  assert.equal(active.reply,undefined);
});
test('full card, matched book and real player intent retained once through an optional tool exchange',async()=>{
  const {active,document,s,rules}=await setup();
  const input='请在寄修铺结清甲件的珂尔。';
  s.history=[{role:'user',content:'上轮原话'},{role:'assistant',content:'上轮原文'}];
  const {messages}=active.assemble(s,input);
  assert.equal(messages.at(-1).content,input);
  const brief=scene(messages);
  assert.deepEqual(brief.reasons,[]);
  assert.deepEqual(brief.observers,[{name:'掌柜',known:[]}]);
  const compiled=compilePublishedWorldbook(document)(input);
  const entry=document.worldbook.entries.find(x=>x.id==='entry-1-1');
  assert.ok(compiled.system.includes(entry.body)&&messages[0].content.includes(entry.body));
  const sig={google:{thought_signature:'opaque-only'}},calls=[];
  const model=bindInterpretation({messages,registry:rules.registry,input,dispatch:async(wire,i)=>{
    calls.push(wire);
    return {status:'completed',finishReason:'tool_calls',message:{role:'assistant',content:null,
      tool_calls:[{id:'step-'+i,type:'function',extra_content:sig,
        function:{name:i?'prepare_action':'query_local_state',
          arguments:JSON.stringify(i?{actionId:'pay',targetId:'first'}:{section:'actions'})}}]}};
  }});
  const outcome=await interpret({id:'session-a',binding:s.managed.binding,state:s.managed.state,stateRevision:0},rules,input,model);
  assert.equal(outcome.status,'review');
  assert.equal(calls.length,2);
  assert.equal(calls[0].messages.length,4);
  assert.deepEqual(calls[0].messages.slice(1),messages.slice(1));
  assert.ok(calls[0].messages[0].content.startsWith(messages[0].content));
  assert.deepEqual(calls[1].messages.slice(0,4),calls[0].messages);
  assert.equal(calls[1].messages[5].tool_call_id,'step-0');
  assert.deepEqual(calls[1].messages[4].tool_calls[0].extra_content,sig);
  assert.equal(calls[1].tools.length,1);
  assert.equal(s.managed.stateRevision,0);
  assert.doesNotMatch(JSON.stringify(messages),/当前任务 · 行动解释|opaque-only/);
});
