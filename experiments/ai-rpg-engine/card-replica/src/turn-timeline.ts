export type TurnTarget = number | string;
export type TurnSelection = {turn: TurnTarget; ordinal: number; revision: number};
export type SavedTurn = {requestId:string; input:string; raw:string; html?:string; outputEdited?:boolean; origin?:string; model?:{actualModel:string|null}};
type TimelineRow = {row:SavedTurn; imported:boolean; nativeBefore:number|null; selection:TurnSelection};

export function validTurnTarget(value:unknown):value is TurnTarget {
  return typeof value==='number' ? Number.isSafeInteger(value)&&value>0 : typeof value==='string'&&/^txt-[1-9]\d{0,2}-[a-f0-9]{64}$/.test(value);
}

export function turnTimeline(s:{importedTurns?:SavedTurn[];turns:SavedTurn[];revision:number}|null):TimelineRow[] {
  if (!s) return [];
  const prefix = s.importedTurns ?? [];
  return [
    ...prefix.map((row,i)=>({row, imported:true, nativeBefore:null, selection:{turn:row.requestId, ordinal:i+1, revision:s.revision}})),
    ...s.turns.map((row,i)=>({row, imported:row.origin==='import', nativeBefore:i, selection:{turn:i+1, ordinal:prefix.length+i+1, revision:s.revision}})),
  ];
}
