import assert from 'node:assert/strict';
import {createHash} from 'node:crypto';
import {readFile} from 'node:fs/promises';
import test from 'node:test';

const root = new URL('../story-hall/', import.meta.url);
const samples = new Set(['normal-c081', 'normal-c210', 'normal-earth-full']);

test('every refined edition and independent example keeps its matching raw edition and release bytes', async () => {
  const manifest = JSON.parse(await readFile(new URL('manifest.json', root), 'utf8'));
  const index = await readFile(new URL('refined-index.md', root), 'utf8');
  const normals = manifest.entries.filter(item => item.category === 'normal');
  const originals = new Map(manifest.entries.filter(item => item.category === 'no-frontend').map(item => [item.id, item]));
  const ids = new Set(manifest.entries.map(item => item.id));
  assert.equal(ids.size, manifest.entries.length);
  assert.equal(normals.length, 265);
  assert.equal(originals.size, 265);
  const [rounds, examples] = index.split('## 独立样卡');
  const links = section => [...section.matchAll(/\]\(normal\/([a-z0-9-]+)\.json\)/g)].map(match => match[1]);
  const grouped = links(rounds);
  assert.equal(grouped.length, 262);
  assert.equal(new Set(grouped).size, grouped.length);
  assert.deepEqual(new Set(links(examples)), samples);
  assert.deepEqual(new Set([...grouped, ...samples]), new Set(normals.map(item => item.id)));

  for (const item of normals) {
    const original = originals.get(item.id.replace(/^normal-/, 'raw-'));
    assert.ok(original, item.id);
    assert.notEqual(item.configSha256, original.configSha256, item.id);
  }
  const packages = manifest.entries.flatMap(item => [item, ...(item.mods ?? [])]);
  assert.equal(packages.length, 531);
  for (const item of packages) {
    const bytes = await readFile(new URL(item.config, root));
    assert.equal(createHash('sha256').update(bytes).digest('hex'), item.configSha256, item.id);
  }
});
