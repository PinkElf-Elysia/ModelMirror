import type {Session} from './session-client';

// Proposing and cancelling update the archive revision even when the ledger
// never changes. A pending older read must not satisfy the new revision.
export function statusReadKey(s:Pick<Session,'id'|'revision'|'managed'>) {
 return s.managed?.active&&(s.managed.disclosure||s.managed.agreement||s.managed.engine) ? s.id+':'+s.revision : s.id;
}

// Join overlapping status reads so a slow reply is not perpetually superseded
// by the polling interval. A different session starts a separate read.
export function createStatusRead<T>() {
 let active: {key:string;promise:Promise<T>} | null = null;
 return {
  run(key:string, read:()=>Promise<T>):Promise<T> {
   if(active?.key===key)return active.promise;
   const promise=Promise.resolve().then(read);
   active={key,promise};
   const clear=()=>{if(active?.promise===promise)active=null;};
   void promise.then(clear,clear);
   return promise;
  },
  clear(){active=null;}
 };
}
