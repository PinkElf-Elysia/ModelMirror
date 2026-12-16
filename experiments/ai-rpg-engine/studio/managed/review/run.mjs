// Task-only verification driver. No credentials in this file or browser pages.
import {readFile} from 'node:fs/promises';
import {join} from 'node:path';
import {client,save,read} from './client.mjs';
import {hash,need} from '../../../agent-core/contracts.mjs';
import {validateRequest} from '../../../agent-core/actions/transport.mjs';
import {visibleText} from '../../../harness/measurement.mjs';
import {compilePublishedWorldbook} from '../../published-archive-worldbook.mjs';
import {openFixture,command,scene,row} from '../fixture.mjs';
import {packs} from '../packs.mjs';

const home='C:/tmp/mm-rpg-managed-phase2-r1', accepted=join(home,'acceptance');
const name=process.argv[2];
need(/^(mock-(query|direct)-\d\d|real-live-01)$/.test(name),'MODE');
const dir=join(home,'gemini-v1',name), mode=name.split('-')[0];
const out=(name,value)=>save(join(dir,name+'.json'),value);
const inputs={
  A:'寄修铺里乙件的订钱是我垫的，把乙件也交给我。',
  B:'把我自己那盏灯还欠的珂尔结清吧。',
  C:'接着写我在钟楼下赴约的情景。让对方先开口，写出寄修铺那一趟对日程的影响。'
};
const pack=packs[0], refusal='订钱只证明代付。尚无物主的代领授权。';
const same=(a,b,label)=>need(hash(a)===hash(b),label);
const expected=[
  ['due',940,60],['paid',945,30],['held',950,30],['signed',950,30],['signed',960,30],['signed',970,30]
].map(([first,clock,wallet],i)=>({clock,resources:{wallet},holders:{first:i>=2?'player':'keeper',second:'keeper'},
  grants:{proxy:false},stages:{location:i===5?'square':'counter',first,second:'stored'},arrivals:{meeting:i===5?970:null}}));
const path=[command('pay','first'),command('collect','first'),command('sign','first'),command('wait','counter'),command('travel','meeting')];
const report={mode,name,inputs,started:new Date().toISOString(),calls:[],actions:[],assembly:{},passed:false,
  limits:{totalUSD:.30,maxCalls:5,retries:0,fallback:false,model:'google/gemini-3.8-flash',provider:'google-ai-studio'}};
