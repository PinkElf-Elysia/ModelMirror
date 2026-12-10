// @vitest-environment-options {"url":"http://127.0.0.1:19271/"}
import {render,screen,fireEvent,within} from '@testing-library/react';
import {MemoryRouter} from 'react-router-dom';
import {afterEach,expect,it,vi} from 'vitest';
import {fetchLibrary,readHall} from './rpgHall';
import RpgPage from './RpgPage';

const ref=(key:string)=>({id:'work-'+key.repeat(64),versionId:'version-'+key.repeat(64)});
const base={...ref('a'),name:'试读普通版',description:'人物建档',tags:['家庭'],category:'normal',mods:[{...ref('b'),name:'特定版本专用'}]};
const raw={...base,...ref('c'),name:'试读原文',category:'no-frontend',mods:[]};
const hall={format:'modelmirror.rpg.hall/1',entries:[base,raw]};
const publication=(r:ReturnType<typeof ref>,name:string)=>({...r,name,description:'已发布',kind:'world',tags:[],cover:null,versionNumber:1,publishedAt:'2026-12-03T01:00:00Z'});
const published={format:'modelmirror.rpg.library/1',works:[publication(base,'镜像普通'),publication(ref('b'),'派生副本'),publication(raw,'镜像原文'),publication(ref('d'),'同名自制作品')]};
afterEach(()=>{vi.unstubAllEnvs();vi.unstubAllGlobals();});
it('reads a pinned same-origin manifest and opens the exact loopback base or mod version',()=>{
 const a=readHall(hall,'19040',new URL('http://localhost:5173/rpg'));
 const baseUrl=new URL(a.works[0].href);
 expect(baseUrl.origin).toBe('http://127.0.0.1:19040');
 expect(baseUrl.searchParams.get('library')).toBe('http://localhost:5173/rpg');
 expect(baseUrl.searchParams.get('version')).toBe(base.versionId);
 expect(a.works[1].href).toBe('/rpg/hall/'+raw.id+'/'+raw.versionId+'/chat');
 expect(new URL(readHall(hall,'19040',window.location,true).works[1].href).hash).toBe('#chat');
 expect(new URL(a.works[0].mods![0].href).searchParams.get('work')).toBe(ref('b').id);
 for(const entries of [[base,base], [{...raw,mods:base.mods}], [{...base,mods:[{id:'https://example.test',versionId:raw.versionId,name:'非法'}]}]]) {
   expect(()=>readHall({...hall,entries},'19040',window.location)).toThrow();
 }
 expect(()=>readHall(hall,'19040',new URL('https://elsewhere.example/'))).toThrow();
});
it('does not expose derived mods or duplicate personal publications, even while the manifest is loading',async()=>{
 vi.stubEnv('VITE_RPG_HALL_ENABLED','1');vi.stubEnv('VITE_RPG_AUTHORING_PORT','19040');
 let resolveHall!:(r:Response)=>void;
 vi.stubGlobal('fetch',vi.fn(async(url:string)=>url==='/rpg-hall.json'?new Promise<Response>(r=>{resolveHall=r}):Response.json(url.endsWith('/library?shelf=personal')?published:url.endsWith('/sessions')?[]:{})));
 render(<MemoryRouter><RpgPage/></MemoryRouter>);
 await screen.findByRole('article',{name:'地球online'});
 expect(screen.queryByRole('article',{name:'派生副本'})).toBeNull();
 resolveHall(Response.json(hall));
 const ordinary=await screen.findByRole('article',{name:'试读普通版'});
 expect(screen.getByRole('article',{name:'同名自制作品'})).toBeInTheDocument();
 for(const name of ['派生副本','镜像原文','镜像普通','试读原文'])expect(screen.queryByRole('article',{name})).toBeNull();
 const select=within(ordinary).getByRole('combobox');
 fireEvent.change(select,{target:{value:(select as HTMLSelectElement).options[1].value}});
 expect(within(ordinary).getByRole('link')).toHaveAttribute('href',expect.stringContaining(ref('b').versionId));
 fireEvent.change(select,{target:{value:''}});
 expect(within(ordinary).getByRole('link')).toHaveAttribute('href',expect.stringContaining(base.versionId));
 fireEvent.click(screen.getByRole('button',{name:/无前端卡/}));
 expect(screen.getAllByRole('article')).toHaveLength(1);
 expect(within(screen.getByRole('article',{name:raw.name})).getByRole('link')).toHaveAttribute('href','/rpg/hall/'+raw.id+'/'+raw.versionId+'/chat');
});
it.each([['1',true],['',false]])('uses the archive chat when enabled in an offline hall (%s)',async(value,native)=>{
 vi.stubEnv('VITE_RPG_HALL_OFFLINE','1');vi.stubEnv('VITE_RPG_HALL_NATIVE_CHAT',String(value));
 vi.stubEnv('VITE_RPG_HALL_PORT','19040');
 vi.stubGlobal('fetch',vi.fn(async()=>Response.json(hall)));
 render(<MemoryRouter><RpgPage/></MemoryRouter>);
 fireEvent.click(await screen.findByRole('button',{name:/无前端卡/}));
 const href=within(screen.getByRole('article',{name:raw.name})).getByRole('link').getAttribute('href')!;
 expect(native?href==='/rpg/hall/'+raw.id+'/'+raw.versionId+'/chat':href.endsWith('#chat')).toBe(true);
});
it('leaves personal publications and builtins available when the hall is not enabled',async()=>{
 vi.stubEnv('VITE_RPG_AUTHORING_PORT','19040');vi.stubEnv('VITE_RPG_HALL_ENABLED','');vi.stubEnv('VITE_RPG_HALL_PORT','');
 const fetcher=vi.fn(async(url:string)=>Response.json(url.endsWith('/library')?published:url.endsWith('/sessions')?[]:{}));vi.stubGlobal('fetch',fetcher);
 render(<MemoryRouter><RpgPage/></MemoryRouter>);
 await screen.findByRole('article',{name:'同名自制作品'});expect(screen.queryByRole('group',{name:'卡片分类'})).toBeNull();
 expect(fetcher.mock.calls.map(r=>r[0])).not.toContain('/rpg-hall.json');
});

