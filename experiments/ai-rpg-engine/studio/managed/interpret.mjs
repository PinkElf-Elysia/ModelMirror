import {clone,hash,need} from '../../agent-core/contracts.mjs';
import {validateRequest} from '../../agent-core/actions/transport.mjs';

const task='【当前任务 · 行动解释】仅解释最后一条玩家输入。保留原卡与世界书的事实约束。本阶段不写正文、面板或记忆，不执行叙事长度要求。可以先查询一次或直接提出一项行动。不能授予资格或确认执行。信息不足时简短澄清。';

// Assemble the normal history, plugins and book exactly once in the session
// lock. The optional continuation reuses the frozen prefix and native metadata.
export function bindInterpretation({messages,registry,input,dispatch,engine=false}) {
  const base=clone(messages), all=registry.tools();
  need(base.at(-1)?.role==='user' && typeof input==='string' && !!input.trim() &&
    input.length<=2000,'ACTION_INPUT');
  let previous=null,index=0;
  return async request=>{
    need(index<2&&request.messages.length===2+2*index&&request.messages[1].content===input &&
      request.messages[0].role==='system','MANAGED_ACTION_STAGE');
    const expected=index?registry.tools(['prepare_action']):all;
    need(hash(expected)===hash(request.tools),'MANAGED_TOOL_SCOPE');
    if(index===0)base[0].content+='\n\n'+(engine?task.replace('一项行动','一组有序行动'):task)+'\n'+request.messages[0].content;
    else need(previous?.tool_calls?.[0]?.function?.name==='query_local_state' &&
      hash(previous)===hash(request.messages[2]),'MANAGED_QUERY_CHAIN');
    const wire=validateRequest({...request,messages:[...base,...request.messages.slice(2)]},all);
    const result=await dispatch(wire,index++);
    previous=clone(result.message);
    return result;
  };
}
