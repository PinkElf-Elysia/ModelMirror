import {join} from 'node:path';
import {chooseOpportunity,chooseParticipant} from './director-port.mjs';
import {chatReview,pendingStory} from './engine-turn.mjs';
import {bindInterpretation} from './interpret.mjs';
import {changeSpeech,speechCommands,speechPending} from './voice-port.mjs';
import {canonical,fail,sha} from '../../plugins/catalog.mjs';
import {hash} from '../../agent-core/contracts.mjs';
import {forkLedger,initialize,queryScope,recordOperation,transition} from '../../agent-core/managed/ledger.mjs';
import {exact,operationId,revision} from '../history-state.mjs';
import {MemoryBranchArchive} from '../memory-branch-archive.mjs';

export function withManagedStore(Base,profile,adapter) {
  class Archive extends MemoryBranchArchive {
    prepare(source,input) {
      const e=super.prepare(source,input);
      if(!source.managed)return e;
      const {rules}=adapter.resolve(source.managed.preset);
      const frozen=forkLedger(source.managed,rules,input.turn);
      e.snapshot.configuration.managed=frozen;
      e.session.managed=structuredClone(frozen);
      e.snapshotHash=sha(canonical(e.snapshot));
      e.session.provenance.snapshotHash=e.snapshotHash;
      this.verify(e.session);
      adapter.verify(e.session);
      return e;
    }
    async read(id) {
      const e=await super.read(id);
      const origin=e.snapshot.configuration.managed;
      if(origin||e.session.managed) {
        if(!origin||!e.session.managed)throw fail('MANAGED_BRANCH_ORIGIN');
        adapter.verify(e.session);
        const {rules}=adapter.resolve(origin.preset);
        const prefix=forkLedger(e.session.managed,rules,e.snapshot.turns.length);
        if(prefix.digest!==origin.digest)throw fail('MANAGED_BRANCH_ORIGIN');
      }
      return e;
    }
  }
  return class extends Base {
    constructor(...args) {
      super(...args);
      this.archive=new Archive(join(this.directory,'branches'),profile);
    }
    async requireRuntime(s) {
      if(s.managed)adapter.verify(s);
      return super.requireRuntime(s);
    }
    async interpreter(s,data,port) {
      // Already holding the session lock. Use the same policy as the ordinary
      // archive's prepareHistoryRequest without acquiring that lock again.
      const {messages}=adapter.boundary
        ? adapter.assembleAction(s,data.input)
        : profile.context.memory(s,data.input,this.memoryTasks.policyFor(s,await this.memoryAuthorizations(s.id)));
      const {rules}=adapter.resolve(s.managed.preset);
      return bindInterpretation({messages,registry:rules.registry,input:data.input,engine:adapter.engine,
        dispatch:(request,stage)=>port.dispatch(s,data.operationId,request,stage)});
    }
    async chat(s,data,port,rules) {
      const policy=this.memoryTasks.policyFor(s,await this.memoryAuthorizations(s.id));
      const {messages}=profile.context.memory(s,data.input,policy);
      return chatReview(s,data,port,rules,messages,()=>this.interpreter(s,data,port));
    }
    async send(id,input) {
      const s=await this.read(id),op=input?.operationId;
      const deliver=async()=>{
        const front=await super.send(id,input);
        // For the v10 offline channel wait for durable settlement. Publishing
        // the story alone can leave the same revision briefly marked pending.
        if(adapter.engine&&s.managed&&front?.background){
          const done=await this.memoryTasks.wait(id);
          if(done?.input?.operationId===op)return done;
        }
        return front;
      };
      if(!s.memoryLegacyInputs?.[op]&&!s.memoryTasks?.operations?.[op]&&!s.summaryTasks?.operations?.[op]){
        if(s.managed?.review)throw fail('ACTION_REVIEW_PENDING');
        if(s.managed?.voices?.draft)throw fail('SPEECH_REVIEW_PENDING');
        if(adapter.engine&&s.managed&&s.turns.length){
          const pending=pendingStory(s);
          if(!pending||pending.input!==input.input)throw fail('ENGINE_CHAT_REQUIRED');
          if(pending.kind==='chat')return adapter.relay.run({id,...pending},deliver);
        }
      }
      return deliver();
    }
  };
}

function validate(kind,d) {
  const common=['operationId','expectedSessionRevision','expectedStateRevision'];
  const keys=kind==='chat'?['input']:kind==='choose'?['proposalId','proposalHash','choice']:kind==='ask-participant'?[]:kind==='explore'?['goal']:kind==='speak'?['speaker']:speechCommands.includes(kind)?['key']:kind==='enable'?['preset','bindingHash']:kind==='propose'?
    [Object.hasOwn(d??{},'input')?'input':'action']:['proposalId','proposalHash'];
  if(kind==='chat'&&(typeof d?.input!=='string'||!d.input.trim()||d.input.length>2000))throw fail('ACTION_INPUT',400);
  if(!exact(d,[...common,...keys])||!operationId(d.operationId)||!revision(d.expectedSessionRevision)||
     !revision(d.expectedStateRevision))throw fail('MANAGED_INPUT_INVALID',400);
}

