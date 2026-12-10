import {importedIndex} from './imported-turns.mjs';

export function savedMediaTurn(session,id){
 return session.turns.find(t=>t.requestId===id)??session.importedTurns?.[importedIndex(session,id)];
}
