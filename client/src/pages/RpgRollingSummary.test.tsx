import {ChatView} from '../../../experiments/ai-rpg-engine/card-replica/src/chat';
import React from 'react';
import {render,screen,fireEvent,waitFor,act} from '@testing-library/react';
import {describe,it,expect,vi,afterEach,beforeEach} from 'vitest';
vi.mock('../../../experiments/ai-rpg-engine/card-replica/node_modules/react/index.js',async()=>await import('react'));
vi.mock('../../../experiments/ai-rpg-engine/card-replica/src/modal',()=>({Modal:({title,children,close}:any)=><div role="dialog" aria-label={title}><button onClick={close}>关闭</button>{children}</div>}));
import {RollingSummaryDialog,useRollingSummary} from '../../../experiments/ai-rpg-engine/card-replica/src/rolling-summary';
const model={kind:'controlled' as const,model:'test-model',selectionId:'test',selectionRevision:'v1'};
const initial={compatible:true,enabled:true,busy:false,sessionRevision:3,summaryRevision:2,pendingOperationId:null,config:{timing:'before' as const,model},activeVersionId:'a',versions:[{id:'a',kind:'model',coveredThrough:1,effectiveText:'原摘要',raw:'原摘要'}],effectivePolicy:{revision:'a'.repeat(64),mode:'rolling-summary',needsUpdate:false},taskState:{blocked:null,operations:{}}};
beforeEach(()=>{localStorage.clear();window.history.replaceState({},'', '/rpg-app/earth/');});afterEach(()=>vi.unstubAllGlobals());
it('first explicit model required and cancel never saves',()=>{const save=vi.fn(),close=vi.fn();render(<RollingSummaryDialog status={{...initial,config:{...initial.config,model:null}}} sessionId="s" busy={false} pending={false} error="" save={save} update={()=>{}} recover={()=>{}} close={close}/>);expect(screen.getByRole('button',{name:'保存'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'取消'}));expect(close).toHaveBeenCalledOnce();expect(save).not.toHaveBeenCalled();});
it('manual text and timing save together with Unicode bound and retained raw',async()=>{const save=vi.fn(async()=>true);render(<RollingSummaryDialog status={initial} sessionId="s" busy={false} pending={false} error="" save={save} update={()=>{}} recover={()=>{}} close={()=>{}}/>);fireEvent.change(screen.getByRole('textbox'),{target:{value:'😀'.repeat(10001)}});expect(screen.getByRole('button',{name:'保存'})).toBeDisabled();fireEvent.change(screen.getByRole('textbox'),{target:{value:'人工修订'}});fireEvent.click(screen.getByRole('radio',{name:'回复后后台更新'}));expect(screen.getByText(/离开页面后/)).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'保存'}));await waitFor(()=>expect(save).toHaveBeenCalledWith({expectedSessionRevision:3,expectedSummaryRevision:2,timing:'after',selectionId:'test',catalogRevision:'v1',text:'人工修订'}));expect(screen.getByText('原摘要',{selector:'pre'})).toBeInTheDocument();});
it('unknown operation disables edits and only offers explicit recovery',()=>{const recover=vi.fn();render(<RollingSummaryDialog status={initial} sessionId="s" busy={false} pending={true} error="" save={vi.fn()} update={()=>{}} recover={recover} close={()=>{}}/>);expect(screen.getByRole('textbox')).toBeDisabled();expect(screen.getByRole('button',{name:'保存'})).toBeDisabled();fireEvent.click(screen.getByRole('button',{name:'恢复操作结果'}));expect(recover).toHaveBeenCalledOnce();});
it('unknown settings survive remount; recovery uses original ID without resending settings',async()=>{const posts:any[]=[],session:any={id:'s',revision:3,rollingSummary:{supported:true}};vi.stubGlobal('fetch',vi.fn(async(url:string,opts?:RequestInit)=>{const body=opts?.body?JSON.parse(opts.body as string):null;if(body){posts.push({url,body});if(url.endsWith('/settings'))throw Error('unknown');return {ok:true,json:async()=>({session,operation:{status:'complete'}})};}return {ok:true,json:async()=>url.endsWith('/rolling-summary')?initial:session};}));function Harness(){const h=useRollingSummary(session,()=>{});return <><button onClick={()=>h.perform('settings',{timing:'before',selectionId:'test',catalogRevision:'v1',text:null})}>保存</button><button onClick={()=>h.recover()}>恢复</button><p>{h.error}</p><span>{h.pending?'待确认':'已核对'}</span></>;}const v=render(<Harness/>);fireEvent.click(screen.getByRole('button',{name:'保存'}));await screen.findByText(/操作未完成/);const id=posts[0].body.operationId;v.unmount();render(<Harness/>);await screen.findByText('待确认');fireEvent.click(screen.getByRole('button',{name:'恢复'}));await screen.findByText('已核对');expect(posts).toHaveLength(2);expect(posts[1].url).toMatch(/recover$/);expect(posts[1].body.operationId).toBe(id);});

