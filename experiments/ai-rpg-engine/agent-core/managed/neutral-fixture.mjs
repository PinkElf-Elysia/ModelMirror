// A third, synthetic setting. It has no time, cash, inventory or commerce.
import {hash} from '../contracts.mjs';
import {createRules} from './rules.mjs';
import {createDisclosures} from './disclosure.mjs';
import {initialize,recordOperation,transition} from './ledger.mjs';

export const clause=(id,is)=>({kind:'stage',id,is,reason:'次序不符'});
export const stage=(...values)=>({label:'进度',initial:values[0],values:Object.fromEntries(values.map(v=>[v,v]))});
export const move=(actionId,is,to,targetId='note')=>({actionId,targetId,label:actionId,
  requires:[clause(targetId,is)],effects:[{kind:'stage',id:targetId,to}]});
export const blueprint=()=>({
  definition:{id:'archive',version:'1',start:60,actors:{player:'记录员',peer:'使者',reader:'收件人'},
    deadlines:{},resources:{},grants:{},items:{},
    stages:{log:stage('empty','ready'),note:stage('idle','sealed','delivered','shared'),rumor:stage('idle','shared')},
    actions:[move('post','empty','ready','log'),move('file','idle','sealed'),move('pass','sealed','delivered'),
      move('unfold','delivered','shared'),move('say','idle','shared','rumor')]},
  profile:{focus:[],delays:[],observers:[
    {id:'peer',name:'使者',when:['log','ready'],facts:[{after:'post/log',text:'看到新通告。'}]},
    {id:'reader',name:'收件人',when:['log','ready'],facts:[]}],
    routes:[{stage:'note',send:'file/note',deliver:'pass/note',open:'unfold/note',topic:'news',recipient:'reader',
      proof:{after:'post/log',text:'合唱团周四集合。'},speaker:'peer'},
      {stage:'rumor',topic:'news',send:'say/rumor',recipient:'reader',claim:'集合取消了。'}]},
  styles:[{id:'peer',name:'使者',voice:'简洁'},{id:'reader',name:'收件人',voice:'轻声'}]
});
export function neutral({definition,profile,styles}=blueprint()){
  const rules={...createRules(definition),disclosures:createDisclosures(definition,profile,styles)};
  const binding={adapterId:'archive',adapterVersion:'5',stateSchemaVersion:'1',rulesVersion:'1',
    manifestHash:rules.hash,sourceHash:hash('archive'),effectiveContextHash:rules.disclosures.hash};
  let ledger=recordOperation({...initialize(binding,'base',rules),voices:{lines:[],draft:null}},'enabled',hash('start'),{});
  let op=0,turn=1,session='one';
  async function send(kind,values){
    const out=await transition({ledger,rules,sessionId:session,turnCount:turn,kind,
      data:{operationId:'op-'+(++op),...values}});
    ledger=out.ledger;
    return out.result;
  }
  const propose=(actionId,targetId='note')=>send('propose',{action:{actionId,targetId}});
  const stamp=()=>({proposalId:ledger.review.proposalId,proposalHash:ledger.review.proposal.hash});
  const run=async(...args)=>{
    const review=await propose(...args);
    if(review.status!=='review')throw Error(review.reason);
    return send('confirm',stamp());
  };
  const line=(text='周四有彩排吗？')=>{
    const line={turn:2,speaker:'peer',name:'使者',line:text,revision:1,key:hash(text)};
    ledger=recordOperation({...ledger,voices:{lines:[line],draft:null}},'line-'+(++op),hash(text),{});
  };
  return {rules,binding,send,stamp,propose,run,line,get ledger(){return ledger;},set ledger(v){ledger=v;},
    next(){turn++;},branch(){session='two';},get turn(){return turn;}};
}