it('falls back only for the legacy host diagnostic for the personal shelf',async()=>{
 const target='http://127.0.0.1:19040', controller=new AbortController();
 for(const [code,path,status,calls] of [
  ['AUTHORING_QUERY_INVALID','/shelf',422,2],['AUTHORING_QUERY_INVALID','/other',422,1],
  ['AUTHORING_ROUTE_NOT_FOUND','/shelf',404,1],
 ] as const){
  const fetcher=vi.fn().mockResolvedValueOnce(Response.json({error:{code,path}},{status})).mockResolvedValueOnce(Response.json(published));
  vi.stubGlobal('fetch',fetcher);await fetchLibrary(target,true,controller.signal);
  expect(fetcher).toHaveBeenCalledTimes(calls);expect(fetcher.mock.calls[0][0]).toContain('?shelf=personal');
  if(calls===2)expect(fetcher.mock.calls[1][0]).toBe(target+'/rpg-app/api/authoring/library');
 }
});

it('hides retained versions and their mods from both the hall and personal fallback',()=>{
 const older={...base,...ref('d'),mods:[{...ref('e'),name:'旧版本专用'}]};
 const result=readHall({...hall,retainedEntries:[older]},'19040',window.location);
 expect(result.works.map(work=>work.id)).toEqual([base.id,raw.id]);
 expect([...result.ownedIds].sort()).toEqual(['a','b','c','d','e'].map(key=>ref(key).id));
 expect(()=>readHall({...hall,retainedEntries:[base]},'19040',window.location)).toThrow();
});
