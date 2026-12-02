import assert from 'node:assert/strict';
import {createHash, randomUUID} from 'node:crypto';
import {mkdtemp, readFile, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import test from 'node:test';
import {start} from '../studio/server.mjs';

// SHA-256 over JSON.stringify(messages) from the signed offline replays.
const cases = [
  {
    input: "【世界归属】\n单一作品线 · 天龙八部 → 雁门旧案暗流未平\n【入局方式】\n故事初起\n我到太湖听香水榭，问人姜老爷子用的是什么招式。",
    messagesSha256: "ff5c2b54713b0e18f64d8352e5e5d18779d23d91c9f79ff424764ef49e5dfd75"
  },
  {
    input: "【世界归属】\n单一作品线 · 神雕侠侣 → 古墓初缘\n【入局方式】\n故事初起\n我向郭芙问路，又打听郭襄如今在何处。",
    messagesSha256: "8958cc8ca58cbe01721d6931bc8ff08c475214d8910ba9e650e6441e59d4a1a3"
  },
  {
    input: "【世界归属】\n单一作品线 · 白马啸西风 → 孤旅未远\n【入局方式】\n故事初起\n我在荒漠中追问鞠文泰与侯君集的往事。",
    messagesSha256: "28540eb190896135e93affe3f9c9414406b022924a5529a87e31cbd6bd335115"
  },
  {
    input: "推进至归处难寻。\n我随李文秀在碑前查阅鞠文泰、鞠智盛，想分清谁备守、谁出降。",
    continuePrevious: true,
    messagesSha256: "d88c4c0dcfe46f98c8f836c2ccb1fb09c26f304fd0b7c4e9b0dce214786bee32"
  },
  {
    input: "【世界归属】\n单一作品线 · 鸳鸯刀 → 失物风声渐起\n【入局方式】\n故事初起\n我来到威信镖局，向周威信打听他的身份和外号。",
    messagesSha256: "9591e3f7cd0b2b3a8d9a824d498a453b077c0f1621aef2d2d764d5a2fbc0caf4"
  }
];

test('five signed offline requests replay through the Jinyong card, including same-save progression', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'jinyong-portraits-'));
  t.after(() => rm(directory, {recursive: true, force: true}));
  const host = await start({host: '127.0.0.1', port: 0, directory, enabled: false});
  const origin = 'http://127.0.0.1:' + host.server.address().port;
  const endpoint = origin + '/rpg-app/jinyong/chat/api/sessions';
  try {
    async function api(path, body) {
      const options = body === undefined ? {} : {
        method: 'POST',
        headers: {Origin: origin, 'Content-Type': 'application/json'},
        body: JSON.stringify(body)
      };
      const response = await fetch(endpoint + path, options);
      assert.ok(response.ok, path + ' HTTP ' + response.status);
      return response.json();
    }

    let previous;
    for (const [index, {input, continuePrevious, messagesSha256}] of cases.entries()) {
      const session = continuePrevious ? await api('/' + previous.id) : await api('', {opening: ''});
      assert.equal(session.mode, 'offline');
      if (continuePrevious) assert.deepEqual(session.turns, previous.turns);
      const path = '/' + session.id;
      const memory = await api(path + '/memory-palace');
      previous = await api(path + '/send', {
        operationId: randomUUID(), input,
        expectedSessionRevision: session.revision,
        expectedMemoryRevision: memory.memoryRevision,
        expectedContextPolicyRevision: memory.effectivePolicy.revision
      });
      assert.equal(previous.id, session.id);
      assert.equal(previous.turns.length, session.turns.length + 1);
      const file = join(directory, 'archive-chat', 'jinyong', 'offline',
        'offline-plugin-dispatches', 'jinyong', 'slot-' + (index + 1), 'request.json');
      const {messages} = JSON.parse(await readFile(file, 'utf8'));
      assert.equal(messages.at(-1).content, input);
      const actual = createHash('sha256').update(JSON.stringify(messages)).digest('hex');
      assert.equal(actual, messagesSha256, 'offline request ' + (index + 1));
    }
  } finally {
    await host.plugins?.close();
    await new Promise(resolve => host.server.close(resolve));
  }
});
