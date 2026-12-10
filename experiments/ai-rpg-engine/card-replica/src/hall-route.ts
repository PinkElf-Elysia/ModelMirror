export function hallRoute(work:unknown,version:unknown) {
 if(typeof work!=='string'||!/^work-[a-f0-9]{64}$/.test(work)||
    typeof version!=='string'||!/^version-[a-f0-9]{64}$/.test(version))return null;
 const key=work+'/'+version;
 return {key,storage:'hall/'+key,config:'hall-'+version.slice(8),chat:'/rpg/hall/'+key+'/chat',root:'/rpg-app/hall/'+key+'/chat/'};
}
export function currentHall() {
 if(typeof location==='undefined')return null;
 const match=location.pathname.match(/^\/rpg-app\/hall\/([^/]+)\/([^/]+)\/chat\/$/);
 return match?hallRoute(match[1],match[2]):null;
}
export const validHandoff=(value:string|null):value is string=>!!value&&/^[a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12}$/.test(value);
export const handoffKey=(key:string,token:string)=>'rpg-hall-opening:'+key+':'+token;
