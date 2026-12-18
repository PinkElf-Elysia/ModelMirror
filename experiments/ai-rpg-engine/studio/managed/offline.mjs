// A finite, positive-only stand-in for a model. Unknown, negative or compound
// instructions require a clarification. No match is ever taken as consent.
export async function offlineAction(pack,request) {
  const input=request.messages.find(m=>m.role==='user').content;
  const text=input.trim().replace(/\s+/gu,'').replace(/[。！!]$/u,'');
  const choices=pack.examples.filter(([, ,pattern])=>pattern.test(text));
  const final=content=>({status:'completed',finishReason:'stop',message:{role:'assistant',content}});
  if(choices.length!==1)return final('尚未确定一项明确行动。请写明动作和对象，或从可用行动中选择。');
  const [actionId,targetId]=choices[0];
  const read=request.tools.some(t=>t.function.name==='query_local_state');
  const args=read?{section:'actions'}:{actionId,targetId};
  if(!read) {
    const answer=JSON.parse(request.messages.at(-1).content);
    if(!answer.rows.some(row=>row.actionId===actionId&&row.targetId===targetId))return final('本局未登记这项行动。');
  }
  return {status:'completed',finishReason:'tool_calls',
    message:{role:'assistant',content:null,tool_calls:[{type:'function',id:read?'read':'proposal',
      function:{name:read?'query_local_state':'prepare_action',arguments:JSON.stringify(args)}}]}};
}
