import {simulatedSpeech} from './voice-fixture.mjs';

// Deterministic offline dialogue. Its entire input is the speaker's wire view.
export function witnessReply(brief){
  const first=source=>brief.known.find(f=>f.source===source);
  const reply=(line,...facts)=>JSON.stringify({line,sources:facts.map(f=>f.ref)});
  const slip=first('出示凭据'),claim=first('玩家口述'),quote=brief.known.find(f=>f.source.startsWith('转交原话 · '));
  if(quote&&slip)return reply('原来问的是一包二十五。只凭这句话，我还看不出后来买了没有。',slip,quote);
  if(first('亲收'))return reply('封口还好好的。要现在一起看吗？',first('亲收'));
  if(claim&&slip)return reply('你刚才说还没签收，可这上面明明有签收的记录。是我听岔了吗？',claim,slip);
  if(claim)return reply('听你的意思，东西拿到了，手续却还差一步？',claim);
  if(slip)return reply('我看到签收的凭据了。后来路上还顺利吗？',slip);
  // The legacy sample expects the original quote before any later purchase.
  // Keep the R5 brief in recency order and preserve each original citation.
  const offer=brief.known.find(f=>f.source==='亲见'&&f.text.includes('店主报价'));
  return simulatedSpeech(offer?{...brief,known:[offer,...brief.known.filter(f=>f!==offer)]}:brief);
}

const messages={
  tell:'你把说法告诉了赴约者。长椅旁的人收回看向灯绳的目光，没有接过那盏灯。',
  show:'你只把甲件的签收一栏转向对方。纸角在风里微微抖动，另一端仍捏在你的指间。',
  seal:'你把报价和顾客的原话写在同一张便笺上，折好封口，留在柜台里侧。画师还没有拿到它。',
  deliver:'画师走到柜前，接过封套。封口还在，里面的内容并没有露出来。',
  open:'便笺在柜面铺开。画师把当时的报价和引语逐行看过，纸上的记录就停在顾客说完那句话的地方。'
};
export function disclosureStory(pack,scene,input){
  const pending=scene.disclosures??[];
  const register=Object.fromEntries(scene.values);
  const paper=register['给画师的便笺'];
  const step=pending.map(d=>messages[d.kind]).join('\n\n');
  if(paper&&paper!=='未封存'){
    const text=step||'柜台边传来一阵轻轻的纸响。你低头望了望营业簿，之前的交接有迹可循。';
    const order=register['第一单'];
    return text+'\n\n营业簿上，这一单仍记作「'+order+'」。\n\n'+
      '<details open><summary>此刻与当班</summary><p>纸汐卡店 · 柜台前</p></details>\n\n'+
      '<details><summary>位置、联络与关系</summary><p>给画师的便笺 · '+paper+'</p></details>\n\n'+
      '<details><summary>记忆账</summary><p>'+paper+'，原报价与交接后的进展分开记录。</p></details>\n\n'+
      '<details><summary>下一步行动</summary><p>核对交接记录，或继续交谈。</p></details>';
  }
  return (step?step+'\n\n':'')+pack.story(scene,input,true);
}
