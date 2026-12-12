// The server's barrier: no way out of the tester's container, and a gate that opens to two addresses only.
import http from 'node:http';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../local.mjs';
import { hasWayOut } from './barrier.mjs';
import { gate } from './gate.mjs';
import { realModel } from './real-model.mjs';

const listen = server => new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve(`http://127.0.0.1:${server.address().port}`)));
const ROUTES = 'Iface\tDestination\tGateway \tFlags\tRefCnt\tUse\tMetric\tMask\n';
const LOCAL = 'eth0\t000013AC\t00000000\t0001\t0\t0\t0\t0000FFFF\n', OUT = 'eth0\t00000000\t010013AC\t0003\t0\t0\t0\t00000000\n';
const ZERO = '0'.repeat(32);

test('a container with a default route has a way out', () => {
  assert.equal(hasWayOut(ROUTES + LOCAL), false);
  assert.equal(hasWayOut(ROUTES + OUT + LOCAL), true);
  assert.equal(hasWayOut(ROUTES + LOCAL, `${ZERO} 00 ${ZERO} 00 ${ZERO} ffffffff 00000001 00000000 00200200       lo\n`), false, "the kernel's own refusal");
  assert.equal(hasWayOut(ROUTES + LOCAL, `${ZERO} 00 ${ZERO} 00 fe800000000000000000000000000001 00000400 00000001 00000000 00000003     eth0\n`), true);
});
test('the gate: three routes, each key to its own address, and nothing the caller may choose', async () => {
  const seen = [], target = name => http.createServer(async (request, response) => {
    const parts = []; for await (const part of request) parts.push(part);
    seen.push([name, request.url, request.headers.authorization, request.headers.cookie, Buffer.concat(parts).toString()]);
    response.writeHead(name === 'openai' ? 429 : 200); response.end('{"ok":1}');
  });
  const servers = [target('openai'), target('panel')], [openai, panel] = await Promise.all(servers.map(listen));
  const door = gate({ openaiKey: 'sk-prove', runnerToken: 'r'.repeat(40), openai, panel }), address = await listen(door);
  servers.push(door);
  const post = (url, options) => fetch(address + url, { method: 'POST', body: '{"a":1}', headers: { authorization: 'Bearer other', cookie: 'x=1' }, ...options });
  try {
    assert.equal((await post('/v1/responses')).status, 429, "the provider's own answer comes back");
    assert.equal((await post('/api/agent-testing/runner')).status, 200);
    assert.deepEqual(seen, [['openai', '/v1/responses', 'Bearer sk-prove', undefined, '{"a":1}'], ['panel', '/api/agent-testing/runner', `Bearer ${'r'.repeat(40)}`, undefined, '{"a":1}']]);
    for (const url of ['/v1/files', '/v1/responses?x=1', '/api/cron/workflow-inbound', '//example.com/v1/responses', '/constructor']) assert.equal((await post(url)).status, 404, url);
    assert.equal((await post('/v1/responses', { method: 'GET', body: undefined })).status, 404);
    assert.equal((await post('/v1/responses', { body: 'x'.repeat(5 * 1024 * 1024) }).then(r => r.status, () => 413)), 413);
    assert.equal(seen.length, 2);
  } finally { for (const server of servers) { server.closeAllConnections(); server.close(); } }
  assert.throws(() => gate({ openaiKey: 'x', runnerToken: 'short' }), /atest_runner_token_missing/);
});
test('a gate without a model key says so and asks nobody', async () => {
  const door = gate({ openaiKey: '', runnerToken: 'r'.repeat(40), openai: 'http://127.0.0.1:9' }), address = await listen(door);
  try {
    const model = realModel({ key: 'held-by-the-gate', maxUsd: 1, maxCalls: 2, upstream: address });
    await model.forward('/v1/responses', { model: 'gpt-5.6-luna', max_output_tokens: 10, input: 'x' });
    assert.equal(model.stopped, 'provider_key_missing'); assert.equal(model.usd, 0);
  } finally { door.closeAllConnections(); door.close(); }
});
test('the tester itself gets no key and only the closed network', () => {
  const compose = readFileSync(path.join(root, 'docker-compose.agent-test.yml'), 'utf8');
  const tester = compose.slice(compose.indexOf('  tester:'), compose.indexOf('  gate:\n'));
  assert.match(tester, /networks: \[closed\]/);
  assert.doesNotMatch(tester, /TOKEN|KEY|ports:|volumes:/);
  assert.match(compose, /closed:\n\s+internal: true/);
  assert.doesNotMatch(compose, /ports:|volumes:|privileged|docker\.sock/);
});
