import {need} from '../../../agent-core/contracts.mjs';
import {purpose} from '../boundary-sample.mjs';

export const size=text=>({chars:Array.from(text).length,bytes:Buffer.byteLength(text,'utf8')});

// Account for all content once. Byte totals for the serialized message arrays
// are separate, since escaping and transport keys are not prompt text.
export function measure(c){
  const {messages,tools,tool_choice}=c.body;
  const kind=purpose(c),buckets={};
  const put=(name,text)=>{if(text)buckets[name]=(buckets[name]||'')+text;};
  const raw=messages[0].content,marker='【宿主已核准的本轮资料】\n';
  const start=raw.lastIndexOf(marker);
  if(start<0)put('instruction',raw);
  else{
    put('card',raw.slice(0,start));
    const pos=raw.indexOf('\n',start+marker.length),stop=pos<0?raw.length:pos;
    put('register',raw.slice(start,stop));
    const remainder=raw.slice(stop);
    const pieces=remainder.split(/(?=\n\n【(?:记忆宫殿·历史资料|剧情记忆 · 仅作历史资料|当前任务 · 行动解释|开局档案 · 资料)】)/u);
    for(const part of pieces)put(part.startsWith('\n\n【当前任务')?'instruction':'derived',part);
  }
  const end=messages.findLastIndex(m=>m.role==='user');
  for(let i=1;i<messages.length;i++){
    const m=messages[i];
    put(i<end?'history':m.role==='tool'?'toolResult':i>end?'toolCall':'input',m.content);
    if(m.tool_calls)put('toolCall',JSON.stringify(m.tool_calls));
  }
  if(tools)put('tools',JSON.stringify({tools,tool_choice}));
  const all=Object.values(buckets).join('');
  const expected=messages.map(m=>(m.content??'')+(m.tool_calls?JSON.stringify(m.tool_calls):'')).join('')+
    (tools?JSON.stringify({tools,tool_choice}):'');
  need(Buffer.byteLength(expected)===Buffer.byteLength(all)&&size(expected).chars===size(all).chars,'UNCOUNTED_INPUT');
  return {kind,...size(all),parts:Object.fromEntries(Object.entries(buckets).map(([k,v])=>[k,size(v)])),
    json:size(JSON.stringify({messages,tools,tool_choice}))};
}

export function compare(baseline,trial){
  need(baseline.length===trial.length&&trial.every((c,i)=>c.kind===baseline[i].kind),'CALL_PLAN_CHANGED');
  const aggregate=rows=>rows.reduce((a,r)=>({chars:a.chars+r.chars,bytes:a.bytes+r.bytes}),{chars:0,bytes:0});
  return {count:trial.length,previous:aggregate(baseline),current:aggregate(trial),
    stages:trial.map((r,i)=>({before:baseline[i],after:r}))};
}
