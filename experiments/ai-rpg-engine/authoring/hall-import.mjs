import {readFile, realpath, rename, writeFile} from 'node:fs/promises';
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path';
import {AuthoringStore} from './store.mjs';
import {isHash, isId, parseJson, sha256} from './contracts.mjs';
import {descriptionText} from './library.mjs';

const [manifest, directory, catalog, ...options] = process.argv.slice(2);
if (!manifest || !directory || !catalog || options.some(value => value !== '--recover')) {
  throw Error('Usage: node hall-import.mjs manifest.json work-store catalog.json [--recover]');
}
const root = await realpath(dirname(resolve(manifest)));
const input = parseJson(await readFile(manifest, 'utf8'));
if (input.format !== 'modelmirror.rpg.hall-import/1' || !Array.isArray(input.entries) || !input.entries.length ||
    (input.retainedEntries !== undefined && !Array.isArray(input.retainedEntries))) {
  throw Error('Invalid hall manifest');
}

function requireEntry(item, ids) {
  if (!item || !isId(item.id) || ids?.has(item.id) || typeof item.name !== 'string' || !item.name.trim()) {
    throw Error('Invalid or duplicate hall entry: ' + item?.id);
  }
  ids?.add(item.id);
}

async function load(item) {
  if (!isHash(item.configSha256) || typeof item.config !== 'string' || isAbsolute(item.config)) {
    throw Error('Invalid package reference: ' + item.id);
  }
  const target = await realpath(resolve(root, item.config));
  const rel = relative(root, target);
  if (rel === '..' || rel.startsWith('..' + sep) || isAbsolute(rel)) throw Error('Package outside manifest directory');
  const bytes = await readFile(target);
  if (sha256(bytes) !== item.configSha256) throw Error('Package checksum mismatch: ' + item.id);
  return parseJson(bytes.toString('utf8').replace(/^\uFEFF/, ''));
}

// Operation IDs bind both the stable release key and exact bytes. Repeating an
// interrupted import recovers the same work/version without creating a duplicate.
async function install(store, key, item) {
  const value = await load(item);
  const checked = await store.inspectImport(value);
  const issues = [...(checked.issues || []), ...(checked.publicationIssues || [])];
  if (!checked.valid || issues.length) throw Error(item.id + ' ' + JSON.stringify(issues));
  const fingerprint = sha256(JSON.stringify([key, item.configSha256]));
  const imported = await store.importPackage({
    operationId: 'hall-' + fingerprint, expectedRevision: null, workId: null,
    payload: value, expectedImportHash: checked.payloadHash,
  });
  const frozen = await store.publish(imported.workId, {
    operationId: 'freeze-' + fingerprint, expectedRevision: imported.revision,
  });
  return {ref: {id: imported.workId, versionId: frozen.result.versionId}, document: (value.configuration ?? value).document};
}

const fingerprints = new Set();
const retained = input.retainedEntries ?? [];
function checkIdentity(key, item) {
  const identity = JSON.stringify([key, item.configSha256]);
  if (fingerprints.has(identity)) throw Error('Duplicate hall package: ' + item.id);
  fingerprints.add(identity);
}
function validateEntry(item, ids) {
  requireEntry(item, ids);
  checkIdentity(item.id, item);
  if (!['normal', 'no-frontend'].includes(item.category) || !Array.isArray(item.mods ?? [])) {
    throw Error('Invalid card category or mods: ' + item.id);
  }
  const modIds = new Set();
  for (const mod of item.mods ?? []) {
    requireEntry(mod, modIds);
    checkIdentity([item.id, mod.id], mod);
    if (item.category !== 'normal' || mod.baseSha256 !== item.configSha256) throw Error('Invalid mod binding: ' + item.id);
  }
}

const publicIds = new Set();
for (const item of input.entries) validateEntry(item, publicIds);
for (const item of retained) validateEntry(item);

async function installEntries(store, rows) {
  const entries = [];
  for (const item of rows) {
    const {ref, document} = await install(store, item.id, item);
    const mods = [];
    for (const mod of item.mods ?? []) {
      const variant = await install(store, [item.id, mod.id], mod);
      mods.push({name: mod.name, ...variant.ref});
    }
    entries.push({...ref, name: item.name, category: item.category,
      description: descriptionText(document.sources.description), tags: document.metadata.tags, mods});
    if (entries.length % 50 === 0) console.log('Imported ' + entries.length);
  }
  return entries;
}

// Only run with exclusive access to the destination store. The public catalog
// is replaced after every package and version-specific mod has been verified.
const store = await AuthoringStore.open(resolve(directory), {recoverDeadOwner: options.includes('--recover')});
try {
  const entries = await installEntries(store, input.entries);
  const retainedEntries = await installEntries(store, retained);
  const catalogData = {format: 'modelmirror.rpg.hall/1', entries};
  if (retainedEntries.length) catalogData.retainedEntries = retainedEntries;
  const temporary = resolve(catalog) + '.' + process.pid + '.tmp';
  await writeFile(temporary, JSON.stringify(catalogData), 'utf8');
  await store.rememberHallWorks([...entries, ...retainedEntries].flatMap(entry => [entry.id, ...entry.mods.map(mod => mod.id)]));
  await rename(temporary, resolve(catalog));
  console.log('Catalog ready: ' + entries.length);
} finally {
  await store.close();
}