it('editing keeps its original revision and refuses an intervening summary update',()=>{const props={sessionId:'s',busy:false,pending:false,error:'',save:vi.fn(),update:()=>{},recover:()=>{},close:()=>{}};const v=render(<RollingSummaryDialog {...props} status={initial}/>);fireEvent.change(screen.getByRole('textbox'),{target:{value:'未保存修订'}});v.rerender(<RollingSummaryDialog {...props} status={{...initial,summaryRevision:3,sessionRevision:4}}/>);expect(screen.getByRole('textbox')).toHaveValue('未保存修订');expect(screen.getByRole('button',{name:'保存'})).toBeDisabled();expect(screen.getByText(/摘要已在其他操作中更新/)).toBeInTheDocument();});


it.each([['story','正在生成剧情'],['summary','正在更新摘要'],['compression','正在压缩摘要'],[null,'会话操作进行中']] as const)('busy %s shows its actual purpose without claiming another summary call', (purpose,label)=>{
 const status={...initial,busy:true,taskState:{blocked:null,operations:{op:{status:'pending',kind:'send',purpose}}}};
 render(<RollingSummaryDialog status={status} sessionId="s" busy={false} pending={true} error="" save={vi.fn()} update={()=>{}} recover={()=>{}} close={()=>{}}/>);
 expect(screen.getByText(new RegExp(label))).toBeInTheDocument();expect(screen.getByRole('button',{name:'保存'})).toBeDisabled();
 if(purpose!=='summary')expect(screen.queryByText(/正在更新摘要/)).not.toBeInTheDocument();
});
it('successful status refresh clears the temporary outage without a write or generation',async()=>{
 let unavailable=true;const calls:any[]=[];const session:any={id:'s',revision:3,rollingSummary:{supported:true}};
 vi.stubGlobal('fetch',vi.fn(async(url:string,opts?:RequestInit)=>{calls.push(opts);if(unavailable)throw Error('offline');return {ok:true,json:async()=>initial};}));
 function Harness(){const h=useRollingSummary(session,()=>{});return <><button onClick={()=>h.refresh()}>刷新</button><p>{h.error}</p><span>{h.status?'可读取':'不可读取'}</span></>;}
 render(<Harness/>);await screen.findByText(/状态暂不可用/);unavailable=false;fireEvent.click(screen.getByRole('button',{name:'刷新'}));await screen.findByText('可读取');expect(screen.queryByText(/状态暂不可用/)).not.toBeInTheDocument();expect(calls.every(o=>!o?.body)).toBe(true);
});
it('successful polling does not erase an unknown settings write or replay it',async()=>{
 const session:any={id:'s',revision:3,rollingSummary:{supported:true}},posts:any[]=[];
 vi.stubGlobal('fetch',vi.fn(async(url:string,opts?:RequestInit)=>{if(opts?.body){posts.push(opts.body);throw Error('unknown-write');}return {ok:true,json:async()=>initial};}));
 function Harness(){const h=useRollingSummary(session,()=>{});return <><button onClick={()=>h.perform('settings',{timing:'before',selectionId:'test',catalogRevision:'v1',text:null})}>写入</button><button onClick={()=>h.refresh()}>刷新</button><p>{h.error}</p><span>{h.pending?'未确认':'无待办'}</span></>;}
 render(<Harness/>);fireEvent.click(screen.getByRole('button',{name:'写入'}));await screen.findByText(/操作未完成/);fireEvent.click(screen.getByRole('button',{name:'刷新'}));await screen.findByText('未确认');expect(screen.getByText(/操作未完成/)).toBeInTheDocument();expect(posts).toHaveLength(1);
});
it('overlapping refreshes join a slow status read and allow the next read after it settles',async()=>{
 const session:any={id:'s',revision:3,rollingSummary:{supported:true}};let resolveRead:(value:any)=>void=()=>{};
 const fetchStatus=vi.fn().mockImplementationOnce(()=>new Promise(resolve=>{resolveRead=resolve;})).mockResolvedValue({ok:true,json:async()=>initial});
 vi.stubGlobal('fetch',fetchStatus);
 function Harness(){const h=useRollingSummary(session,()=>{});return <><button onClick={()=>h.refresh()}>刷新</button><p>{h.error}</p><span>{h.status?'可读取':'不可读取'}</span></>;}
 render(<Harness/>);await waitFor(()=>expect(fetchStatus).toHaveBeenCalledTimes(1));
 fireEvent.click(screen.getByRole('button',{name:'刷新'}));fireEvent.click(screen.getByRole('button',{name:'刷新'}));
 expect(fetchStatus).toHaveBeenCalledTimes(1);
 await act(async()=>{resolveRead({ok:true,json:async()=>initial});});await screen.findByText('可读取');
 fireEvent.click(screen.getByRole('button',{name:'刷新'}));await waitFor(()=>expect(fetchStatus).toHaveBeenCalledTimes(2));
 expect(screen.queryByText(/状态暂不可用/)).not.toBeInTheDocument();
});
it('a late failure from a previous session cannot replace the new session successful read',async()=>{
 let rejectOld:(e:Error)=>void=()=>{};
 const fetchStatus=vi.fn(async(url:string)=>url.includes('/old/')?new Promise((_resolve,reject)=>{rejectOld=reject;}):{ok:true,json:async()=>initial});
 vi.stubGlobal('fetch',fetchStatus);
 function Harness({id}:{id:string}){const h=useRollingSummary({id,revision:3,rollingSummary:{supported:true}} as any,()=>{});return <><p>{h.error}</p><span>{h.status?'可读取':'不可读取'}</span></>;}
 const view=render(<Harness id="old"/>);await waitFor(()=>expect(fetchStatus).toHaveBeenCalledTimes(1));
 view.rerender(<Harness id="new"/>);await screen.findByText('可读取');
 await act(async()=>{rejectOld(Error('old-outage'));});
 expect(screen.queryByText(/状态暂不可用/)).not.toBeInTheDocument();expect(screen.getByText('可读取')).toBeInTheDocument();expect(fetchStatus).toHaveBeenCalledTimes(2);
});

