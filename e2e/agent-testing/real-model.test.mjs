import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { chmodSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { realModel, testKey } from './real-model.mjs';

// A local stand-in for OpenAI: the limits are proved without spending.
let server, upstream, seen = [], answer;
const ok = { status: 200, body: { output: [], usage: { input_tokens: 1000, output_tokens: 100, input_tokens_details: { cached_tokens: 500 } } } };
before(async () => {
  server = http.createServer((request, response) => {
    seen.push({ url: request.url, authorization: request.headers.authorization });
    if (!answer) return request.socket.destroy();
    request.resume(); response.writeHead(answer.status, { 'content-type': 'application/json' }); response.end(JSON.stringify(answer.body));
  });
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve));
  upstream = `http://127.0.0.1:${server.address().port}`;
});
after(() => server.close());
const open = options => { seen = []; answer = ok; return realModel({ key: 'sk-prove', maxUsd: 1, maxCalls: 10, upstream, ...options }); };
const request = { model: 'gpt-5.6-luna', input: 'x', max_output_tokens: 1000 };

test('a call is charged as measured, and as its ceiling when the answer is lost', async () => {
  const model = open();
  assert.equal((await model.forward('/v1/responses', request)).status, 200);
  assert.ok(Math.abs(model.usd - (500 * 0.2 + 500 * 0.02 + 100 * 1.2) / 1e6) < 1e-12);
  const before = model.usd; answer = null;
  assert.equal((await model.forward('/v1/responses', request)).status, 502);
  assert.ok(model.usd - before >= 1000 * 1.2 / 1e6);
});
test('nothing is sent past the money or call limit, nor afterwards', async () => {
  for (const [options, reason] of [[{ maxUsd: 0.0015 }, 'budget_exhausted'], [{ maxCalls: 1 }, 'call_limit']]) {
    const model = open(options);
    await model.forward('/v1/responses', options.maxCalls ? request : { ...request, max_output_tokens: 1 });
    const sent = seen.length;
    assert.equal((await model.forward('/v1/responses', { ...request, max_output_tokens: 2000 })).status, 400);
    assert.equal(model.stopped, reason);
    await model.forward('/v1/responses', { ...request, max_output_tokens: 1 });
    assert.equal(seen.length, sent);
  }
});
test('parallel calls cannot pass the limit together', async () => {
  const model = open({ maxUsd: 0.003 });
  await Promise.all(Array.from({ length: 8 }, () => model.forward('/v1/responses', request)));
  assert.equal(seen.length, 2);
});
test('an unpriced model, a call without an output limit and any other route are not sent', async () => {
  for (const [route, payload] of [['/v1/responses', { ...request, model: 'unknown-model' }], ['/v1/responses', { ...request, max_output_tokens: undefined }], ['/v1/files', request], ['/v1/embeddings', request]]) {
    const model = open();
    assert.equal((await model.forward(route, payload)).status, 400);
    assert.ok(model.stopped); assert.equal(seen.length, 0);
  }
});
test('the embeddings of catalog search are sent and charged', async () => {
  const model = open(); answer = { status: 200, body: { data: [], usage: { prompt_tokens: 100, total_tokens: 100 } } };
  assert.equal((await model.forward('/v1/embeddings', { model: 'text-embedding-3-small', input: 'bluzë' })).status, 200);
  assert.ok(Math.abs(model.usd - 100 * 0.02 / 1e6) < 1e-12);
});
test('a refused key ends the run and the provider text does not travel', async () => {
  const model = open(); answer = { status: 401, body: { error: { code: 'invalid_api_key', message: 'Incorrect key sk-prove' } } };
  const result = await model.forward('/v1/responses', request);
  assert.equal(model.stopped, 'provider_401'); assert.equal(model.usd, 0);
  assert.ok(!JSON.stringify([result, model]).includes('sk-prove'));
});
test('the key comes only from its own private file', () => {
  const directory = mkdtempSync(path.join(os.tmpdir(), 'atest-key-')), file = path.join(directory, '.env.atest');
  try {
    assert.throws(() => testKey(file), /missing/);
    writeFileSync(file, 'OPENAI_API_KEY=sk-tjeter\n', { mode: 0o600 }); assert.throws(() => testKey(file), /missing/);
    writeFileSync(file, 'ATEST_OPENAI_KEY=sk-prove\n'); assert.equal(testKey(file), 'sk-prove');
    chmodSync(file, 0o644); assert.throws(() => testKey(file), /readable_by_others/);
  } finally { rmSync(directory, { recursive: true }); }
});
