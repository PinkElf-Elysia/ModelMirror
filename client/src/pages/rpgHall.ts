import {hallRoute} from '../../../experiments/ai-rpg-engine/card-replica/src/hall-route';
import {workbenchHref, type LibraryWork} from './rpgLibrary';

export type HallCatalog = {works: LibraryWork[]; ownedIds: Set<string>};
type Page = Pick<Location, 'protocol'|'hostname'|'port'>;
const isRecord = (value: unknown): value is Record<string,unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value);

export function readHall(value: unknown, port: string, page: Page, legacyOffline=false): HallCatalog {
  if (!isRecord(value) || value.format !== 'modelmirror.rpg.hall/1' || !Array.isArray(value.entries) ||
      (value.retainedEntries !== undefined && !Array.isArray(value.retainedEntries))) {
    throw Error('Invalid hall catalog');
  }
  const ownedIds = new Set<string>();
  function reference(entry: Record<string,unknown>) {
    const {id, versionId} = entry;
    if (typeof id !== 'string' || !/^work-[a-f0-9]{64}$/.test(id) || ownedIds.has(id) ||
        typeof versionId !== 'string' || !/^version-[a-f0-9]{64}$/.test(versionId)) {
      throw Error('Invalid hall version');
    }
    const href = workbenchHref(port, page, {id, versionId});
    if (!href) throw Error('Unavailable hall player');
    ownedIds.add(id);
    const player=new URL(href);
    if(!legacyOffline)player.searchParams.set('library',page.protocol+'//'+page.hostname+(page.port?':'+page.port:'')+'/rpg');
    return {id, href:player.href, chat:hallRoute(id,versionId)!.chat};
  }
  function readEntry(entry: unknown): LibraryWork {
    if (!isRecord(entry) || (entry.category !== 'normal' && entry.category !== 'no-frontend') ||
        typeof entry.name !== 'string' || !entry.name.trim() || typeof entry.description !== 'string' ||
        !Array.isArray(entry.tags) || !entry.tags.every((tag: unknown) => typeof tag === 'string') ||
        !Array.isArray(entry.mods) || (entry.category === 'no-frontend' && entry.mods.length > 0)) {
      throw Error('Invalid hall entry');
    }
    const ref = reference(entry);
    const mods = entry.mods.map((m: unknown) => {
      if (!isRecord(m) || typeof m.name !== 'string' || !m.name.trim()) throw Error('Invalid hall mod');
      return {name: m.name, href: reference(m).href};
    });
    return {id:ref.id, href:entry.category === 'no-frontend' ? (legacyOffline?ref.href+'#chat':ref.chat) : ref.href,
      name:entry.name, description:entry.description, tags:entry.tags, category:entry.category,
      art:'', mark:Array.from(entry.name)[0] || '作', mods, source:'hall'};
  }
  const works = value.entries.map(readEntry);
  if (Array.isArray(value.retainedEntries)) value.retainedEntries.forEach(readEntry);
  return {works, ownedIds};
}

export async function fetchLibrary(origin:string, personal:boolean, signal:AbortSignal) {
  const url=origin+'/rpg-app/api/authoring/library';
  const options={signal,credentials:'omit' as const};
  const response=await fetch(personal?url+'?shelf=personal':url,options);
  if(personal && response.status===422) {
    const diagnostic=await response.clone().json().catch(()=>null);
    if(diagnostic?.error?.code==='AUTHORING_QUERY_INVALID' && diagnostic.error.path==='/shelf') {
      return fetch(url,options);
    }
  }
  return response;
}
