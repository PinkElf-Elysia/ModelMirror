// Only a trusted, version-pinned player shell gets a destination from its host.
export function mountHallChat({target,getInput,notice}){
 const destination=new URL(target);
 const key=destination.pathname.split('/').slice(3,5).join('/');
 let cancel=()=>{};
 function enter(text=getInput()){
  if(!text){location.assign(destination.href);return;}
  if(typeof text!=='string'||text.length>20000){notice('角色档案超过 20000 字，请先缩短或复制保存。');return;}
  cancel();
  const token=crypto.randomUUID(),url=new URL(destination);
  url.hash=new URLSearchParams({handoff:token}).toString();
  const popup=window.open(url.href,'_blank');
  if(!popup){notice('浏览器拦截了聊天标签页。请允许弹出窗口，或复制档案后自由进入聊天。');return;}
  function receive(event){
   const m=event.data;
   if(event.origin!==destination.origin||event.source!==popup||m?.key!==key||m.token!==token)return;
   if(m.type==='rpg-hall-opening-ready')popup.postMessage({type:'rpg-hall-opening',token,key,text},destination.origin);
   if(m.type==='rpg-hall-opening-received'){cancel();notice('角色档案已带入聊天草稿。');}
  }
  window.addEventListener('message',receive);
  const timer=setTimeout(()=>{cancel();notice('角色档案尚未交接，请保留此页并重新打开聊天。');},25000);
  cancel=()=>{clearTimeout(timer);window.removeEventListener('message',receive);};
 }
 window.addEventListener('pagehide',()=>cancel(),{once:true});
 return {enter,show:()=>enter(''),workChanged(){},connect(){}};
}
