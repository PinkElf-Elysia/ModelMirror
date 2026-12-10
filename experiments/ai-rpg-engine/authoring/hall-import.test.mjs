import assert from 'node:assert/strict';
import {execFile} from 'node:child_process';
import {randomUUID} from 'node:crypto';
import {copyFile, mkdir, mkdtemp, readFile, readdir, rm, writeFile} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {dirname, join} from 'node:path';
import test from 'node:test';
import {fileURLToPath} from 'node:url';
import {promisify} from 'node:util';
import {startAuthoringServer} from './server.mjs';
import {loadPublishedArchiveLibrary} from '../studio/published-archive-library.mjs';
import {createPublishedArchiveHost} from '../studio/published-archive-host.mjs';
import {AuthoringStore} from './store.mjs';

const run = promisify(execFile);
const importer = fileURLToPath(new URL('./hall-import.mjs', import.meta.url));
const source = fileURLToPath(new URL('../story-hall/', import.meta.url));

test('a raw edition and its refined counterpart stay distinct across imports, with the mod pinned to its base', async t => {
  const root = await mkdtemp(join(tmpdir(), 'modelmirror-hall-'));
  t.after(() => rm(root, {recursive: true, force: true}));
  const full = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
  const entries = ['normal-c100', 'raw-c100'].map(id => full.entries.find(row => row.id === id));
  const [base, raw] = entries;
  const [mod] = base.mods;
  for (const {config} of [base, raw, mod]) {
    await mkdir(join(root, dirname(config)), {recursive: true});
    await copyFile(join(source, config), join(root, config));
  }
  const path = join(root, 'manifest.json');
  const catalog = join(root, 'catalog.json');
  const store = join(root, 'works');
  const manifest = {format: full.format, entries};
  const save = () => writeFile(path, JSON.stringify(manifest));
  const invoke = () => run(process.execPath, [importer, path, store, catalog]);
  await save();
  await invoke();
  const snapshot = await readFile(catalog, 'utf8');
  const [normal, original] = JSON.parse(snapshot).entries;
  assert.deepEqual([normal.category, original.category], ['normal', 'no-frontend']);
  assert.equal(normal.mods.length, 1);
  assert.equal(original.mods.length, 0);
  assert.equal(new Set([normal.id, original.id, normal.mods[0].id]).size, 3);
  await invoke();
  assert.equal(await readFile(catalog, 'utf8'), snapshot);
  assert.equal((await readdir(join(store, 'works'))).length, 3);
  // A user's independently published copy of the same card must remain visible.
  const personalStore = await AuthoringStore.open(store);
  const payload = JSON.parse(await readFile(join(root, base.config), 'utf8'));
  const {payloadHash} = await personalStore.inspectImport(payload);
  const personal = await personalStore.importPackage({operationId: 'personal-copy', workId: null,
    expectedRevision: null, payload, expectedImportHash: payloadHash});
  await personalStore.publish(personal.workId, {operationId: 'publish-personal', expectedRevision: personal.revision});
  await personalStore.close();
  const host = await startAuthoringServer({directory: store, creatorExperience: true});
  try {
    const listing = host.origin + '/rpg-app/api/authoring/library';
    const filtered = await (await fetch(listing + '?shelf=personal')).json();
    assert.deepEqual(filtered.works.map(work => work.id), [personal.workId]);
    assert.equal((await (await fetch(listing)).json()).works.length, 4);
    assert.equal((await fetch(listing + '?shelf=other')).status, 422);
  } finally {
    await host.close();
  }
  mod.baseSha256 = raw.configSha256;
  await save();
  await assert.rejects(invoke, /Invalid mod binding/);
  mod.baseSha256 = base.configSha256;
  await save();
  await writeFile(join(root, raw.config), '{}');
  await assert.rejects(invoke, /Package checksum mismatch/);
  assert.equal(await readFile(catalog, 'utf8'), snapshot);
});

