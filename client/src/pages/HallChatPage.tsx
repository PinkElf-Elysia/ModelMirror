import {useEffect,useRef,useState} from 'react';
import {Link,useLocation,useNavigate,useParams} from 'react-router-dom';
import {hallRoute,handoffKey,validHandoff} from '../../../experiments/ai-rpg-engine/card-replica/src/hall-route';
import {validSession} from '../../../experiments/ai-rpg-engine/card-replica/src/presentation';
import {authoringOrigin,workbenchHref} from './rpgLibrary';
import RpgShell from './RpgShell';

type Hall=NonNullable<ReturnType<typeof hallRoute>>;
export default function HallChatPage(){
 const {workId,versionId,sessionId}=useParams();
 const hall=hallRoute(workId,versionId);
 if(!hall||sessionId&&!validSession(sessionId))return <RpgShell><p role="alert">作品版本或存档地址无效。</p><Link to="/rpg">返回故事馆</Link></RpgShell>;
 return <HallSession key={hall.key} hall={hall} session={sessionId}/>;
}
function HallSession({hall,session}:{hall:Hall;session?:string}){
 const frame=useRef<HTMLIFrameElement>(null);
 const navigate=useNavigate(),route=useLocation();
 const token=new URLSearchParams(route.hash.slice(1)).get('handoff');
 const port=import.meta.env.VITE_RPG_HALL_PORT || import.meta.env.VITE_RPG_AUTHORING_PORT;
 const sender=authoringOrigin(port,window.location);
 const [ready,setReady]=useState('');
 const [error,setError]=useState('');
 const [generation,setGeneration]=useState(0);
 useEffect(()=>{
  if(!token||session)return;
  if(!validHandoff(token)||!sender){setError('角色档案的交接地址无效。');return;}
  const key=handoffKey(hall.key,token);
  try{if(sessionStorage.getItem(key)!==null){setReady(token);return;}}catch{setError('当前浏览器无法保存角色档案。请回到建档页复制保存。');return;}
  const source=window.opener;
  if(!source){setError('本次交接已结束，请回到建档页重新打开聊天。');return;}
  const timeout=window.setTimeout(()=>setError('未收到角色档案，请回到建档页重新打开聊天。'),15000);
  function receive(event:MessageEvent){
   const data=event.data;
   if(event.origin!==sender||event.source!==source||data?.type!=='rpg-hall-opening'||data.key!==hall.key||
      data.token!==token||typeof data.text!=='string'||data.text.length>20000)return;
   try{sessionStorage.setItem(key,data.text);setReady(token!);setError('');}
   catch{setError('角色档案未能保存，请回到建档页复制保存。');return;}
   clearTimeout(timeout);
   source.postMessage({type:'rpg-hall-opening-received',key:hall.key,token},sender);
   window.opener=null;
   window.removeEventListener('message',receive);
  }
  window.addEventListener('message',receive);
  source.postMessage({type:'rpg-hall-opening-ready',key:hall.key,token},sender);
  return ()=>{clearTimeout(timeout);window.removeEventListener('message',receive);};
 },[hall.key,token,sender,session]);
 useEffect(()=>{
  function receive(event:MessageEvent){
   if(event.origin!==location.origin||event.source!==frame.current?.contentWindow)return;
   const m=event.data;
   if(m?.card!==hall.storage)return;
   if(m.type==='rpg-hall-legacy'){
    const [id,versionId]=hall.key.split('/');
    const legacy=workbenchHref(port,window.location,{id,versionId});
    if(legacy)window.location.assign(legacy+'#legacy-chat');
    return;
   }
   if(m.type!=='rpg-chat-route')return;
   if(m.id===''){setGeneration(n=>n+1);navigate(hall.chat);return;}
   if(validSession(m.id)&&m.id!==session)navigate(hall.chat+'/'+m.id,{replace:!session});
  }
  window.addEventListener('message',receive);return ()=>window.removeEventListener('message',receive);
 },[hall.key,hall.chat,hall.storage,session,navigate,port]);
 const loading=token&&!session&&ready!==token;
 const src=hall.root+(session?'?session='+session:token?'?handoff='+encodeURIComponent(token):'');
 const market='/rpg/plugins?hall='+encodeURIComponent(hall.key)+(session?'&session='+encodeURIComponent(session):'');
 return <RpgShell compact reader pluginHref={market}>{error?<div role="alert"><p>{error}</p><Link to="/rpg">返回故事馆</Link></div>:loading?<p role="status">正在接收角色档案…</p>:<iframe key={generation} ref={frame} title="作品聊天" src={src} allow="clipboard-write; microphone 'self'"/>}</RpgShell>;
}
