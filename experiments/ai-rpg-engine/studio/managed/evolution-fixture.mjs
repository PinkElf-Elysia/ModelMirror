// Text fixtures for the offline hall only. They receive the same restricted
// documents as the corresponding tasks and are never used to settle an action.
import {witnessReply,disclosureStory} from './disclosure-fixture.mjs';

export function selectorReply(input){
  // One deliberate difference from the fixed policy on conflicting wishes.
  // This fixture tests plumbing and is not a quality comparison.
  const id=new Map([['今天就想自己看一眼','desk'],['想要正式名额','slot'],
    ['想正式登记，又想尽快离开','slot']]).get(input.goal);
  const option=input.candidates.find(c=>c.id===id);
  return JSON.stringify(option?{choice:option.id,basis:input.evidence.map(f=>f.ref)}:{choice:null,basis:[]});
}

const remarks=new Map([
  ['看到来人登记了本场试灯。','你赶上了。册子上有你这一笔，试灯的时候再拿出来吧。'],
  ['看到自查桌临时开放。','那边腾出一张桌子了。你想过去看看吗？'],
  ['看见来人自己检查了纸灯。','你自己看过灯了，有哪处想再瞧瞧？'],
  ['看到下场的补登窗口开了。','下场还能补登。你想排一会儿队吗？'],
  ['看到来人登记了下一场。','下场的名字已经记上了。我们现在去哪儿？'],
  ['在柜台前看到本单报价到期。','刚才那张价签过时了吧？现在怎么卖？']
]);
export function evolutionWitness(brief){
  const seen=brief.known.filter(f=>f.source==='亲见'&&remarks.has(f.text));
  const latest=seen.slice().sort((a,b)=>b.time.localeCompare(a.time))[0];
  if(!latest||brief.known.some(f=>f.source!=='亲见'))return witnessReply(brief);
  return JSON.stringify({line:remarks.get(latest.text),sources:[latest.ref]});
}

export function evolutionStory(pack,scene,input){
  const rows=Object.fromEntries(scene.values);
  const body=disclosureStory(pack,scene,input);
  const status=rows['本场试灯'],next=rows['后续安排'];
  let addition='';
  if(status){
    const at=rows['所在地点']==='钟楼下';
    if(status==='本场已登记')addition='本场的登记册上已经添了你的名字，纸灯仍在你手里，试灯还没有开始。';
    else if(status==='已截止 · 未登记')addition=at?
      '试灯台把本场的登记册合上了。钟楼下的约还在，错过的是这一次登记。':
      '柜台后的钟声已经过去。照那张贴在门边的告示，本场登记时间已经过了。';
    else if(at) addition=rows['本场登记截止']?'本场登记册还摊着，截止的这一分钟也算在内。':'今天的试灯册没有写截止时间。';
    else addition=rows['本场登记截止']?'门边贴着试灯告示。本场登记到十六点，踩着钟声抵达也算。':'今天的试灯册没有写截止时间。';
    addition+=({
      '已开放自查桌':'一张自查桌空了出来，没人催你坐下。',
      '下场可以补登':'旁边的窗口还接受下场补登，你还没报名。',
      '已自行查灯':'你已在桌边自己看过纸灯，桌上没放任何检验凭据。',
      '下场已登记':'你花了十分钟，把名字留在了下场的登记簿上。'
    })[next]??'';
  }else if(rows['第一单']==='报价失效 · 未成交'){
    addition='本单的报价已经过期。柜台没有进账，架上仍是两包散包。';
  }else if(rows['第一单']==='已报价 · 未成交'){
    addition=rows['本单报价截止']?'这张价签到九点零五分仍然有效。收款前，两包都还在架上。':
      '这笔报价没有截止时间，两包都还在架上。';
  }
  return addition?addition+'\n\n'+body:body;
}
