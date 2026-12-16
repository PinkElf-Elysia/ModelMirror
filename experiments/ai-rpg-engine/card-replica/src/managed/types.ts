type Row={key?:string;label:string;value:string;source?:string;section:string};
type Decision={scene:string;trigger:number;closure:number;goal:string};
export type Evolution={mode:'a'|'b'|'c';description:string;opportunity:null|
  {phase:'available';scene:string;goals:{id:string;label:string}[]}|
  (Decision&{phase:'review'|'accepted';title:string;follow:string;minutes:number;used:boolean})|
  (Decision&{phase:'unknown'|'invalid'|'none'|'cancelled'})};
export type Change={step?:number;expiry?:{at:number;start:number;end:number};label:string;from:string;to:string};
type Action={actionId:string;targetId:string;label:string;reason?:string;changes?:Change[]};
export type Disclosure={
  recipient:string;kind:'tell'|'show'|'seal'|'deliver'|'open';
  parts:{type:'claim'|'document'|'quote';source:string;text:string;at?:string;number?:number;turn?:number}[]
};
export type DisclosureLog={history:(Disclosure&{at:string;number:number;turn:number})[];blocked:string[]};
type Step={label:string;start:number;end:number;late:boolean|null};
type Preview={steps:Step[];terms:string[];risks:{label:string;step:number;at:number;due:number;effect:string}[];total:Change[];minutes:number};
export type Plan={choice:string|null;preview:Preview;options:{key:string;name:string;preview:Preview}[]};
type Review={plan?:Plan;disclosure?:Disclosure;proposalId:string;proposalHash:string;input:string|null;label:string;changes:Change[]};
type Receipt={number:number;at:string;action:string;changes:[string,string,string][]};
type Event=Receipt&{steps?:Step[];forTurn:number;decision?:number};
type Strategy='fixed'|'task';
export type Participant={
  name:string;subject:string;ask:string;mode:Strategy;kind?:'direct';minutes?:number;until?:string;
  phase:'unasked'|'ready'|'inspect'|'decline'|'accept'|'unknown'|'invalid';
  state:'active'|'expired'|'completed'|'ended';text:string;canAsk:boolean;reason:string|null;
  next:Pick<Action,'actionId'|'targetId'>|null;
  alternative?:Pick<Action,'actionId'|'targetId'>;
  history:{turn:number;at:string;text:string;source:number[]}[];
};
type Quote={turn:number;name:string;line:string;sources:string[]};
export type Basis={
  version:'managed-context/1'|'managed-context/2';
  next:{revision:number;unread:number[];prior:number[]};
  used:null|{
    turn:number;revision:number;rows:Row[];events:Receipt[];prior?:{number:number}[];requestHash:string;
    opening:Quote|null;known:Speech['cited'];history:{turn:number;speech:Quote|null}[];
    summary:{from:number;to:number;manual:boolean;text:string}[]|null;gaps:number[];
    memory:{id:string;version:number;name:string;text:string;kind:string;sourceTurns?:number[]}[]|null;
  };
};
export type ManagedChannel='simulation'|'controlled';
export type Perspective={
  reasons:{topic:string;result:string;via:{number:number;action:string;at:string}[];comparison?:string}[];
  observers:{name:string;known:{source:string;text:string;time?:string}[]}[];
};
export type Speech={key:string;name:string;speaker:string;line:string;cited:{ref:string;source:string;text:string;time?:string}[]};
type Dialogue={options:{id:string;name:string}[];pending:(Speech&{accepted:boolean})|null;spoken:(Speech&{turn:number})[]};
export type ManagedView={engine?:boolean;name:string;note:string;opening:string;agreement?:boolean;simulationHint?:string;channel?:ManagedChannel}&(
  {active:false;options:{id:string;hash:string;label:string;description?:string;visit?:string;strategy?:Strategy;rows:Row[]}[]}
  |{active:true;pendingStory?:{input:string;kind:'chat'|'receipt'};participant?:Participant|null;evolution?:Evolution;disclosure?:DisclosureLog;basis?:Basis;perspective?:Perspective;dialogue?:Dialogue;stateRevision:number;rows:Row[];actions:Action[];events:Event[];review:Review|null;unread:number}
);
export type ManagedCommand='chat'|'choose'|'ask-participant'|'explore'|'enable'|'propose'|'confirm'|'cancel'|'check'|'speak'|'adopt-speech'|'discard-speech';
export type ManagedResult={status:string;reason?:string;receipt?:{label:string;changes:Change[]};input?:string|null};
export function managedMessage(code:string) {
  const messages:Record<string,string>={
    ACTION_CHOICE_REQUIRED:'请先决定如何处理约期，再确认执行。',
    ACTION_INPUT:'本地演练每次最多接受 2000 字的非空输入。',
    ENGINE_STORY_PENDING:'请先继续尚未写完的这一轮，不用再次办理。',
    ENGINE_CHAT_REQUIRED:'请核对待续写的原话。',
    PARTICIPANT_UNAVAILABLE:'现在不能再次询问。请查看对方的决定和有效时限。',
    PARTICIPANT_NO_SOURCE:'对方尚未取得这次决定所需的见闻。',
    PARTICIPANT_REQUIRED:'还没有取得对方对此事的同意。',
    PARTICIPANT_STALE:'当时的见闻或决定已无法核实，未办理。',
    OPPORTUNITY_UNAVAILABLE:'本次机会已处理，请查看当前安排。',
    OPPORTUNITY_STALE:'时间或可选行动已变化，请重新查看当前状态。',
    OPPORTUNITY_INELIGIBLE:'当前没有符合条件的后续机会。',
    STATE_STALE:'存档已更新。请核对当前状态，再决定是否重新提议。',
    SPEECH_REVIEW_PENDING:'请先采用或放弃人物发言。',
    SPEECH_STALE:'这句发言已失效。请核对当前存档。',
    SPEECH_PENDING:'本轮已有发言，请先续写或撤回。',
    DISCLOSURE_STALE:'交接依据已变化，请重新查看来源。未传达消息。',
    DISCLOSURE_SOURCE:'来源暂时无法核实，未传达消息。',
    SPEECH_NO_SOURCE:'这位人物暂无新的在场见闻。',
    SPEECH_UNAVAILABLE:'人物请求未发出。请核对模拟服务。',
    SPEECH_DISABLED:'此存档未启用独立发言。',
    ACTION_STALE:'提案已失效。请核对行动记录。',
    MANAGED_NEW_SESSION_ONLY:'仅空白新会话可以启用托管。',
    MANAGED_HISTORY_LOCKED:'托管记录需要保留回合顺序。可从已完成回合创建分支。',
    ACTION_REVIEW_PENDING:'请先确认或取消待办行动。',
    MANAGED_OPENING_REQUIRED:'先发送开局，再提议行动。',
    MANAGED_PRESET_CHANGED:'试验条件已变化，请重新核对。',
    MANAGED_SELECTION_CHANGED:'本局绑定的模型或参数已变化，已停止请求。请核对配置。',
    MANAGED_APPROVAL_REQUIRED:'本次请求尚未获准，未提交新的行动。',
    MANAGED_CALL_UNCONFIRMED:'行动解释尚无可信回执，未结算。请核对原操作，不要重复提交。',
    MANAGED_ACTION_CAPACITY:'资料超出本次行动的请求上限，未提交。',
    BUDGET_EXHAUSTED:'本卡剩余次数不足，仍可查看状态和行动记录。',
    SESSION_BUSY:'存档正在写入。请稍后核对记录。',
    MEMORY_TASK_UNCONFIRMED:'剧情仍在处理。请先核对原请求。'
  };
  return messages[code]||'操作未获确认，请核对本次操作。';
}
