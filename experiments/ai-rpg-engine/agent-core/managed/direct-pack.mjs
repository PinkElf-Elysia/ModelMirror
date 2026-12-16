// Finite, data-only agreement. The author names the five operations. Only
// this compiler owns their targets, prerequisites, effects and visibility.
import {bounded,clone,hash,need} from '../contracts.mjs';
import {actionKey} from './disclosure.mjs';

export const directVersion='managed-consent/1';
const steps=['start','inform','perform','other','end'];
const check=(ok,path)=>need(ok,'CONSENT_CONFIG:'+path);
const text=(v,path,max=120)=>check(typeof v==='string'&&v.trim()===v&&v.length>0&&v.length<=max&&
  !/[<>\p{C}\p{Zl}\p{Zp}]/u.test(v),path);
const identifier=(v,p)=>check(typeof v==='string'&&/^[a-z][a-z0-9-]{0,39}$/.test(v)&&
  !['prototype','constructor','player'].includes(v),p);
const fields=(v,names,path)=>{
  check(v&&typeof v==='object'&&!Array.isArray(v),path);
  const field=k=>path==='scene'?k:path+'.'+k;
  for(const k of Object.keys(v))check(names.includes(k),field(k));
  for(const k of names)check(Object.hasOwn(v,k),field(k));
};
const time=(x,p)=>check(Number.isSafeInteger(x)&&x>=0&&x<1440,p);
const seen=key=>key==='inform'||key==='perform';
const test=(id,is,reason)=>({kind:'stage',id,is,reason});
const change=(id,to)=>({kind:'stage',id,to});
const entered=test('session','open','请先开始本场，结束后不能继续办理。');
const once=(id,reason)=>test(id,'idle',reason);
const contracts={
  start:[[test('session','ready','需满足本场的前提，且只能开始一次。')],change('session','open')],
  inform:[[entered,once('notice','本场已说明，不再重复。')],change('notice','seen')],
  perform:[[entered,test('notice','seen','请先向本人说明本次请求。'),once('use','本次已完成。')],change('use','done')],
  other:[[entered,once('alternative','已经完成这项替代行动。')],change('alternative','done')],
  end:[[entered],change('session','ended')]
};
function actionsFor(d,actor) {
  return steps.map(k=>{
    const [requires,effect]=contracts[k];
    return {actionId:d[k].id,targetId:seen(k)?actor:'scene',label:d[k].label,
      requires:clone(requires),effects:[clone(effect)]};
  });
}
const initialFor=(scheduled,p)=>!scheduled?'ready':p.scheduledFor===null||!p.announced?'unplanned':
  p.at<p.scheduledFor?'early':'ready';

