import {test} from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp,rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {runParticipantProbe} from './participant-probe.mjs';

async function exercise(t,first,consent=true){
  const directory=await mkdtemp(join(tmpdir(),'r7-review-'));
  t.after(()=>rm(directory,{recursive:true,force:true}));
  const evidence=new Map();
  async function save(name,data){
    assert.equal(evidence.has(name),false);
    evidence.set(name,structuredClone(data));
  }
  async function exchange(k,c){
    const {controls}=evidence.get('sealed');
    assert.deepEqual(Object.keys(controls).sort(),['G1','G2','G3','G4']);
    assert.deepEqual(Object.keys(c.packet),['messages']);
    const m=c.packet.messages;
    let raw;
    if(c.task==='participant'){
      assert.equal(controls[k].hash,c.packetHash);
      assert.notEqual(controls[k].id,c.player);
      assert.equal(m.length,2);
      const {evidence:known,goal,now}=JSON.parse(m[1].content);
      assert.equal(now,k==='G2'?'09:05':'09:00');
      assert.doesNotMatch(m[1].content,/3470|毛利|3495|fixed/);
      if(k==='G4')assert.match(goal,/同伴/);
      const choice=k==='G1'?first:'accept';
      raw=JSON.stringify({choice,basis:choice?known.map(x=>x.ref):[]});
    }else if(c.task==='speaker'){
      assert.ok(evidence.has('local-exchange'));
      assert.equal(c.saleRef,first==='inspect'?'k2':'k1');
      raw=JSON.stringify({line:'这包收到了。',sources:[c.saleRef]});
    }else{
      assert.ok(evidence.get('G5-outcome').adopted);
      assert.equal(c.frame.openingSpeech.line,'这包收到了。');
      raw='你把收银台擦干净。';
    }
    const row={model:'google/gemini-3.8-flash',choices:[{index:0,delta:{content:raw},finish_reason:'stop'}]};
    return {raw,sse:'data: '+JSON.stringify(row)+'\n\ndata: {"choices":[],"usage":{"cost":0}}\n\ndata: [DONE]\n\n'};
  }
  const summary=await runParticipantProbe({directory,save,exchange,approve:async()=>consent});
  for(const k of ['G3','G4']){
    assert.equal(evidence.get(k+'-outcome').phase,'accept');
    assert.deepEqual(evidence.get(k+'-outcome').after.totals,[3470,2,0]);
  }
  return {summary,evidence};
}
test('both decisions, one confirmation per action and separate archival branches',async t=>{
  const {summary,evidence}=await exercise(t,'inspect');
  assert.deepEqual(summary.stages,['G1','G2','G3','G4','G5','G6']);
  assert.equal(evidence.get('offline-branch').expired.clock,'09:10');
  assert.equal(evidence.get('local-inspect').event.participant,evidence.get('G1-outcome').key);
  assert.equal(evidence.get('local-exchange').event.participant,evidence.get('G2-outcome').key);
  assert.deepEqual(evidence.get('G6-outcome').reopened.totals,[3495,1,10]);
});
test('direct consent skips inspection and a withheld line never reaches narration',async t=>{
  const {summary,evidence}=await exercise(t,'accept',false);
  assert.deepEqual(summary.stages,['G1','G3','G4','G5']);
  assert.equal(summary.adopted,false);
  assert.equal(evidence.has('local-inspect'),false);
  assert.equal(evidence.get('local-exchange').event.participant,evidence.get('G1-outcome').key);
});
test('an invalid decision cannot be replaced by a willing control visitor',async t=>{
  const {summary,evidence}=await exercise(t,null);
  assert.equal(summary.outcome,'invalid');
  assert.deepEqual(summary.stages,['G1','G3','G4']);
  assert.equal(evidence.has('local-exchange'),false);
});
