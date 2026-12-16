// Curated, offline-only package directory. Registration is data. Neither
// the author form nor the simulation accepts a path or executable template.
import {readFileSync,lstatSync} from 'node:fs';
import {bounded,hash,keys,need} from '../../../agent-core/contracts.mjs';
import {compileDirectPack,exampleKey} from '../../../agent-core/managed/direct-pack.mjs';
import {clockText} from '../../../agent-core/managed/rules.mjs';

function read(id) {
  need(/^[a-z][a-z0-9-]{0,39}$/.test(id),'CONSENT_FILE');
  const file=new URL('./'+id+'.json',import.meta.url);
  const stat=lstatSync(file);
  need(stat.isFile()&&stat.size<100000,'CONSENT_FILE');
  return JSON.parse(readFileSync(file,'utf8'));
}
const plain=x=>typeof x==='string'&&x.trim()&&x.length<=240&&!/[<>\p{C}]/u.test(x);
const valid=x=>need(x,'CONSENT_REGISTRATION');
const storyFields=['ready','open','seen','accept','decline','done','other','ended','pending','heard','acted','quiet','next'];

export function installDirectCard(card,load=read){
  bounded(card);
  keys(card,['id','sha','name','note','panels','scenes']);
  valid(/^[a-z][a-z0-9-]{1,63}$/.test(card.id)&&/^[a-f0-9]{64}$/.test(card.sha)&&
    plain(card.name)&&plain(card.note)&&Array.isArray(card.scenes)&&card.scenes.length&&card.scenes.length<=8&&
    Array.isArray(card.panels)&&card.panels.length&&card.panels.length<=16&&
    card.panels.every(p=>Array.isArray(p)&&p.length===2&&p.every(plain))&&
    new Set(card.panels.map(p=>p[0])).size===card.panels.length);
  const presets=[],speakers=[],scenes=new Map(),examples=[],phrases=new Set(),people=new Set(),targets=new Set();
  for(const item of card.scenes){
    keys(item,['file','story']);
    const {file,story}=item;
    need(typeof file==='string'&&/^[a-z][a-z0-9-]{0,39}$/.test(file),'CONSENT_FILE');
    keys(story,storyFields);
    valid(storyFields.every(k=>plain(story[k])));
    const {source:d,presets:items}=compileDirectPack(load(file));
    valid(!scenes.has(d.id)&&!people.has(d.actor.name)&&!speakers.some(s=>s.id===d.actor.id));
    scenes.set(d.id,{d,story});
    people.add(d.actor.name);
    speakers.push(d.actor);
    // Sibling scenarios may be registered later. They cannot invalidate
    // a save, or introduce a second sample for an existing command.
    const sceneHash=hash([card.id,card.sha,card.panels,item,d]);
    for(const p of items){
      const appoint=p.appointment;
      const facts=[['场次',p.label],['请求范围',p.scope]];
      if(appoint)facts.push(['实验起点',appoint.scheduledFor===null?'未定档':
        clockText(appoint.scheduledFor)+(appoint.announced?' 已预告':' 尚未预告')]);
      presets.push({...p,facts,sceneHash});
    }
    for(const a of items[0].rules.actions){
      const data=Object.values(d.steps).find(step=>step.id===a.actionId);
      const phrase=exampleKey(data.example);
      const key=a.actionId+'/'+a.targetId;
      valid(!phrases.has(phrase)&&!targets.has(key));phrases.add(phrase);targets.add(key);
      examples.push([a.actionId,a.targetId,{test:s=>s===phrase}]);
    }
  }
  valid(new Set(presets.map(p=>p.id)).size===presets.length);
  return {id:card.id,sha:card.sha,trialNote:card.note,name:card.name,opening:presets[0].opening,
    adapt:[],ledger:null,facts:[],perspective:null,examples,presets,speakers,scenes,panels:card.panels};
}

let installed;
export function directCards(){
  if(installed)return installed;
  const cards=read('catalog');
  valid(Array.isArray(cards)&&cards.length&&new Set(cards.map(c=>c.id)).size===cards.length&&
    new Set(cards.map(c=>c.sha)).size===cards.length);
  installed=cards.map(c=>installDirectCard(c));
  return installed;
}
export function findDirectCard(id,sha){
  const pack=directCards().find(p=>p.id===id||p.sha===sha);
  if(pack)need(pack.id===id&&pack.sha===sha,'CONSENT_SOURCE_CHANGED');
  return pack;
}

// Fixture rendering is separate from action eligibility. Only the registered
// public projection can select an outcome. Prose and player claims are ignored.
export function fixtureStory(pack,scene){
  const a=scene.agreement;
  const {story,d}=pack.scenes.get(a.id);
  // A quiet follow-up must not narrate a consumed interaction a second time.
  const phase=scene.turn>1&&!scene.receipts.length&&!a.answeredNow?'quiet':
    a.session==='ended'?'ended':a.last===d.steps.other.id?'other':a.used?'done':
    a.choice==='accept'||a.choice==='decline'?a.choice:
      a.choice==='unknown'||a.choice==='invalid'?'pending':
        a.informed?'seen':a.session==='open'?'open':'ready';
  const alt=a.alternate?'继续聊天。':'也可以选择「'+d.steps.other.label+'」。';
  const next=a.session==='ended'?'回顾本场经过，或继续日常对话。':
    a.used?'本次已执行。'+alt:
    a.choice==='accept'?'可预览「'+d.steps.perform.label+'」，确认后才执行。'+alt:
    a.choice&&a.choice!=='unasked'?'本次不能继续询问。'+alt:
    a.informed?'还没收到答复。可选择「'+d.ask+'」。'+alt:
    a.session==='open'?'可先「'+d.steps.inform.label+'」。'+alt:
    a.session==='ready'?story.next:'本场条件尚未满足。';
  const slots={
    time:a.label+' · '+a.at+' · '+a.progress,
    response:[d.actor.name,a.scope,a.response??'尚无明确同意'].join(' · '),
    events:scene.receipts.map(r=>'#'+r.number+' '+r.action).join('，')||'这轮没有新增行动。',
    next
  };
  const panels=pack.panels.map(([label,value])=>'<details><summary>'+label+'</summary><p>'+
    (Object.hasOwn(slots,value)?slots[value]:value)+'</p></details>');
  return story[phase]+'\n\n'+panels.join('\n');
}

export function fixtureWitness(pack,brief){
  const item=[...pack.scenes.values()].find(({d})=>d.actor.name===brief.name);
  valid(item);
  for(const [step,line] of [['perform','acted'],['inform','heard']]){
    const entry=brief.known.find(f=>f.text===item.d.steps[step].observed);
    if(entry)return JSON.stringify({line:item.story[line],sources:[entry.ref]});
  }
  need(false,'CONSENT_NO_WITNESS');
}