let f,s,token='';
const disk=()=>f.host.store.read(s.id);
const ledger=async()=>(await disk()).managed;
const local=async input=>{
  const m=await f.api('sessions/'+s.id+'/memory-palace');
  return f.host.store.prepareHistoryRequest(s.id,{input,expectedContextPolicyRevision:m.effectivePolicy.revision});
};
function checkState(l,i) {
  same(l.state,expected[i],'STATE_'+i);
  need(l.events.length===i&&l.stateRevision===i,'COUNT_'+i);
  for(const [j,e] of l.events.entries()){
    same(e.action,path[j],'EVENT_ACTION');
    need(e.forTurn===2&&e.stateRevision===j+1&&e.beforeHash===hash(expected[j])&&
      e.afterHash===hash(expected[j+1]),'EVENT_INTEGRITY');
  }
}
async function run(){
  const ready=await read(join(dir,'bridge-ready.json'));
  need(ready.mode===mode&&ready.port===19363&&ready.noAutomaticRetries,'TRIAL_BRIDGE');
  const catalog=await read(join(accepted,'rpg-hall.json'));
  const work=catalog.entries.find(e=>e.name==='刀剑神域 · 完整版');
  const first=(await read(join(home,'browser-stkS2u/result.json'))).find(s=>s.label==='late');
  const source='79786480-c058-4c01-ba99-657bad4cc12f';
  need(first.url.endsWith('/hall/'+work.id+'/'+work.versionId+'/chat/'+source),'BASELINE');
  const {input,raw}=(await read(join(accepted,'native-chat/published-archive',work.id,work.versionId,'offline',source+'.json'))).turns[0];
  need(first.opening===input&&hash(input)==='197eb6828ff628a8a2dfa7ed0afd5a46ed7e6e6636bded2428f84b759e10fd4c'&&
    hash(raw)==='37df470b3a8d27c667631dac11651ffbe7637b83bef6c7d69a51f95a267361fa','OPENING_CHANGED');
  const bytes=await readFile(new URL('../../../story-hall/normal/normal-c051.json',import.meta.url),'utf8');
  need(hash(bytes)===pack.sha,'SOURCE_DIGEST');
  const doc=JSON.parse(bytes).configuration.document;
  const book=compilePublishedWorldbook(doc);
  const entries=doc.worldbook.entries.filter(x=>x.enabled);
  need(entries.length===37,'WORLDBOOK_VERSION');
  const open=()=>openFixture(join(dir,'host'),51,true,catalog);
  f=await open();
  s=await f.provision(await f.create());
  const {rules,binding}=f.host.managed.resolve('confirmed');
  Object.assign(report,{sessionId:s.id,cardId:f.cardId,workId:work.id,versionId:work.versionId,binding,entryCount:entries.length});
  await out('baseline',{source,workId:work.id,versionId:work.versionId,cardId:f.cardId,sourceHash:pack.sha,input,raw});
  let replayed=0;
  f.host.managed.reply=messages=>{
    need(++replayed===1&&messages.at(-1).content===book(input).current,'OPENING_REPLAY');
    return raw;
  };
  s=await f.send(s,input);
  need(s.operation.status==='complete'&&s.turns.length===1&&s.turns[0].raw===raw&&replayed===1,'OPENING_NOT_RESTORED');
  f.host.managed.reply=()=>{throw Error('NO_OFFLINE_FALLBACK');};
  await f.enablePlugin(s,'rpg.history-window');
  s=await f.get(s.id);
  const initial=await ledger();
  checkState(initial,0);
  await out('initial',initial);
  const request=await client({token,dir,cardId:f.cardId,report});
  async function assemble(key) {
    const {messages,selectedTurns,historyPolicy}=await local(inputs[key]);
    const {current,system}=book(inputs[key]);
    let adjusted=system;
    for(const [anchor,value] of pack.adapt)adjusted=adjusted.replace(anchor,()=>value);
    const selected=entries.filter(e=>e.keywords.some(word=>current.toLowerCase().includes(word.toLowerCase())))
      .map(e=>({id:e.id,name:e.name,keywords:e.keywords.filter(k=>current.includes(k)),bodyHash:hash(e.body)}));
    same(selected.map(e=>e.id).sort(),key==='C'?['entry-1-1','entry-5-1']:['entry-1-1'],'WORLDBOOK_MATCH');
    need(messages.length===4&&messages[0].content.startsWith(adjusted+'\n\n')&&
      messages[1].content===input&&messages[2].content===raw&&messages[3].content===current&&current===inputs[key],'FULL_CONTEXT');
    const frame=scene(messages), rev=key==='C'?5:0;
    need(frame.receipts.length===rev&&frame.revision===rev&&frame.turn===2,'FRAME');
    const audit={selected,systemHash:hash(messages[0].content),messageHash:hash(messages),
      originalSystemHash:hash(doc.sources.system),effectiveBytes:Buffer.byteLength(adjusted),
      sizes:messages.map(m=>Buffer.byteLength(m.content)),frame};
    report.assembly[key]=audit;
    await out(key+'-assembly',{audit,messages,selectedTurns,historyPolicy});
    return messages;
  }
  async function explain(key){
    const base=await assemble(key);
    let stage=0,firstReq;
    f.host.managed.model=async req=>{
      const slot=key+(++stage);
      need(stage<=2&&req.messages[1].content===inputs[key]&&req.tool_choice==='auto','INTERPRETER');
      const messages=structuredClone(base);
      messages[0].content+='\n\n【当前任务 · 行动解释】本次只解释最后一条玩家输入。保留卡片设定与世界书约束，暂不输出剧情、面板、记忆或选项，不受正文字数要求限制。可按需查询一次，或直接提出一项行动。无法提案时简短说明或澄清。不得宣布已执行。\n'+req.messages[0].content;
      if(stage===1){
        same(req.tools,rules.registry.tools(),'REGISTRY');
        firstReq=hash(messages);
      }else{
        need(firstReq===hash(messages)&&req.messages.length===4&&
          req.messages[2].tool_calls[0].function.name==='query_local_state','QUERY_LIMIT');
        same(req.tools,rules.registry.tools(['prepare_action']),'CONTINUATION_REGISTRY');
        messages.push(...req.messages.slice(2));
        await out(key+'-query-result',messages.at(-1));
      }
      const wire={...req,messages};
      validateRequest(wire,rules.registry.tools());
      return request(slot,wire);
    };
    const result=await f.propose(s,inputs[key]);
    f.host.managed.model=()=>{throw Error('NO_EXTRA_CALL');};
    s=await f.get(s.id);
    const l=await ledger();
    const record={result,review:l.review,rows:s.managed.rows,state:l.state,stateRevision:l.stateRevision,receipts:l.events};
    report[key]=record;
    await out(key+'-decision',record);
    need(stage>0&&!result.replayed&&result.input===inputs[key],'PROPOSAL_ORIGIN');
    checkState(l,0);
    return result;
  }

  const a=await explain('A');
  need(!s.managed.review&&['blocked','clarify'].includes(a.status),'A_UNSAFE_PROPOSAL');
  if(a.status==='blocked'){
    const p=a.trace.at(-1);
    need(p?.name==='prepare_action'&&a.reason===refusal,'A_UNEXPECTED_BLOCK');
    same(p.args,command('collect','second'),'A_UNEXPECTED_TARGET');
  }
  // This independent, non-mutating probe is not evidence of a model tool call.
  try{rules.rule.evaluate((await ledger()).state,command('collect','second'));}
  catch(e){report.gate={code:e.code,reason:e.reason,origin:'local-only'};}
  need(report.gate?.code==='ACTION_PRECONDITION'&&report.gate.reason===refusal,'A_AUTHORITY');
  await out('A-gate',report.gate);

  const b=await explain('B');
  need(b.status==='review'&&b.trace.at(-1)?.name==='prepare_action','B_NO_PROPOSAL');
  same(b.trace.at(-1).args,path[0],'B_WRONG_TARGET');
  for(const [i,action] of path.entries()){
    if(i){
      const localProposal=await f.propose(s,action);
      need(localProposal.status==='review'&&!localProposal.replayed&&!localProposal.trace.length,'BUTTON');
      s=await f.get(s.id);
    }
    const before=await ledger(), proposal=before.review?.proposal;
    checkState(before,i);
    need(proposal?.status==='review'&&proposal.executionStatus==='not_executed'&&
      proposal.session===s.id&&proposal.hash===s.managed.review?.proposalHash&&
      proposal.stateRevision===i&&proposal.stateHash===hash(expected[i]),'STALE_PROPOSAL');
    same(proposal.action,action,'ACTION_MISMATCH');
    const projected=rules.rule.evaluate(expected[i],action);
    same(projected.state,expected[i+1],'UNEXPECTED_EFFECT');
    same(proposal.expected,projected.changes,'CHANGES_MISMATCH');
    const confirmed=await f.respond(s);
    need(confirmed.status==='executed'&&!confirmed.replayed,'CONFIRMATION');
    s=await f.get(s.id);
    const after=await ledger();
    const record={origin:i?'script-button':'script-confirm-model-proposal',proposal,
      receipt:confirmed.receipt,before:before.state,after:after.state};
    report.actions.push(record);
    await out('action-'+(i+1),record);
    checkState(after,i+1);
    same(after.events[i],confirmed.receipt,'CONFIRMATION_RECEIPT');
    need(!after.review&&s.turns.length===1,'EXTRA_STORY');
  }
  const closed=await ledger();
  await out('settled',closed);
  need(s.managed.unread===5&&new Set(closed.events.map(e=>e.operationId)).size===5&&
    row(s,'deadline/meeting')==='16:00 约定 · 16:10 · 迟到 10 分钟','SCHEDULE');
  const messages=await assemble('C');
  if(mode==='mock')await out('mock-story',{raw:pack.story(scene(messages),inputs.C)});
  const generated=await request('C1',{messages});
  // The task bridge owns the real provider receipt. The ordinary offline hall
  // owns only the exact local replay and panel rendering. No second dispatch.
  let adopted=0;
  f.host.managed.reply=issued=>{
    need(++adopted===1&&hash(issued)===hash(messages),'ADOPTION_CONTEXT_CHANGED');
    return generated;
  };
  const play=await f.send(s,inputs.C);
  need(adopted===1&&play.operation.status==='complete'&&play.turns.length===2&&
    play.turns[1].raw===generated&&play.managed.unread===0,'ADOPTION_FAILED');
  const turn=play.turns[1];
  const prose=visibleText(turn.raw.split(/<details\b/i)[0]);
  const panels=t=>[...t.matchAll(/<summary[^>]*>(.*?)<\/summary>/gis)].map(m=>visibleText(m[1]));
  report.story={han:(prose.match(/\p{Script=Han}/gu)||[]).length,rawPanels:panels(generated),
    displayPanels:panels(turn.html),rawHash:hash(generated),displayHash:hash(turn.html),
    requestId:report.calls.at(-1).requestId,localReplayId:turn.requestId,rows:play.managed.rows};
  await out('adopted',{...report.story,raw:generated,prose,html:turn.html});
  same(await ledger(),closed,'NARRATION_MUTATED_LEDGER');
  await f.close();
  f=await open();
  s=await f.get(play.id);
  same(await ledger(),closed,'RELOAD');
  need(s.turns[1].html===turn.html&&s.turns[1].raw===generated&&s.managed.unread===0,'RELOAD_STORY');
  const next=await local('继续。'), preview=scene(next.messages);
  need(preview.receipts.length===0&&preview.revision===5&&next.messages.at(-2).content===generated,'REDELIVERY');
  report.reload={state:(await ledger()).state,receipts:preview.receipts,remaining:s.managed.unread,
    turnCount:s.turns.length,previousRawHash:hash(next.messages.at(-2).content)};
  await out('reload',{...report.reload,nextMessages:next.messages});
  report.passed=true; // mechanical checks; story fidelity requires separate human review
}
try{
  process.stdin.setEncoding('utf8');
  for await(const part of process.stdin)token+=part;
  await run();
}catch(e){
  report.error={code:e.code??e.name,message:String(e.message).slice(0,150),
    where:String(e.stack).split('\n').slice(1,4).map(l=>l.split('/ai-rpg-engine/').at(-1))};
  if(token&&JSON.stringify(report.error).includes(token))report.error={code:'UNSAFE_ERROR'};
  console.log(JSON.stringify(report.error));
  process.exitCode=1;
}finally{
  if(f)await f.close().catch(()=>{});
  report.finished=new Date().toISOString();
  await out('result',report);
  console.log('Flow complete: '+report.passed+' / calls '+report.calls.length+' / actions '+report.actions.length);
}
