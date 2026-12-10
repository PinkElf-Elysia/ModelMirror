import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile, readdir} from 'node:fs/promises';
import {canonical, sha256} from '../authoring/contracts.mjs';
import {buildWorldbookPlan} from '../authoring/worldbook.mjs';
import {createPublishedArchiveCard} from './published-archive-card.mjs';
import {createCardContext} from './card-context.mjs';

const root = new URL('../story-hall/', import.meta.url);
const json = async file => JSON.parse(await readFile(new URL(file, root), 'utf8'));
const manifest = await json('manifest.json');
const sample = (await json('normal/normal-c009.json')).configuration.document;
const ref = {cardId: 'published-example', workId: 'work-' + '1'.repeat(64), versionId: 'version-' + '2'.repeat(64)};
const limits = {scanChars: 2000000, injectedChars: 1000000, systemChars: 1000000, userChars: 1000000};
const native = async (document, currentInput) => (await buildWorldbookPlan({document, currentInput,
  operationId: 'archive-equivalence', revision: 0, turns: [], draws: [], capacity: limits})).assembly;

test('all fixed hall editions and their version-specific mod register and match native assembly', async () => {
  const editions = manifest.entries.flatMap(entry => [entry, ...(entry.mods ?? [])]);
  const packages = (await Promise.all(['normal', 'raw', 'mods'].map(async shelf =>
    (await readdir(new URL(shelf + '/', root))).filter(file => file.endsWith('.json')).map(file => shelf + '/' + file)
  ))).flat();
  assert.ok(packages.length > 0);
  assert.deepEqual(editions.map(edition => edition.config).sort(), packages.sort());
  for (const edition of editions) {
    const bytes = await readFile(new URL(edition.config, root));
    assert.equal(sha256(bytes), edition.configSha256);
    const pack = JSON.parse(bytes), doc = (pack.configuration ?? pack).document;
    const card = createPublishedArchiveCard({...ref, document: doc});
    const keyword = doc.worldbook.entries.find(e => e.enabled)?.keywords[0];
    const input = keyword ? '我要打听' + keyword : '我想先在大厅附近停一停。';
    const expected = await native(doc, input);
    assert.equal(card.configurationHash, sha256(canonical(doc)), edition.id);
    assert.deepEqual(card.assemble({history: []}, input).messages, [
      {role: 'system', content: expected.system}, {role: 'user', content: expected.user}
    ], edition.id);
  }
});

test('free opening uses actual text, includes ordered wrappers and leaves existing history intact', async () => {
  const doc = structuredClone(sample);
  const first = doc.worldbook.entries[0];
  doc.sources.system = '固定主持词'; doc.sources.prefix = '案簿'; doc.sources.suffix = '完';
  doc.settings.orders.system = 50;
  doc.enhancements.dialogue.opening = '建议开场';
  doc.worldbook.entries = [1,2,3].map((n) => ({...first, id: 'term-' + n, name: '词条' + n,
    body: '材料' + n, order: n===1?49:50, keywords: n===3?['不在本次输入']:['案簿']}));
  const card = createPublishedArchiveCard({...ref, document:doc});
  assert.equal(card.opening, '建议开场');
  const history = [{role:'user', content:'不在本次输入'}, {role:'assistant',content:'前一轮结果'}];
  const turn = card.assemble({history, characterText:'旧草稿'}, '我来探望朋友。');
  assert.deepEqual(turn.messages, [{role:'system',content:'材料1\n\n固定主持词\n\n材料2'}, ...history, {role:'user',content:'案簿\n\n我来探望朋友。\n\n完'}]);
  const expected = await native(doc, '我来探望朋友。');
  assert.equal(turn.current, expected.user);
  doc.sources.system = '被修改的草稿';
  assert.equal(card.system, '固定主持词');
  assert.equal(card.assemble({history: []}, '新的自由输入').messages[0].content, expected.system);
});

test('old archive context can assemble a free first turn with no character snapshot', () => {
  const card = createPublishedArchiveCard({...ref,document:sample});
  const context = createCardContext({cardId:card.cardId,assemble:card.assemble});
  const s = {history:[],turns:[],characterText:'',cardId:card.cardId,runtime:{hash:'fixed-hash',descriptor:{cardId:card.cardId}}};
  const out = context.history(s, '先等等，我自己决定。', {runtimeHash:s.runtime.hash,enabled:false,config:{turns:25,includeInitialCharacter:true},revision:0,configRevision:0,policyRevision:0,authorizationRevision:0});
  assert.equal(out.messages.at(-1).content,'先等等，我自己决定。');
  assert.equal(out.historyPolicy.initialSnapshotAdded,false);
});

test('unknown formats, rules and unpinned versions reject before chat begins', () => {
  const doc = structuredClone(sample);
  doc.worldbook.entries[0].regex=true;
  assert.throws(()=>createPublishedArchiveCard({...ref,document:doc}),{code:'PUBLISHED_ARCHIVE_WORLDBOOK_UNSUPPORTED'});
  assert.throws(()=>createPublishedArchiveCard({...ref,versionId:'latest',document:sample}),{code:'PUBLISHED_ARCHIVE_REFERENCE_INVALID'});
});
