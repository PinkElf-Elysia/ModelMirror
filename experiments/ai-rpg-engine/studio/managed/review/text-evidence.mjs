import {need} from '../../../agent-core/contracts.mjs';

// Validate a single text choice. Some providers repeat its finish flag in
// the final accounting-only frame. They must not append anything to it.
export function textEvidence(sse,raw,model) {
  let text='',id=null,done=false,finished=false,echo=false,usage=null;
  const stops=[];
  let frame=0;
  for(const block of sse.replaceAll('\r\n','\n').split('\n\n')){
    const data=block.split('\n').filter(l=>l.startsWith('data:')).map(l=>l.slice(5).trimStart()).join('\n');
    if(!data)continue;
    need(!done,'DATA_AFTER_DONE');
    if(data==='[DONE]'){done=true;continue;}
    const v=JSON.parse(data);
    frame++;
    need(!usage&&(!v.model||v.model===model)&&!v.error&&Array.isArray(v.choices)&&v.choices.length<=1,'UNEXPECTED_FRAME');
    if(v.id){id??=v.id;need(v.id===id,'STREAM_ID');}
    const c=v.choices[0];
    if(c){
      const d=c.delta;
      need(c.index===0&&d&&(!d.role||d.role==='assistant')&&!d.tool_calls&&!d.function_call&&
        !c.error&&(d.content==null||typeof d.content==='string'),'NOT_TEXT');
      if(finished){
        need(!echo&&v.usage&&c.finish_reason==='stop'&&!d.content&&
          Object.keys(d).every(k=>k==='content'||k==='role'),'DATA_AFTER_FINISH');
        echo=true;
      }
      if(c.finish_reason!=null){
        need(c.finish_reason==='stop'&&(!c.native_finish_reason||c.native_finish_reason==='STOP'),'TEXT_TRUNCATED');
        finished=true;
        stops.push({frame,usage:!!v.usage,added:(d.content??'').length});
      }
      text+=d.content??'';
    }else need(finished&&!!v.usage,'EMPTY_CHOICE');
    if(v.usage)usage=v.usage;
  }
  need(done&&finished&&usage&&text.trim()&&text===raw,'INCOMPLETE_STREAM');
  return {frameCount:frame,stops,id,echo,done,finishReason:'stop',costUSD:usage.cost??null};
}
