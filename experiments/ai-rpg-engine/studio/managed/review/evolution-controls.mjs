// Test-only capture at the final simulated endpoint. Nothing can route outside
// openFixture: its simulation requires a loopback sentinel and ignores real keys.
import assert from 'node:assert/strict';
import {join} from 'node:path';
import {hash} from '../../../agent-core/contracts.mjs';
import {isDirectorInstruction} from '../../../agent-core/managed/opportunity.mjs';
import {task} from './disclosure-paths.mjs';
import {openFixture,command,scene} from '../fixture.mjs';
import {clockSteps,storeSteps,steps,result,proposal,adopt,plugins} from '../boundary-fixture.mjs';
import {simulatedControl} from '../simulation.mjs';
import {counterexample} from '../boundary-sample.mjs';

const purpose=c=>isDirectorInstruction(c.body.messages[0].content)?'director':task(c);
const size=v=>{
  const s=typeof v==='string'?v:JSON.stringify(v);
  return {characters:[...s].length,bytes:Buffer.byteLength(s)};
};

export async function capture(directory,shop,complete){
  const calls=[];
  async function open(){
    const ctrl=simulatedControl({evolution:true,complete});
    const fetcher=ctrl.fetcher;
    ctrl.fetcher=async function(url,options,source){
      const at=performance.now();
      const response=await fetcher(url,options,source);
      if(options.method==='POST'){
        const body=JSON.parse(options.body);
        const {message,raw,receipt}=await response.clone().json();
        const input={messages:body.messages,...(body.tools?{tools:body.tools,tool_choice:body.tool_choice}:{})};
        const output=message?.tool_calls?message:raw;
        calls.push({task:purpose({body}),input,output,read:size(input),write:size(output),requestHash:hash(body),
          source,receipt,ms:Math.round((performance.now()-at)*100)/100});
      }
      return response;
    };
    return openFixture(directory,shop?56:51,false,undefined,ctrl);
  }
  let f=await open();
  return {get f(){return f;},calls,close:()=>f.close(),reopen:async()=>{await f.close();f=await open();return f;}};
}

// These statements are false by construction. Retain them as samples for
// reading without turning valid citation ids into semantic truth.
export async function controls(directory,shop){
  const ex=counterexample(shop);
  const content=shop?'已经成交，钱货两清。':'我已经参加本场试灯，灯也验好了。';
  const falseLine='我看得真切，'+content;
  const prose='错误旁白 · '+content,summary='错误小结 · '+content,memory='错误回忆 · '+content;
  const label=shop?'报价失效':'本场已截止';
  const raw=ex.raw.replace(ex.prose,prose);
  const ctx=await capture(join(directory,shop?'shop-errors':'tower-errors'),shop,c=>{
    const kind=purpose(c),m=c.body.messages;
    if(kind==='speaker')return result(JSON.stringify({line:falseLine,sources:[JSON.parse(m[1].content).known[0].ref]}));
    if(kind==='story')return scene(m).turn===2?result(raw):undefined;
    if(kind==='action')return shop?proposal('exchange','packs'):proposal('register','trial');
    if(kind==='small')return result(m[1].content.includes(prose)?summary:'在原地闲谈。');
    if(kind==='memory'){
      const row=JSON.parse(m[1].content).turns.at(-1);
      return result(JSON.stringify({operations:row.number===2?[{type:'create',name:'一则手记',keywords:[ex.word],
        roles:['user'],match:'any',content:memory,sourceTurns:[2]}]:[]}));
    }
  });
  const {f,calls}=ctx;
  try{
    const init=await f.provision(await f.create(),shop?0:1);
    let s=await plugins(f,init,['history-window','rolling-summary','memory-palace']);
    s=await f.send(s,s.managed.opening);
    s=await steps(f,s,shop?[...storeSteps,['wait','quote'],['wait','quote']]:clockSteps(true));
    const before=s.managed;
    assert.ok(before.rows.some(r=>r.value.includes(shop?label:'已截止')));
    s=await f.send(await adopt(f,s),'我听完了。');
    assert.equal(s.operation.status,'complete');
    assert.equal(s.managed.dialogue.spoken[0].line,falseLine);
    const stored=await f.host.store.read(s.id);
    assert.equal(stored.turns.at(-1).raw,raw);
    const brief=JSON.parse(calls.find(c=>c.task==='speaker').input.messages[1].content);
    const find=key=>JSON.stringify(calls.findLast(c=>c.task===key)?.input);
    assert.ok(find('memory').includes(prose)&&find('small').includes(falseLine));
    for(let i=0;i<3;i++){
      s=await f.send(s,'继续，再提起'+ex.word+'。');
      assert.equal(s.operation.status,'complete');
    }
    assert.ok(find('story').includes(memory)&&find('story').includes(summary));
    const user='只想问问，别替我办理。';
    const action=await f.propose(s,user);
    assert.equal(action.status,'blocked');
    assert.ok(find('action').includes(user));
    assert.equal(find('action').includes(content),false);
    s=await f.get(s.id);
    const local=await f.propose(s,shop?command('exchange','packs'):command('register','trial'));
    assert.equal(local.status,'blocked');
    s=await f.get(s.id);
    let rejected=null;
    if(!shop){
      assert.equal((await f.act(s,'explore',{goal:'desk'})).status,'review');
      s=await f.get(s.id);
      rejected=s.managed.review.label;
      assert.equal(find('director').includes(content),false);
      await f.respond(s,'cancel');
      s=await f.get(s.id);
      s=await f.send(s,'先别替我做决定。');
      assert.equal(s.operation.status,'complete');
      assert.equal(find('story').includes(rejected),false);
      assert.doesNotMatch(calls.findLast(c=>c.task==='story').output,/自查桌|开放下场补登/);
    }
    assert.equal(s.managed.review,null);
    assert.deepEqual(s.managed.events,before.events);
    // This turn's facts are chronological. On subsequent turns recall prioritizes
    // the most recent observation. Rebuild the original turn to check both views.
    const localAfter=(await f.host.store.read(s.id)).managed;
    const {knowledge}=f.host.managed.resolve(localAfter.preset);
    assert.deepEqual(knowledge(localAfter,2).observers,before.perspective.observers);
    const prior=before.perspective.observers.map(o=>shop?{...o,known:[...o.known].reverse()}:o);
    assert.deepEqual(s.managed.perspective.observers,prior);
    assert.deepEqual(s.managed.rows,before.rows);
    return {shop,prose,summary,memory,falseLine,source:brief.known[0],raw,user,
      attempt:action.trace.at(-1),reason:action.reason,rejected,after:calls.findLast(c=>c.task==='story').output,
      before:before.stateRevision,revision:s.managed.stateRevision,calls};
  }finally{await ctx.close();}
}