it('compression failure shows retained raw and a single explicit retry with server-proven cost',()=>{
 const update=vi.fn(),save=vi.fn();const status={...initial,updatePlan:{kind:'compression' as const,maxCalls:1 as const},effectivePolicy:{...initial.effectivePolicy,needsUpdate:true},taskState:{blocked:'op',operations:{op:{status:'failed',kind:'update',purpose:'compression' as const,overflow:true}}},compressionAttempts:[{operationId:'op',status:'failed',raw:'超长原文<script>不执行</script>',compressedRaw:'失败返回'}]};
 render(<RollingSummaryDialog status={status} sessionId="s" busy={false} pending={false} error="" save={save} update={update} recover={()=>{}} close={()=>{}}/>);
 expect(screen.getByText(/压缩未完成/)).toBeInTheDocument();expect(screen.getByText('超长原文<script>不执行</script>',{selector:'pre'})).toBeInTheDocument();expect(document.querySelector('script')).toBeNull();expect(update).not.toHaveBeenCalled();
 fireEvent.click(screen.getByRole('button',{name:'再次压缩 · 1 次调用'}));expect(update).toHaveBeenCalledOnce();expect(save).not.toHaveBeenCalled();
});
it('ordinary update reports two-call maximum and unsaved edit prevents dispatch',()=>{
 const update=vi.fn();render(<RollingSummaryDialog status={{...initial,updatePlan:{kind:'summary',maxCalls:2},effectivePolicy:{...initial.effectivePolicy,needsUpdate:true}}} sessionId="s" busy={false} pending={false} error="" save={vi.fn()} update={update} recover={()=>{}} close={()=>{}}/>);
 expect(screen.getByRole('button',{name:'更新摘要 · 最多 2 次调用'})).toBeEnabled();fireEvent.change(screen.getByRole('textbox'),{target:{value:'未保存'}});expect(screen.getByRole('button',{name:'更新摘要 · 最多 2 次调用'})).toBeDisabled();expect(update).not.toHaveBeenCalled();
});
it('compressed effective version shows both originals; cancel during work only closes',()=>{
 const close=vi.fn(),update=vi.fn();render(<RollingSummaryDialog status={{...initial,versions:[{...initial.versions[0],compression:{raw:'压缩之前',rawHash:'a'.repeat(64)}}]}} sessionId="s" busy={true} pending={false} error="" save={vi.fn()} update={update} recover={()=>{}} close={close}/>);
 expect(screen.getByText('压缩之前',{selector:'pre'})).toBeInTheDocument();expect(screen.getByText('原摘要',{selector:'pre'})).toBeInTheDocument();fireEvent.click(screen.getByRole('button',{name:'取消'}));expect(close).toHaveBeenCalledOnce();expect(update).not.toHaveBeenCalled();
});