export function compileDirectPack(data) {
  bounded(data,{bytes:16384,depth:6});
  const s=clone(data);
  fields(s,['format','id','version','label','opening','actor','scope','ask','accepted','declined','timing','steps','cases'],'scene');
  check(s.format===directVersion,'format');identifier(s.id,'id');
  text(s.version,'version',32);text(s.opening,'opening',240);
  for(const k of ['label','scope','ask','accepted','declined'])text(s[k],k);
  check(s.accepted!==s.declined,'declined');
  const actor=s.actor;
  fields(actor,['id','name','voice'],'actor');identifier(actor.id,'actor.id');
  check(actor.id!=='scene','actor.id');text(actor.name,'actor.name',40);text(actor.voice,'actor.voice',160);
  check(['scheduled','free'].includes(s.timing),'timing');
  const scheduled=s.timing==='scheduled',d=s.steps,ids=new Set(),phrases=new Set();
  fields(d,steps,'steps');
  for(const k of steps){
    const a=d[k],path='steps.'+k;
    fields(a,seen(k)?['id','label','example','observed']:['id','label','example'],path);
    identifier(a.id,path+'.id');check(!ids.has(a.id),path+'.id');ids.add(a.id);
    text(a.label,path+'.label',52);text(a.example,path+'.example');
    const phrase=exampleKey(a.example);
    check(phrase&&!phrases.has(phrase),path+'.example');phrases.add(phrase);
    if(seen(k))text(a.observed,path+'.observed',150);
  }
  const actions=actionsFor(d,actor.id),key=k=>actionKey(actions[steps.indexOf(k)]);
  const perspective={kind:'direct',focus:['session','notice','use','alternative'],delays:[],routes:[],
    observers:[{id:actor.id,name:actor.name,when:['session','open'],
      facts:['inform','perform'].map(k=>({after:key(k),text:d[k].observed,timed:true}))}]};
  const labels={accept:s.accepted,decline:s.declined};
  const stages={
    session:{label:'本场进度',values:{unplanned:'未定档或未预告',early:'尚未到点',ready:'准备就绪',open:'已开始',ended:'已结束'}},
    notice:{label:'当事人所见',initial:'idle',values:{idle:'尚未告知',seen:d.inform.observed}},
    use:{label:d.perform.label,initial:'idle',values:{idle:'未执行',done:'已执行一次'}},
    alternative:{label:d.other.label,initial:'idle',values:{idle:'未执行',done:'已执行'}}
  };
  check(Array.isArray(s.cases)&&s.cases.length>=1&&s.cases.length<=8,'cases');
  const cases=new Set(),presets=s.cases.map((p,i)=>{
    const path='cases.'+i;
    fields(p,scheduled?['id','label','at','scheduledFor','announced','answer']:['id','label','at','answer'],path);
    identifier(p.id,path+'.id');check(!cases.has(p.id),path+'.id');cases.add(p.id);
    text(p.label,path+'.label',48);time(p.at,path+'.at');
    if(scheduled){
      if(p.scheduledFor!==null)time(p.scheduledFor,path+'.scheduledFor');
      check(typeof p.announced==='boolean'&&(!p.announced||p.scheduledFor!==null),path+'.announced');
    }
    check(['accept','decline','unknown'].includes(p.answer),path+'.answer');
    const rules={id:s.id,version:s.version,start:p.at,actors:{player:'玩家',[actor.id]:actor.name},
      resources:{},items:{},grants:{},deadlines:{},
      stages:{...stages,session:{...stages.session,initial:initialFor(scheduled,p)}},actions,
      participant:{kind:'direct',actor:actor.id,mode:'fixed',subject:s.scope,ask:s.ask,
        labels,answer:p.answer,request:key('inform'),allow:key('perform')}};
    return clone({id:s.id+'-'+p.id,label:p.label,rules,perspective,speakers:[actor],opening:s.opening,
      scope:s.scope,examples:Object.fromEntries(steps.map(k=>[d[k].id,d[k].example])),
      ...(scheduled?{appointment:{scheduledFor:p.scheduledFor,announced:p.announced}}:{})});
  });
  return {source:s,presets};
}

// Match a bounded offline example only. Never consult prose to grant consent.
export const exampleKey=s=>s.trim().replace(/\s+/gu,'').replace(/[。！!]$/u,'');

// A malformed internal package must not bypass a decision by adding a second
// way to write the same result. Recheck the finite action graph at activation.
export function checkDirectShape(p){
  const d=p.participant, [start,inform,perform,other,end]=p.actions;
  const ok=x=>need(x,'PARTICIPANT_CONFIG');
  ok(!p.window&&!p.offer&&d.mode==='fixed'&&d.kind==='direct'&&
    ['accept','decline','unknown'].includes(d.answer)&&p.actions.length===5&&
    Object.keys(p.stages).length===4&&['ready','unplanned','early'].includes(p.stages.session?.initial)&&
    ['notice','use','alternative'].every(k=>p.stages[k]?.initial==='idle')&&
    [p.resources,p.items,p.grants,p.deadlines].every(t=>!Object.keys(t).length));
  const required={start,inform,perform,other,end};
  const defs=Object.fromEntries(steps.map(k=>[k,{id:required[k].actionId,label:required[k].label}]));
  ok(d.request===actionKey(inform)&&d.allow===actionKey(perform)&&
    hash(p.actions)===hash(actionsFor(defs,d.actor)));
  return {inform,perform};
}
