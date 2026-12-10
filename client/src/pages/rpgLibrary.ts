import {worlds} from '../../../experiments/ai-rpg-engine/card-replica/src/presentation';
import {localAuthoringHref} from './rpgAuthoringLink';
export type LibraryWork = {kind?:'world'|'character'; id:string; name:string; description:string; tags:string[]; art:string; artPosition?:string; mark:string; href:string; source:'builtin'|'published'|'hall'; category?:'normal'|'no-frontend'; mods?:{name:string;href:string}[]; version?:number; publishedAt?:string};
// Library-only covers do not alter saved-session runtime fingerprints.
const libraryCovers:Record<string,string>={
  'harry-potter':'/rpg-covers/harry-potter-user.png',
  douluo:'/rpg-covers/douluo-original.gif',
  god:'/rpg-covers/god-original.gif',
  cultivation:'/rpg-covers/cultivation-original.png',
  earth:'/rpg-covers/earth-generated.png',
  rpg05:'/rpg-covers/rpg05-generated.png',
};
// Display copy stays outside the immutable card runtime used by existing saves.
const libraryCopy:Record<typeof worlds[number]['id'],{name?:string;description:string}>={
  'harry-potter':{description:'收到霍格沃茨的来信，选择作品、血统与魔杖，在魔法世界展开属于自己的故事。'},
  'american-horror':{description:'在 2018 年的灵质灾变中选择融合宇宙或单作品，建立档案，踏入第一起恐怖事件。'},
  slime:{description:'选择时间线、角色与能力，从朱拉大森林启程，写下自己的转生故事。'},
  'modern-life':{description:'从现代现实或自定世界出发，写下主角和相遇的人，让工作、金钱与关系随你的选择而变化。'},
  'type-moon':{description:'在根源续接档案馆选择作品世界线，登记魔术师或英灵身份，沿自己的切入点展开故事。'},
  'star-rail':{description:'沿星神曾行之途穿越银河。愿此行，终抵群星。'},
  doupo:{description:'从乌坦城到大千世界，在斗气大陆走出自己的传奇。'},
  oasis:{description:'在 2045 年的现实与绿洲之间切换身份，探索由电影、动漫和游戏构成的虚拟宇宙。'},
  genshin:{description:'选择旅行者、原著角色或自创角色，从七国主线、间章或节日启程。'},
  cyberpunk:{description:'在 2077 年的新巴比伦选择出身、职业与 AI 伴侣，从五层城区中开始自己的故事。'},
  daomu:{description:'长沙雨夜，盘口的煤油灯还亮着。选定篇章、身份与手艺，写下你的卷宗。'},
  naruto:{description:'从忍者学校到忍界大战，选择篇章，写下自己的忍道。'},
  elderland:{description:'踏入艾尔德兰，在王国、遗迹与荒野间冒险，用剑与魔法走出自己的道路。'},
  medieval:{description:'回到公元四至十五世纪，从出身与技艺起步，在生计、信仰和战乱间经营一生。'},
  jinyong:{description:'走进金庸笔下的江湖，拜师学艺、结交群侠，在恩怨与抉择中写下自己的武林传奇。'},
  'ai-girls':{description:'与八位性格各异的 AI 娘同住一屋，在拌嘴、陪伴与意外中，开启热闹的都市日常。'},
  douluo:{description:'觉醒专属武魂，猎取魂环、磨炼魂技，与伙伴并肩踏上斗罗大陆的魂师之路。'},
  'dragon-raja':{description:'加入卡塞尔学院，走进混血种与龙族的隐秘世界，在任务、羁绊与命运之间作出选择。'},
  'blue-fish':{description:'和蓝色大肥鱼一起打磨角色、世界观与提示词，把零散灵感整理成可继续创作的设定。'},
  'lord-of-mysteries':{description:'走进蒸汽与神秘交织的时代，调查隐秘、结识非凡者，在迷雾中探索自己的非凡途径。'},
  ancient:{name:'古代人生模拟器',description:'选择时代与出身，从市井烟火到庙堂风云，在家业、人情与世事之间经营你的古代人生。'},
  earth:{name:'地球online',description:'自定出身与天赋，重启一段现代人生，在求学、事业与人际关系中尝试不同的生活。'},
  god:{name:'上帝模拟器',description:'以神明之身降临世界，创造文明、改写规则，观察众生如何回应你的每一次干预。'},
  cultivation:{name:'修仙大世界',description:'设定灵根与出身，拜入宗门、寻访机缘，在凡界、仙界与神界间走出自己的修行路。'},
  rpg05:{name:'无限世界',description:'穿行不同世界，以新的身份展开冒险，在一次次选择与相遇中，书写属于你的无限旅程。'},
};
export const builtinWorks:LibraryWork[] = worlds.map(w=>({id:w.id,name:libraryCopy[w.id].name||w.name,description:libraryCopy[w.id].description,tags:[w.genre],art:libraryCovers[w.id]||w.art,artPosition:w.id==='harry-potter'?'50% 0%':libraryCovers[w.id]?'50% 50%':undefined,mark:w.mark,href:'/rpg/'+w.id,source:'builtin'}));
export function authoringOrigin(port:string|undefined,page:Pick<Location,'protocol'|'hostname'|'port'>) {
  return localAuthoringHref(port,page) ? `http://127.0.0.1:${port}` : undefined;
}
export function workbenchHref(port:string|undefined,page:Pick<Location,'protocol'|'hostname'|'port'>, work?:{id:string;versionId:string}) {
  const base=localAuthoringHref(port,page); if(!base)return;
  const url=new URL(work?'/play':base,authoringOrigin(port,page));
  url.searchParams.set('library',`http://127.0.0.1${page.port?':'+page.port:''}/rpg`);
  if(work){url.searchParams.set('work',work.id);url.searchParams.set('version',work.versionId);}
  return url.href;
}
export function readPublishedWorks(value:unknown,port:string|undefined,page:Pick<Location,'protocol'|'hostname'|'port'>):LibraryWork[] {
  const origin=authoringOrigin(port,page);
  if(!origin||!value||typeof value!=='object'||!('format' in value)||value.format!=='modelmirror.rpg.library/1'||!('works' in value)||!Array.isArray(value.works))throw Error('Invalid library');
  const ids=new Set<string>();
  return value.works.map(w=>{
    if(!w||typeof w!=='object'||typeof w.id!=='string'||!/^work-[a-f0-9]{64}$/.test(w.id)||ids.has(w.id)||typeof w.versionId!=='string'||!/^version-[a-f0-9]{64}$/.test(w.versionId)||typeof w.name!=='string'||typeof w.description!=='string'||!Array.isArray(w.tags)||!w.tags.every((t:unknown)=>typeof t==='string')||!Number.isSafeInteger(w.versionNumber)||w.versionNumber<1||typeof w.publishedAt!=='string'||!Number.isFinite(Date.parse(w.publishedAt)))throw Error('Invalid work');
    if(w.kind!==undefined&&!['world','character'].includes(w.kind))throw Error('Invalid work kind');
    ids.add(w.id);
    const cover=`/rpg-app/api/authoring/library/${w.id}/${w.versionId}/cover`;
    if(w.cover!==null&&w.cover!==cover)throw Error('Invalid cover');
    return {kind:w.kind||'world',id:w.id,name:w.name,description:w.description,tags:w.tags,art:w.cover?origin+cover:'',mark:Array.from(String(w.name).trim())[0]||'作',href:workbenchHref(port,page,w)!,source:'published',version:w.versionNumber,publishedAt:w.publishedAt};
  });
}
