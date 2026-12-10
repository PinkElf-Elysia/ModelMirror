import {resolve,isAbsolute} from 'node:path';
// Cumulative capacity is deployment-owned; historical slots are never reset.
// Existing deployments keep the original 100-call ceiling unless explicitly configured.
export function maximumCalls(env=process.env){
 const raw=env.RPG_CUMULATIVE_CALL_CEILING;
 if(raw===undefined)return 100;
 if(!/^[1-9][0-9]{0,5}$/.test(raw)||Number(raw)<100||Number(raw)>100000)throw Object.assign(Error('INVALID_BUDGET_CEILING'),{code:'INVALID_BUDGET_CEILING'});
 return Number(raw);
}

export function callLimitFor(directory,cardId,fallback,env=process.env){
 if(env.RPG_CALL_LIMITS_JSON===undefined)return fallback;
 let limits;try{limits=JSON.parse(env.RPG_CALL_LIMITS_JSON);}catch{throw Error('INVALID_BUDGET_LIMITS');}
 if(!limits||typeof limits!=='object'||Array.isArray(limits)||Object.keys(limits).length>200||Object.entries(limits).some(([p,n])=>!isAbsolute(p)||resolve(p)!==p||!Number.isSafeInteger(n)||n<0||n>maximumCalls(env)))throw Error('INVALID_BUDGET_LIMITS');
 return limits[resolve(directory,cardId)]??fallback;
}
