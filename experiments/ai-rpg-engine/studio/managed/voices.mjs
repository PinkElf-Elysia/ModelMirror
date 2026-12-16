import {hash,need} from '../../agent-core/contracts.mjs';
import {checkSpeech,publicLine,speakerInstruction,speechOptions,speechVersion} from '../../agent-core/managed/speech.mjs';

const policy=[
  'openingSpeech 是本轮在场者已经说过的原话，宿主会单独呈现。只写这句话之后的旁白、现场和原有面板，不要复述、改写、另配台词或替玩家作答。',
  'lastSpeech 仅是上一轮有人说过的话。人物言论不是事实回执，不能据此补登行动、幕后经历、违约后果或其他人的记忆。'
].join('\n');

// The owner recomputes a participant's projection at the requested boundary.
// No prompt marker, model-chosen identity or browser-supplied grant is read.
export function bindVoices(styles,perspective,frame,knowledge=null){
  const options=(s,turn)=>turn<2||!frame(s,turn).events.length?[]:
    knowledge?knowledge(s,turn).options:speechOptions(styles,perspective(s,turn-1).observers,perspective(s,turn).observers);
  const option=(s,turn,id)=>options(s,turn).find(o=>o.id===id);
  const next=s=>s.turns.length+1;
  const at=(s,turn)=>s.managed.voices.lines.find(r=>r.turn===turn);
  const pending=s=>s.managed.voices.draft??at(s,next(s));
  function checked(s,record) {
    const turn=record.turn;
    need(Number.isSafeInteger(turn)&&turn>1&&turn<=next(s),'SPEECH_STALE');
    if(turn===next(s))need(record.session===s.id,'SPEECH_STALE');
    return checkSpeech(record,option(s,turn,record.speaker),turn,frame(s,turn).revision);
  }
  function verify(s) {
    const voices=s.managed.voices;
    need(voices&&Array.isArray(voices.lines)&&voices.lines.length<=s.turns.length&&
      (voices.draft===null||voices.draft?.turn===next(s)&&!at(s,next(s)))&&
      !(pending(s)&&s.managed.review),'SPEECH_BINDING');
    let last=1;
    for(const row of voices.lines){
      need(row.turn>last,'SPEECH_BINDING');
      checked(s,row);
      last=row.turn;
    }
    if(voices.draft)checked(s,voices.draft);
  }
  function view(s){
    const {draft,lines}=s.managed.voices,row=pending(s);
    return {
      options:row||s.managed.review?[]:options(s,next(s)).map(({id,brief})=>({id,name:brief.name})),
      pending:row?{...checked(s,row),accepted:!draft}:null,
      spoken:lines.filter(r=>r.turn<next(s)).map(r=>({...checked(s,r),turn:r.turn}))
    };
  }
  function narrate(s,scene,grouped=false){
    const row=at(s,scene.turn),prev=at(s,scene.turn-1);
    if(row){
      // The current dialogue belongs to the participant alone. Narration
      // still has the card, its book, the player's state and the actual events.
      delete scene.observers;
      scene.openingSpeech=publicLine(row);
    }
    if(grouped)return '';
    if(prev)scene.lastSpeech=publicLine(prev);
    return row||prev?'\n'+policy:'';
  }
  return {verify,view,narrate,pending,choose:(s,id)=>option(s,next(s),id),
    briefAt:(s,turn,id)=>option(s,turn,id).brief};
}

export const voiceContract=styles=>[speechVersion,speakerInstruction,policy,styles];
