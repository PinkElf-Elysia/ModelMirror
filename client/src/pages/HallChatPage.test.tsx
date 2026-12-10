// @vitest-environment-options {"url":"http://127.0.0.1:19275/"}
import {act,render,screen,waitFor} from '@testing-library/react';
import {MemoryRouter,Route,Routes} from 'react-router-dom';
import {afterEach,expect,it,vi} from 'vitest';
import {api} from '../../../experiments/ai-rpg-engine/card-replica/src/session-client';
import HallChatPage from './HallChatPage';
import {hallRoute,handoffKey} from '../../../experiments/ai-rpg-engine/card-replica/src/hall-route';

const hall=hallRoute('work-'+'1'.repeat(64),'version-'+'2'.repeat(64))!;
const token='a0000000-0000-4000-8000-000000000001';
function page(url:string){
 return render(<MemoryRouter initialEntries={[url]}><Routes><Route element={<HallChatPage/>} path="/rpg/hall/:workId/:versionId/chat/:sessionId?"/></Routes></MemoryRouter>);
}
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();sessionStorage.clear();});
it('accepts an opening only from its sender origin, window and pinned version',async()=>{
 vi.stubEnv('VITE_RPG_HALL_PORT','19276');
 const opener={postMessage:vi.fn()};vi.stubGlobal('opener',opener);
 const sender='http://127.0.0.1:19276';
 page(hall.chat+'#handoff='+token);
 await waitFor(()=>expect(opener.postMessage).toHaveBeenCalledWith({type:'rpg-hall-opening-ready',token,key:hall.key},sender));
 function deliver(origin:string,source:unknown,key:string,text:string){
  act(()=>window.dispatchEvent(new MessageEvent('message',{origin,source:source as Window,data:{type:'rpg-hall-opening',token,key,text}})));
 }
 deliver('http://127.0.0.1:19277',opener,hall.key,'wrong origin');
 deliver(sender,{},hall.key,'wrong window');
 deliver(sender,opener,hall.key+'other','wrong version');
 deliver(sender,opener,hall.key,'字'.repeat(20001));
 expect(screen.queryByTitle('作品聊天')).toBeNull();expect(sessionStorage.length).toBe(0);
 deliver(sender,opener,hall.key,'建档原文');
 const frame=await screen.findByTitle('作品聊天');
 expect(frame.getAttribute('src')).toBe(hall.root+'?handoff='+token);
 expect(sessionStorage.getItem(handoffKey(hall.key,token))).toBe('建档原文');
 expect(opener.postMessage).toHaveBeenCalledWith({type:'rpg-hall-opening-received',token,key:hall.key},sender);
});
it('shows the measured capacity reason only for a published version',async()=>{
 const code='PUBLISHED_CONTEXT_CAPACITY_EXCEEDED',message='本次请求需要 9000 个上下文单位，当前容量为 8000。';
 vi.stubGlobal('location',new URL(hall.root,window.location.origin));
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json({error:code,message},{status:409})));
 await expect(api('status')).rejects.toThrow(message);
 vi.stubGlobal('location',new URL('http://127.0.0.1:19275/rpg-app/medieval/chat/'));
 await expect(api('status')).rejects.toThrow(code);
});
it('opens an unseeded session directly and refuses a malformed pin',()=>{
 const view=page(hall.chat);
 expect(screen.getByTitle('作品聊天')).toHaveAttribute('src',hall.root);view.unmount();
 page(hall.chat.replace('version-','other-'));
 expect(screen.getByRole('alert')).toHaveTextContent('地址无效');
 expect(screen.queryByTitle('作品聊天')).toBeNull();
});
