import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import test from 'node:test';
import {generationFetch, generationMs, receiptMs} from './generation-http.mjs';

test('generation and receipt have distinct deadlines', () => {
  assert.equal(generationMs, 600_000);
  assert.equal(receiptMs, 660_000);
});

test('cancelling a response after HTTP 200 interrupts its body without replay', async () => {
  let dispatched = 0;
  const server = createServer((req, res) => {
    dispatched++;
    req.resume();
    res.writeHead(200, {'content-type':'text/event-stream'});
    res.flushHeaders();
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  try {
    const controller = new AbortController();
    const response = await generationFetch('http://127.0.0.1:' + server.address().port, {
      method:'POST', body:'{}', signal:controller.signal,
    });
    assert.equal(response.status, 200);
    const body = response.text();
    controller.abort();
    await assert.rejects(body);
    assert.equal(dispatched, 1);
  } finally {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
  }
});
