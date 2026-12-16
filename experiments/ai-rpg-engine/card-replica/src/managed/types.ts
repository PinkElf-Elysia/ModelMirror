type Row={label:string;value:string;source?:string;section:string};
export type Change={label:string;from:string;to:string};
type Action={actionId:string;targetId:string;label:string;reason?:string;changes?:Change[]};
export type Disclosure={
  recipient:string;kind:'tell'|'show'|'seal'|'deliver'|'open';
  parts:{type:'claim'|'document'|'quote';source:string;text:string;at?:string;number?:number;turn?:number}[]
};
export type DisclosureLog={history:(Disclosure&{at:string;number:number;turn:number})[];blocked:string[]};
type Review={disclosure?:Disclosure;proposalId:string;proposalHash:string;input:string|null;label:string;changes:Change[]};
type Receipt={number:number;at:string;action:string;changes:[string,string,string][]};
type Event=Receipt&{forTurn:number};
type Quote={turn:number;name:string;line:string;sources:string[]};
export type Basis={
  version:'managed-context/1';
  next:{revision:number;unread:number[];prior:number[]};
  used:null|{
    turn:number;revision:number;rows:Row[];events:Receipt[];requestHash:string;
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
export type ManagedView={name:string;note:string;opening:string;simulationHint?:string;channel?:ManagedChannel}&(
  {active:false;options:{id:string;hash:string;label:string;rows:Row[]}[]}
  |{active:true;disclosure?:DisclosureLog;basis?:Basis;perspective?:Perspective;dialogue?:Dialogue;stateRevision:number;rows:Row[];actions:Action[];events:Event[];review:Review|null;unread:number}
);
export type ManagedCommand='enable'|'propose'|'confirm'|'cancel'|'check'|'speak'|'adopt-speech'|'discard-speech';
export type ManagedResult={status:string;reason?:string;receipt?:{label:string;changes:Change[]};input?:string|null};
export function managedMessage(code:string) {
  const messages:Record<string,string>={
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
