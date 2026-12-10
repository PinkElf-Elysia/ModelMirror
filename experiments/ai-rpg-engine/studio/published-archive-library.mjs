import {readFile, realpath} from 'node:fs/promises';
import {isAbsolute, join, relative, resolve, sep} from 'node:path';
import {fail, sha} from '../plugins/catalog.mjs';
import {createPublishedArchiveCard} from './published-archive-card.mjs';

const workPattern = /^work-[a-f0-9]{64}$/;
const versionPattern = /^version-[a-f0-9]{64}$/;
const routePattern = /^\/rpg-app\/hall\/(work-[a-f0-9]{64})\/(version-[a-f0-9]{64})\/chat\/(.*)$/;

export async function loadPublishedArchiveLibrary(directory, publishedCatalog) {
  const root = await realpath(directory);
  const [manifest, published] = await Promise.all([join(root, 'manifest.json'), publishedCatalog || join(root, 'published.json')]
    .map(async path => JSON.parse(await readFile(path, 'utf8'))));
  if (manifest.format !== 'modelmirror.rpg.hall-import/1' || published.format !== 'modelmirror.rpg.hall/1' ||
      !Array.isArray(manifest.entries) || !manifest.entries.length || !Array.isArray(published.entries) ||
      [manifest.retainedEntries, published.retainedEntries].some(entries => entries !== undefined && !Array.isArray(entries))) throw Error('Invalid published hall catalog');
  const packages = new Map();
  function register(key, item) {
    if (!/^[a-f0-9]{64}$/.test(item.configSha256) || !item.config || isAbsolute(item.config)) throw Error('Invalid hall package');
    const fingerprint = sha(JSON.stringify([key, item.configSha256]));
    const workId = 'work-' + sha('authoring-create:hall-' + fingerprint);
    if (packages.has(workId)) throw Error('Duplicate hall package');
    packages.set(workId, item);
    return workId;
  }
  const owners = new Map();
  const records = new Map();
  function bind(ref, owner) {
    const item = packages.get(ref.id);
    if (!item || !workPattern.test(ref.id) || !versionPattern.test(ref.versionId) ||
        records.has(ref.id) || owners.get(ref.id) !== owner || item.name !== ref.name) throw Error('Unmatched published hall version');
    const cardId = 'hall-' + sha(ref.id + '/' + ref.versionId).slice(0, 48);
    records.set(ref.id, {workId: ref.id, versionId: ref.versionId, name: ref.name, cardId, item});
  }
  // Match visible and retained references separately so neither group can disguise a missing version.
  for (const [items, refs] of [[manifest.entries, published.entries], [manifest.retainedEntries ?? [], published.retainedEntries ?? []]]) {
    for (const item of items) {
      const owner = register(item.id, item);
      for (const mod of item.mods || []) {
        if (mod.baseSha256 !== item.configSha256) throw Error('Incorrect hall mod base');
        owners.set(register([item.id, mod.id], mod), owner);
      }
    }
    for (const entry of refs) {
      bind(entry, undefined);
      for (const mod of entry.mods) bind(mod, entry.id);
    }
    if (records.size !== packages.size) throw Error('Incomplete published hall catalog');
  }
  return {
    match(pathname) {
      const match = routePattern.exec(pathname);
      const record = match && records.get(match[1]);
      if (!record || record.versionId !== match[2]) return null;
      return {record, route: match[3]};
    },
    async card({workId, versionId, cardId, item}) {
      const target = await realpath(resolve(root, item.config));
      const local = relative(root, target);
      if (!local || isAbsolute(local) || local === '..' || local.startsWith('..' + sep)) throw fail('INVALID_HALL_PACKAGE', 500);
      const bytes = await readFile(target);
      if (sha(bytes) !== item.configSha256) throw fail('HALL_PACKAGE_CHECKSUM_MISMATCH', 500);
      const pkg = JSON.parse(bytes.toString('utf8').replace(/^\uFEFF/, ''));
      return createPublishedArchiveCard({cardId, workId, versionId, document: (pkg.configuration || pkg).document});
    },
  };
}
