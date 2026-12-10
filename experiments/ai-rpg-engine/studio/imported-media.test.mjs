import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {randomUUID} from 'node:crypto';
import {setTimeout as delay} from 'node:timers/promises';
import {sha} from '../plugins/catalog.mjs';
import {createSpeech} from './speech.mjs';
import {createIllustrations} from './illustrations.mjs';
import {importedId} from './imported-turns.mjs';

for(const kind of ['speech','illustrations'])test(`${kind} binds manual jobs to distinct imported turns without weakening grants or replay`,async t=>{
 const directory=await mkdtemp(join(tmpdir(),'rpg-import-media-'));
 t.after(()=>rm(directory,{recursive:true,force:true}));
 const id='import-'+sha('session'),row={input:'What happened?',raw:'<p>The door opened.</p>'};
 const session={id,transcriptDigest:sha('transcript'),importedTurns:[row,{...row}],turns:[{requestId:randomUUID(),raw:'Another scene'}]};
 const model='fixture/model',bytes=Buffer.from('offline fixture');let calls=0,rewrites=0,enabled=false;
 const service={
  catalog:async()=>({profiles:[{model_id:model,options:{}}]}),
  profile:async()=>({voices:['test'],formats:['wav'],speeds:{test:{min:1,max:1}}}),
  generate:async()=>{calls++;return kind==='speech'?{bytes,mediaType:'audio/wav'}:
   {requested_model:model,actual_model:model,request_id:'offline',images:[{media_type:'image/png',data_url:'data:image/png;base64,'+bytes.toString('base64'),output_bytes:bytes.length}]};},
 };
 const writer={rewrite:async(card,{source,beforeDispatch})=>{const {response}=await beforeDispatch(()=>{rewrites++;return source;});return response;}};
 const handle=kind==='speech'?createSpeech(directory,service):createIllustrations(directory,service,writer);
 const plugins={sessionStatus:async()=>({installed:true,enabled}),invoke:async()=>({}),commitResult:async(_,publish)=>publish()};
 const store={read:async(sessionId)=>{assert.equal(sessionId,id);return session;}};
 const send=(action,data,method='POST')=>handle({card:'earth',id,plugins,store,action,data,method,send:(status,value)=>({status,value})});
 const turn=importedId(session,1);assert.notEqual(turn,importedId(session,0));
 const job={turn,operationId:randomUUID(),model,...(kind==='speech'?{text:'Edited excerpt',voice:'test',speed:1,format:'wav'}:{prompt:'Edited scene',options:{}})};
 await assert.rejects(send('jobs',job),{code:'PLUGIN_NOT_AUTHORIZED'});
 enabled=true;
 const foreign=importedId({...session,id:'import-'+sha('other'),transcriptDigest:sha('different')},1);
 await assert.rejects(send('jobs',{...job,turn:foreign}),{code:kind==='speech'?'SPEECH_TURN_INVALID':'IMAGE_TURN_INVALID'});
 if(kind==='illustrations'){
  const rewrite={turn,operationId:randomUUID(),source:'Edited scene',focus:'选区'};
  await assert.rejects(send('rewrite',{...rewrite,turn:foreign}),{code:'IMAGE_TURN_INVALID'});
  assert.equal((await send('rewrite',rewrite)).value.prompt,'Edited scene');assert.equal(rewrites,1);
 }
 assert.equal(calls,0);const created=await send('jobs',job);
 assert.equal(created.status,202);assert.equal(created.value.turn,turn);assert.equal(created.value.turnHash,sha(row.raw));
 const deadline=Date.now()+5000;
 while((await send('jobs',null,'GET')).value[0].state==='pending'){assert.ok(Date.now()<deadline);await delay(10);}
 const replay=await send('jobs',job);assert.equal(replay.status,200);assert.equal(replay.value.state,'complete');assert.equal(calls,1);
 await assert.rejects(send('jobs',{...job,turn:importedId(session,0)}),{code:kind==='speech'?'SPEECH_OPERATION_CONFLICT':'IMAGE_OPERATION_CONFLICT'});
 assert.deepEqual(session.importedTurns,[row,row]);
});