test('a retained edition keeps its exact author link, native route and existing save after its replacement', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'hall-retained-'));
  t.after(() => rm(dir, {recursive:true,force:true}));
  const {format, entries} = JSON.parse(await readFile(join(source, 'manifest.json'), 'utf8'));
  const old = entries.find(row => row.id === 'raw-c100');
  const replacement = {...entries.find(row => row.id === 'raw-c193'), id:old.id};
  for (const {config} of [old, replacement]) {
    await mkdir(dirname(join(dir, config)), {recursive:true});
    await copyFile(join(source, config), join(dir, config));
  }
  const manifest = join(dir,'manifest.json'), catalog = join(dir,'published.json'), works = join(dir,'works');
  const save = value => writeFile(manifest, JSON.stringify({format,...value}));
  const install = () => run(process.execPath,[importer,manifest,works,catalog]);
  const published = async () => JSON.parse(await readFile(catalog,'utf8'));
  const route = ref => '/rpg-app/hall/'+ref.id+'/'+ref.versionId+'/chat/';
  async function openChat(ref) {
    const library = await loadPublishedArchiveLibrary(dir);
    const {record} = library.match(route(ref));
    const card = await library.card(record);
    return createPublishedArchiveHost(join(dir,'state',card.cardId), null, {card});
  }
  await save({entries:[old]});
  await install();
  const before = await published();
  assert.equal(before.retainedEntries, undefined);
  const [first] = before.entries;
  const original = await openChat(first);
  let saved;
  try {
    // The offline host replies from a local fixture and never contacts a model.
    saved = await original.store.create({opening:''});
    const request = async (suffix, data) => {
      let result;
      await original.handle({route:'api/sessions/'+saved.id+suffix, method:data?'POST':'GET',
        query:new URLSearchParams(), data:data??{}, plugins:original.plugins,
        send(status, body) { assert.equal(status,200); result=body; }});
      return result;
    };
    const policy = await request('/memory-palace');
    await request('/send', {operationId:randomUUID(), expectedSessionRevision:policy.sessionRevision,
      expectedMemoryRevision:policy.memoryRevision, expectedContextPolicyRevision:policy.effectivePolicy.revision,
      input:'故事馆旧档测试：我在门口等候。'});
    saved=await original.store.read(saved.id);
    assert.equal(saved.turns.length,1);
    assert(JSON.stringify(saved.turns).includes('故事馆旧档测试'));
  } finally { await original.plugins.close(); }
  const overlay = {entries:[replacement], retainedEntries:[old]};
  await save(overlay);
  await install();
  const after = await published();
  assert.deepEqual(after.retainedEntries, [first]);
  const [current] = after.entries;
  assert.notEqual(current.id, first.id);
  assert.notEqual(current.versionId, first.versionId);
  await install();
  assert.deepEqual(await published(), after);
  const retained = await openChat(first), visible = await openChat(current);
  try {
    const reopened = await retained.store.read(saved.id);
    assert.deepEqual(reopened, saved);
    assert.equal(retained.store.status(reopened).compatible, true);
    await assert.rejects(visible.store.read(saved.id));
    assert.equal(visible.store.status(reopened).compatible, false);
  } finally { await retained.plugins.close(); await visible.plugins.close(); }
  const chatOrigin='http://localhost:5173';
  const envNames=['RPG_HALL_CHAT_ORIGIN','RPG_HALL_CATALOG'];
  const previous=envNames.map(k=>process.env[k]);
  let author;
  try {
    process.env.RPG_HALL_CHAT_ORIGIN=chatOrigin;
    process.env.RPG_HALL_CATALOG=catalog;
    author=await startAuthoringServer({directory:works,creatorExperience:true});
  } finally {
    envNames.forEach((k,i)=>{if(previous[i]===undefined)delete process.env[k];else process.env[k]=previous[i];});
  }
  try {
    for(const ref of [current, first]){
      const res=await fetch(author.origin+'/play?'+new URLSearchParams({work:ref.id,version:ref.versionId,library:chatOrigin+'/rpg'}));
      assert.equal(res.status,200);
      assert((await res.text()).includes('data-hall-chat="'+chatOrigin+'/rpg/hall/'+ref.id+'/'+ref.versionId+'/chat"'));
    }
    const url=author.origin+'/rpg-app/api/authoring/library';
    assert.deepEqual((await (await fetch(url+'?shelf=personal')).json()).works,[]);
    assert.deepEqual(new Set((await (await fetch(url)).json()).works.map(w=>w.id)),new Set([first.id,current.id]));
  } finally { await author.close(); }
  await writeFile(catalog,JSON.stringify({...after,entries:[first],retainedEntries:[current]}));
  await assert.rejects(loadPublishedArchiveLibrary(dir), /Unmatched published hall version/);
  await writeFile(catalog,JSON.stringify(after));
  await save({...overlay,retainedEntries:[old,replacement]});
  await assert.rejects(install,/Duplicate hall package/);
  await save(overlay);
  await writeFile(join(dir,old.config),'{}');
  await assert.rejects(install,/Package checksum mismatch/);
  assert.deepEqual(await published(),after);
});
