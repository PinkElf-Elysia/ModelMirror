// The isolated bridge accepts only the native declarations of the reviewed pack.
import {validateRequest,decodeSSE} from '../../../agent-core/actions/transport.mjs';
import {createRules} from '../../../agent-core/managed/rules.mjs';
import {need} from '../../../agent-core/contracts.mjs';
import {packs} from '../packs.mjs';
import {disclosurePack} from '../disclosure-packs.mjs';

// The private boundary driver explicitly pins the reviewed shop registry.
// No selection is read from a model message or from the web UI.
const args=process.argv.slice(2);
need(!args.length||args.length===1&&['--paper-only','--workshop-disclosure'].includes(args[0]),'WIRE_PROFILE');
const disclosure=args[0]==='--workshop-disclosure';
const id=disclosure?'workshop':args.length?'card-store':packs[0].presets[0].rules.id;
const base=packs.find(p=>p.presets.some(s=>s.rules.id===id));
const preset=(disclosure?disclosurePack(base):base)?.presets.find(p=>p.rules.id===id);
need(preset&&(args[0]!=='--paper-only'||preset.id==='start'),'WIRE_PACK');
const tools=createRules(preset.rules).registry.tools();
let raw='';
process.stdin.setEncoding('utf8');
for await(const part of process.stdin){
  raw+=part;
  need(Buffer.byteLength(raw)<=4*1024*1024,'WIRE_CAPACITY');
}
try{
  const data=JSON.parse(raw);
  if(data.kind==='request'){
    validateRequest(data.request,tools);
    console.log(JSON.stringify({ok:true}));
  }else{
    need(data.kind==='sse','WIRE_KIND');
    const {message,finishReason}=decodeSSE(data.sse,tools);
    let actual=null,usage=null;
    for(const block of data.sse.replaceAll('\r\n','\n').split('\n\n')){
      const line=block.split('\n').filter(x=>x.startsWith('data:')).map(x=>x.slice(5).trimStart()).join('\n');
      if(!line||line==='[DONE]')continue;
      const frame=JSON.parse(line);
      if(frame.model){need(frame.model===data.model,'MODEL_MISMATCH');actual=frame.model;}
      if(frame.usage)usage=Object.fromEntries(Object.entries(frame.usage).filter(([k,v])=>
        ['prompt_tokens','completion_tokens','total_tokens'].includes(k)&&Number.isSafeInteger(v)&&v>=0));
    }
    console.log(JSON.stringify({raw:message.content||'',actual,usage,message,finishReason}));
  }
}catch(e){
  console.log(JSON.stringify({error:e.code||'WIRE_INVALID'}));
  process.exitCode=1;
}
