// Offline assistant fixtures only. None of the patterns below participates in
// authorization, arithmetical effects, fact selection or receipt validation.
import {engineStory} from './engine-story.mjs';
import {referral} from './engine-turn.mjs';

const clean=s=>s.trim().replace(/\s+/gu,'').replace(/[。！!]$/u,'');
const numbers={'一':1,'两':2,'二':2,'三':3,'四':4,'五':5,'六':6,'七':7,'八':8};
const vocabulary={
  'invite/witness':/^(?:请|找|邀请|叫|取得)(?:一位|个|来)?(?:织坊邻人|见证人|人|见证)(?:来|帮忙|到场|见证|作证|来作证)?$/u,
  'borrow/cart':/^(?:向布商|跟布商|办理)?借(?:用|一辆|辆|一下|这辆)?(?:手|推)?车$/u,
  'buy/cloth':/^购?买(?:入)?([一二两三四五六七八1-8])份(?:练习用布|布|练习材料|材料|布料)$/u,
  'practice/craft':/^(?:留下|留在工坊|到织坊)?(?:再)?练(?:习)?(?:一次|一回|会儿)?(?:布艺|手艺)?$/u,
  'rest/morning':/^(?:等候|跨日|推进|休息|睡|等|跳)(?:推进)?(?:到|至)?(?:明天|次日|第二天|明早)(?:早上|上午|清晨)?(?:08:30|8:30|八点半|8点半)?$/u,
  'return/cart':/^(?:(?:把)?(?:手车|车)还(?:回去|给布商|上)|归还(?:手车|车)|送还手车|还(?:手)?车)$/u,
  'maintain/tool':/^(?:保养|修复)(?:一下)?(?:裁布尺|工具)$/u,
  'advance/craft':/^(?:申请)?(?:升阶|突破|出师)$/u,
  'learn/lesson':/^(?:学习|登记)(?:一格|一门)?新手艺$/u,
  'craft/bag':/^(?:独立)?(?:做|制作)(?:一个)?布袋$/u,
  'install/till':/^购(?:置|买)收银台$/u,
  'install/rack':/^购(?:置|买)(?:一格)?(?:卡包架|货架)$/u,
  'stock/packs':/^(?:进货|购入两包标准散包)$/u,
  'display/packs':/^(?:上架|摆上货架)$/u,
  'quote/packs':/^报价(?:每包25元)?$/u,
  'exchange/packs':/^(?:确认成交|确认收款并交货)$/u
};
function plan(pack,raw){
  const line=clean(raw),read=/^(?:先)?(?:核对|查清|查询)(?:库存|登记|资料|余额|材料)?(?:之后|后|再)[，,]?/u;
  const parts=line.replace(read,'').split(/(?:[，,、]|然后|接着|之后|并且|并)+/u);
  const steps=[];
  for(const part of parts){
    const fragment=part.replace(/^(?:我)?(?:现在|先|再|还想|想要|想|要|打算|决定|还是|直接)?/u,'');
    const matches=[];
    for(const {actionId,targetId,label,quantity} of pack.presets[0].rules.actions){
      const hit=vocabulary[actionId+'/'+targetId]?.exec(fragment);
      if(hit||fragment===clean(label))matches.push({actionId,targetId,...(quantity&&hit?{quantity:numbers[hit[1]]??Number(hit[1])}:{})});
    }
    if(matches.length!==1)return null;
    steps.push(matches[0]);
  }
  return steps.length<=4?{steps,read:read.test(line)}:null;
}
const answer=content=>({status:'completed',finishReason:'stop',message:{role:'assistant',content}});
const call=(name,args,id)=>({status:'completed',finishReason:'tool_calls',message:{role:'assistant',content:null,
  tool_calls:[{type:'function',id,function:{name,arguments:JSON.stringify(args)},
    extra_content:{google:{thought_signature:'simulated-opaque-signature-'+id}}}]}});
export function engineAssistant(pack,request){
  const input=request.messages.findLast(m=>m.role==='user').content,parsed=plan(pack,input);
  if(request.tools.some(t=>t.function.name===referral.function.name)){
    if(parsed)return call(referral.function.name,{},'review');
    const frame=request.messages[0].content.split('【宿主已核准的本轮资料】\n')[1].split('\n')[0];
    return answer(engineStory(pack,JSON.parse(frame),input));
  }
  if(!parsed)return answer('未识别出完整授权的步骤。请逐一写明要做的事和对象，本次未办理。');
  if(parsed.read&&request.tools.some(t=>t.function.name==='query_local_state'))return call('query_local_state',{section:'actions'},'read');
  if(parsed.read){
    const {rows}=JSON.parse(request.messages.at(-1).content);
    if(!parsed.steps.every(a=>rows.some(r=>r.actionId===a.actionId&&r.targetId===a.targetId)))
      return answer('这组步骤缺少登记依据。');
  }
  return call('prepare_action',{steps:parsed.steps},'proposal');
}
export function engineVoice(brief){
  const item=brief.known.at(-1);
  return JSON.stringify({line:'我记得，'+item.time+' 左右，'+item.text,sources:[item.ref]});
}