const unresolved=()=>({status:'unconfirmed',reason:'行动解释的结果未核实。未生成可执行提案，未结算，原请求不会重发。'});
async function change({store,managed,actionPort},id,kind,data) {
  validate(kind,data);
  return store.exclusive(id,async()=>{
    const s=await store.read(id);
    await store.requireRuntime(s);
    const previous=s.managed?.operations, op=data.operationId, requestHash=hash({kind,data});
    if(previous&&Object.hasOwn(previous,op)) {
      if(previous[op].requestHash!==requestHash)throw fail('STATE_OPERATION_COLLISION');
      return {...previous[op].result,replayed:true};
    }
    if(actionPort && await actionPort.pending(id,op))return unresolved();
    const unknown=await speechPending({store,managed},id,op);
    if(unknown)return unknown;
    await store.requireSelectable(s);
    if(s.revision!==data.expectedSessionRevision||(s.managed?.stateRevision??0)!==data.expectedStateRevision)
      throw fail('STATE_STALE');
    if(managed.engine&&s.managed){
      const pending=pendingStory(s);
      if(pending&&(pending.kind==='chat'||!speechCommands.includes(kind)))throw fail('ENGINE_STORY_PENDING');
    }
    let result;
    if(speechCommands.includes(kind)) {
      result=await changeSpeech(store,managed,s,kind,data,requestHash);
    } else if(kind==='enable') {
      if(s.managed||!managed.view(s)?.options)throw fail('MANAGED_NEW_SESSION_ONLY');
      const {binding,rules}=managed.resolve(data.preset);
      if(hash(binding)!==data.bindingHash)throw fail('MANAGED_PRESET_CHANGED');
      result={status:'enabled',preset:data.preset,stateRevision:0};
      const initial=initialize(binding,data.preset,rules);
      if(managed.voices)initial.voices={draft:null,lines:[]};
      s.managed=recordOperation(initial,op,requestHash,result);
    } else {
      if(!s.managed)throw fail('MANAGED_DISABLED');
      if(!s.turns.length)throw fail('MANAGED_OPENING_REQUIRED');
      if(managed.voices?.pending(s))throw fail('SPEECH_PENDING');
      const {rules}=managed.resolve(s.managed.preset);
      const model=actionPort&&kind==='propose'&&Object.hasOwn(data,'input')?
        await store.interpreter(s,data,actionPort):managed.model;
      const out=kind==='chat'?await store.chat(s,data,actionPort,rules):
        kind==='ask-participant'?await chooseParticipant(store,managed,s,data):
        kind==='explore'?await chooseOpportunity(store,managed,s,data):
        await transition({ledger:s.managed,rules,sessionId:s.id,turnCount:s.turns.length,kind,data,model});
      if(out.persisted)return {...out.result,replayed:false};
      s.managed=out.ledger;
      result=out.result;
    }
    // Store the proposal, receipt and idempotency result in the very same
    // atomic file write as the session revision. No second ledger on disk.
    s.revision++;
    managed.verify(s);
    await store.write(s);
    return {...result,replayed:false};
  });
}

export async function managedHttp({route,method,host,data,query,send}) {
  const m=route.match(/^api\/sessions\/([a-zA-Z0-9-]{1,80})\/(.+)$/);
  if(!m)return false;
  const [,id,path]=m;
  if((path.startsWith('transcript/')||method==='POST'&&(
      /^message-tools\/(fork|edit-output)$/.test(path)||path.startsWith('comparison')||
      path==='lifecycle'&&['delete-turn','rewind','restore-version'].includes(data?.action)))) {
    if((await host.store.read(id)).managed)throw fail('MANAGED_HISTORY_LOCKED');
    return false;
  }
  const action=path.match(/^managed(?:\/(enable|chat|choose|propose|confirm|cancel|speak|adopt-speech|discard-speech|explore|ask-participant))?$/);
  if(!action)return false;
  if(!host.managed)throw fail('MANAGED_DISABLED',404);
  if(['choose','chat'].includes(action[1])&&!host.managed.engine)throw fail('MANAGED_DISABLED',404);
  if(action[1]==='ask-participant'&&!host.managed.participant)throw fail('MANAGED_DISABLED',404);
  if(action[1]==='explore'&&(!host.managed.evolution||host.managed.participant))throw fail('MANAGED_DISABLED',404);
  if(action[1]&&method==='POST'&&!query.size) {
    send(200,await change(host,id,action[1],data));
    return true;
  }
  if(!action[1]&&method==='GET'&&query.size===1) {
    const op=query.get('operationId');
    if(operationId(op)) {
      // An in-flight write is never evidence that an operation is absent.
      const result=await host.store.exclusive(id,async()=>{
        const latest=await host.store.read(id);
        await host.store.requireRuntime(latest);
        const operations=latest.managed?.operations;
        if(operations&&Object.hasOwn(operations,op))return operations[op].result;
        return host.actionPort&&await host.actionPort.pending(id,op)?unresolved():speechPending(host,id,op);
      });
      send(200,{operationId:op,result});
      return true;
    }
    if(query.has('section')) {
      const s=await host.store.read(id);
      await host.store.requireRuntime(s);
      const ledger=s.managed;
      if(!ledger)throw fail('MANAGED_DISABLED');
      const {rules}=host.managed.resolve(ledger.preset);
      const {output}=rules.registry.execute('query_local_state',{section:query.get('section')},
        queryScope(rules,ledger,s.turns.length+1,id),{allowed:['query_local_state']});
      send(200,output);
      return true;
    }
  }
  throw fail('MANAGED_INPUT_INVALID',400);
}