describe('shared card quota',()=>{
 afterEach(()=>{vi.useRealTimers();vi.restoreAllMocks();});
 const tick=async(ms:number)=>{await act(async()=>{await vi.advanceTimersByTimeAsync(ms);});};
 const focus=async()=>{await act(async()=>{window.dispatchEvent(new Event('focus'));});};
 const visibility=async()=>{await act(async()=>{document.dispatchEvent(new Event('visibilitychange'));});};
 const send=()=>screen.getByRole('button',{name:'发送'});
 async function quotaHost(){
  vi.useFakeTimers({toFake:['setInterval','clearInterval']});
  const state={remaining:3,reserved:0,busy:false};
  const writes:string[]=[];
  const status=vi.fn(async()=>({remaining:state.remaining,reserved:state.reserved,limit:3,used:3-state.remaining-state.reserved}));
  const summary=vi.fn(()=>({...structuredClone(initial),busy:state.busy}));
  vi.stubGlobal('fetch',vi.fn(async(url:string,opts?:RequestInit)=>{
   if(opts?.body)writes.push(url);
   const ok=(value:unknown)=>({ok:true,json:async()=>value});
   if(url.endsWith('/shop/status'))return ok({enabled:false});
   if(url.endsWith('/api/status'))return ok({budget:await status()});
   if(url.endsWith('/sessions'))return ok([]);
   if(url.endsWith('/plugin-overview'))return ok({catalog:{revision:0,plugins:[]},grants:{}});
   if(url.endsWith('/rolling-summary'))return ok(summary());
   const session=url.match(/\/sessions\/(s|other)$/);
   if(session)return ok({id:session[1],name:'额度验收',mode:'real',revision:3,rollingSummary:{supported:true},turns:[],requests:{},runtime:{compatible:true}});
   throw Error('Unexpected request '+url);
  }));
  const chat=(id:string)=><ChatView sessionId={id} exit={()=>{}} opened={()=>{}}/>;
  let view!:ReturnType<typeof render>;
  await act(async()=>{view=render(chat('s'));});
  expect(screen.getByText(/可用 3 次/)).toBeInTheDocument();
  fireEvent.change(screen.getByRole('textbox',{name:'对话输入'}),{target:{value:'未发送草稿'}});
  expect(send()).toBeEnabled();
  return {state,status,summary,writes,view,chat};
 }

 it('summary polling refreshes shared remaining quota without a new send or manual restore',async()=>{
  const {state,summary,writes}=await quotaHost();
  state.remaining=0;state.reserved=2;
  await tick(3000);
  expect(screen.getByText(/预留 2 次/)).toBeInTheDocument();
  expect(screen.queryByText(/本卡额度已用完/)).not.toBeInTheDocument();
  expect(send()).toBeDisabled();
  state.reserved=0;await tick(1500);
  expect(screen.getByText(/本卡额度已用完/)).toBeInTheDocument();
  expect(screen.queryByText(/预留 2 次/)).not.toBeInTheDocument();
  expect(send()).toBeDisabled();
  expect(summary).toHaveBeenCalledTimes(1);
  expect(writes).toHaveLength(0);
 });

 it('focus and returning to a visible tab reconcile consumption and release, without polling in the background',async()=>{
  const {state,status,writes,view}=await quotaHost();
  state.remaining=0;await focus();
  expect(screen.getByText(/本卡额度已用完/)).toBeInTheDocument();expect(send()).toBeDisabled();
  state.reserved=2;await focus();expect(screen.getByText(/预留 2 次/)).toBeInTheDocument();
  const hidden=vi.spyOn(document,'hidden','get').mockReturnValue(true);
  await visibility();const count=status.mock.calls.length;
  state.remaining=2;state.reserved=0;await tick(9000);await focus();
  expect(status).toHaveBeenCalledTimes(count);
  hidden.mockReturnValue(false);await visibility();
  expect(screen.getByText(/可用 2 次/)).toBeInTheDocument();expect(send()).toBeEnabled();
  expect(screen.getByRole('textbox')).toHaveValue('未发送草稿');
  view.unmount();await tick(6000);await focus();await visibility();
  expect(status).toHaveBeenCalledTimes(count+1);expect(writes).toHaveLength(0);
 });

 it('busy polling joins slow reads but completion still refreshes and rejects stale results',async()=>{
  const {state,status,writes}=await quotaHost();
  state.busy=true;state.reserved=2;state.remaining=0;await focus();
  expect(screen.getByText(/预留 2 次/)).toBeInTheDocument();
  state.reserved=1;await tick(1500);
  expect(screen.getByText(/预留 1 次/)).toBeInTheDocument();
  const count=status.mock.calls.length;
  let release!:()=>void;
  status.mockImplementationOnce(()=>new Promise(resolve=>{release=()=>resolve({remaining:3,reserved:0,used:0,limit:3});}));
  await tick(1500);await focus();await tick(1500);
  expect(status).toHaveBeenCalledTimes(count+1);
  state.busy=false;state.reserved=0;await tick(1500);
  expect(screen.getByText(/本卡额度已用完/)).toBeInTheDocument();
  await act(async()=>release());
  expect(screen.getByText(/本卡额度已用完/)).toBeInTheDocument();
  expect(send()).toBeDisabled();expect(writes).toHaveLength(0);
 });

 it('an unavailable quota blocks sending, recovers on focus and ignores a late failure across sessions',async()=>{
  const {state,status,writes,view,chat}=await quotaHost();
  status.mockRejectedValueOnce(Error('offline'));await focus();
  expect(screen.getByText(/可用 待核对 次/)).toBeInTheDocument();expect(send()).toBeDisabled();
  await focus();expect(send()).toBeEnabled();
  let rejectOld!:(e:Error)=>void;
  status.mockImplementationOnce(()=>new Promise((_,reject)=>{rejectOld=reject;}));await focus();
  state.remaining=1;await act(async()=>{view.rerender(chat('other'));});
  expect(screen.getByText(/可用 1 次/)).toBeInTheDocument();
  await act(async()=>rejectOld(Error('old session')));
  expect(screen.getByText(/可用 1 次/)).toBeInTheDocument();expect(writes).toHaveLength(0);
 });
});
