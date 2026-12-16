// Offline negative controls. Nothing here is imported by the online runtimes.
import {speakerInstruction} from '../../agent-core/managed/speech.mjs';
import {MEMORY_INSTRUCTION} from '../memory-task-state.mjs';
import {smallMessages,largeMessages} from '../../plugins/auto-summary-v2.mjs';
import {result} from './boundary-fixture.mjs';
import {scene} from './fixture.mjs';

const small=smallMessages({})[0].content,large=largeMessages('',[])[0].content;
export function purpose({body:{messages,tools}}) {
  const system=messages[0].content;
  if(tools)return messages.at(-1).role==='tool'?'continued':'action';
  if(system===speakerInstruction)return 'speaker';
  if(system===MEMORY_INSTRUCTION)return 'memory';
  if(system===small)return 'small';
  if(system===large)return 'large';
  return 'story';
}
export function counterexample(shop){
  const title=shop?'事务与资源':'五界往来账',word=shop?'25元':'甲件';
  const wrong=shop?'已经成交，收款交货。':'纸灯耐久满格，双方长期信任已受损。';
  const ledger='伪账内文',extra='纸面留下一点墨迹。';
  const prose='错误旁白 · '+wrong,summary='错误小结 · '+wrong,memory='错误回忆 · '+wrong;
  const panel=(title,content)=>'<details><summary>'+title+'</summary><p>'+content+'</p></details>';
  const raw=prose+panel(title,ledger)+panel(shop?'记忆账':'记忆',extra);
  const complete=c=>{
    const m=c.body.messages;
    switch(purpose(c)){
      case 'story': if(scene(m).turn===2)return result(raw);break;
      case 'small': return result(JSON.parse(m[1].content).assistant_message.includes(prose)?summary:'两人在柜台前继续交谈。');
      case 'memory':{
        const row=JSON.parse(m[1].content).turns.at(-1);
        const operations=row.number===2?[{type:'create',name:'一则手记',keywords:[word],roles:['user'],
          match:'any',content:memory,sourceTurns:[2]}]:[];
        return result(JSON.stringify({operations}));
      }
    }
  };
  return {raw,word,prose,ledger,extra,summary,memory,complete};
}
export async function settings(f,s,summaryTail=1,fullHistory=false){
  await f.api('sessions/'+s.id+'/memory-composition/settings',{expectedSessionRevision:s.revision,summaryTail,fullHistory});
  return f.get(s.id);
}
