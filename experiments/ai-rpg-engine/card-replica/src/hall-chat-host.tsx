import {useEffect,useRef,useState} from 'react';
import {ChatView} from './chat';
import {currentHall,handoffKey,validHandoff} from './hall-route';
import {validSession} from './presentation';
import {createChatDraft} from './start-chat';
import './xingjian.css';

export function HallChatHost(){
 const hall=currentHall()!;
 const [id,setId]=useState(()=>new URLSearchParams(location.search).get('session')||'');
 const [error,setError]=useState('');
 const creating=useRef(false);
 function open(next:string){
  if(!validSession(next))throw Error('会话地址无效');
  const url=new URL(location.href);
  url.searchParams.delete('handoff');url.searchParams.set('session',next);
  history.replaceState(null,'',url);setId(next);
 }
 useEffect(()=>{
  if(id||creating.current)return;
  creating.current=true;
  void (async()=>{
   const token=new URLSearchParams(location.search).get('handoff');
   if(token!==null&&!validHandoff(token))throw Error('角色档案的交接地址无效。');
   const key=validHandoff(token)?handoffKey(hall.key,token):null;
   const draft=key?sessionStorage.getItem(key):'';
   if(draft===null)throw Error('未读到本次角色档案，请回到建档页重新交接。');
   open(await createChatDraft(draft));
   if(key)sessionStorage.removeItem(key);
  })().catch(e=>setError(e instanceof Error?e.message:'会话创建未完成。请核对已有存档。'));
 },[id,hall.key]);
 if(id&&validSession(id))return <ChatView key={id} sessionId={id} opened={open} exit={()=>{
  if(window.parent===window)location.assign(hall.chat);
 }}/>;
 return <main className="platform-empty">{error||id?<><p role="alert">{error||'会话地址无效。'}</p><a href="/rpg" target="_top">返回故事馆</a></>:<p role="status">正在打开聊天…</p>}</main>;
}
