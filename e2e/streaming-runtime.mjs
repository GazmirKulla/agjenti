// Assistant streaming, assumption A1: what a Next.js standalone server keeps for a route that returns a streamed
// Response before its work is done (M1 returns it at `begun`). Run: yarn e2e:streaming-runtime
//
// Builds a one-route app with this repository's own `next` (no app source, no env file, no network beyond loopback),
// starts `node server.js` from the standalone output and checks:
//  - request cookies read through cookies() after the Response was returned, early and late in the work;
//  - an AsyncLocalStorage scope entered before return (the metering scope, withAiUsage) is still visible;
//  - SSE events arrive one by one, chunked and uncompressed, even when the client offers gzip;
//  - after(promise) (how usage is recorded, src/lib/ai/usage.ts) can be registered after return and after a disconnect;
//  - after a client disconnect the work continues; writes are dropped;
//  - known limit: after(callback) first registered after the client disconnected never runs. The Assistant plan path
//    registers no callback after `begin` (guarded in route.stream.test.ts, T-ALS-2); if this check starts failing, Next
//    changed and the guard's note must be revisited.
// Probe only: none of this is product code. Output stays in .e2e-local (ignored).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync, existsSync, rmSync, symlinkSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import path from 'node:path';
import { root, work, safeEnv } from './local.mjs';

const dir = path.join(work, 'streaming-runtime');
const log = path.join(dir, 'probe.log');
const port = 3127;
const base = `http://127.0.0.1:${port}`;
const next = path.join(root, 'node_modules/next/dist/bin/next');

const route = `
import { cookies } from "next/headers";
import { after } from "next/server";
import { AsyncLocalStorage } from "node:async_hooks";
import { appendFileSync } from "node:fs";
export const runtime = "nodejs";
export const dynamic = "force-dynamic";
const scope = new AsyncLocalStorage<{ business: string }>();
const sleep = (ms: number) => new Promise(r => setTimeout(r, ms));
export async function POST(request: Request) {
  const url = new URL(request.url);
  const id = url.searchParams.get("id") ?? "?";
  const delay = Number(url.searchParams.get("delay") ?? 300);
  const note = (line: string) => appendFileSync(process.env.PROBE_LOG!, id + " " + line + "\\n");
  return scope.run({ business: "b-" + id }, () => new Promise<Response>(resolve => {
    void (async () => {
      await sleep(20); // the work starts before the Response exists, as the Assistant turn does
      let controller!: ReadableStreamDefaultController<Uint8Array>;
      const body = new ReadableStream<Uint8Array>({ start: c => { controller = c; }, cancel: () => note("cancelled") });
      const encoder = new TextEncoder();
      let dropped = 0;
      const write = (event: string, data: unknown) => {
        try { controller.enqueue(encoder.encode("event: " + event + "\\ndata: " + JSON.stringify(data) + "\\n\\n")); } catch { dropped++; }
      };
      write("ready", { t: Date.now() });
      resolve(new Response(body, { headers: { "Content-Type": "text/event-stream; charset=utf-8", "Cache-Control": "no-cache, no-transform", "X-Accel-Buffering": "no" } }));
      await sleep(delay); // the handler has returned
      const result: Record<string, unknown> = {};
      try { result.cookie = (await cookies()).get("probe")?.value ?? null; } catch (e) { result.cookieError = String(e); }
      result.business = scope.getStore()?.business ?? null;
      try { after(sleep(30).then(() => note("usage-recorded"))); result.afterPromise = "registered"; } catch (e) { result.afterPromiseError = String(e); }
      try { after(() => note("callback-ran")); result.afterCallback = "registered"; } catch (e) { result.afterCallbackError = String(e); }
      write("status", { t: Date.now() });
      await sleep(delay);
      try { result.cookieLater = (await cookies()).get("probe")?.value ?? null; } catch (e) { result.cookieLaterError = String(e); }
      note("work-done " + JSON.stringify({ ...result, dropped }));
      write("done", { ...result, t: Date.now() });
      try { controller.close(); } catch { /* cancelled */ }
    })();
  }));
}
`;

function build() {
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(path.join(dir, 'app/api/probe'), { recursive: true });
  symlinkSync(path.join(root, 'node_modules'), path.join(dir, 'node_modules'), 'dir');
  writeFileSync(path.join(dir, 'package.json'), JSON.stringify({ name: 'streaming-runtime-probe', private: true }));
  writeFileSync(path.join(dir, 'next.config.js'), 'module.exports = { output: "standalone", outputFileTracingRoot: __dirname };\n');
  writeFileSync(path.join(dir, 'tsconfig.json'), JSON.stringify({ compilerOptions: { target: 'ES2022', lib: ['dom', 'esnext'], module: 'esnext',
    moduleResolution: 'bundler', jsx: 'preserve', strict: false, skipLibCheck: true, noEmit: true, isolatedModules: true, esModuleInterop: true,
    incremental: false }, include: ['**/*.ts', '**/*.tsx'], exclude: ['node_modules'] }));
  writeFileSync(path.join(dir, 'app/layout.tsx'), 'export default function Root({ children }: { children: React.ReactNode }) { return <html><body>{children}</body></html>; }\n');
  writeFileSync(path.join(dir, 'app/api/probe/route.ts'), route);
  const built = spawnSync(process.execPath, [next, 'build'], { cwd: dir, env: safeEnv(), encoding: 'utf8' });
  assert.equal(built.status, 0, `next build failed:\n${built.stdout}\n${built.stderr}`);
  assert.ok(existsSync(path.join(dir, '.next/standalone/server.js')), 'standalone output missing');
}

async function start() {
  const server = spawn(process.execPath, ['server.js'], { cwd: path.join(dir, '.next/standalone'), stdio: ['ignore', 'pipe', 'pipe'],
    env: { ...safeEnv(), PORT: String(port), HOSTNAME: '127.0.0.1', PROBE_LOG: log, NODE_ENV: 'production' } });
  let output = '';
  server.stdout.on('data', chunk => { output += chunk; });
  server.stderr.on('data', chunk => { output += chunk; });
  for (let i = 0; i < 100 && !/Ready|started server/i.test(output); i++) await sleep(100);
  assert.match(output, /Ready|started server/i, `server did not start:\n${output}`);
  return { server, output: () => output };
}

const lines = id => (existsSync(log) ? readFileSync(log, 'utf8') : '').split('\n').filter(l => l.startsWith(`${id} `)).map(l => l.slice(id.length + 1));
const finished = id => JSON.parse(lines(id).find(l => l.startsWith('work-done ')).slice('work-done '.length));

test('A1: Next standalone keeps the request scope for a stream returned before the work ends', { timeout: 600_000 }, async t => {
  build();
  const { server, output } = await start();
  t.after(() => server.kill('SIGTERM'));

  await t.test('cookies, metering scope, incremental SSE and after() on a completed stream', async () => {
    const response = await fetch(`${base}/api/probe?id=full&delay=400`, { method: 'POST', headers: { Cookie: 'probe=session-full', 'Accept-Encoding': 'gzip' } });
    assert.equal(response.status, 200);
    assert.match(response.headers.get('content-type'), /^text\/event-stream/);
    assert.equal(response.headers.get('content-encoding'), null, 'Next must not compress or buffer the stream');
    const arrived = [];
    const decoder = new TextDecoder();
    let text = '';
    for await (const chunk of response.body) {
      text += decoder.decode(chunk, { stream: true });
      for (const event of text.match(/^event: \w+$/gm) ?? []) if (!arrived.some(a => a.event === event)) arrived.push({ event, at: Date.now() });
    }
    assert.deepEqual(arrived.map(a => a.event), ['event: ready', 'event: status', 'event: done']);
    // Each event arrives when it is written (~400 ms apart), not all at the end.
    assert.ok(arrived[1].at - arrived[0].at >= 300, 'status was buffered with ready');
    assert.ok(arrived[2].at - arrived[1].at >= 300, 'done was buffered with status');
    const done = JSON.parse(text.match(/event: done\ndata: (.*)\n/)[1]);
    assert.equal(done.cookie, 'session-full');
    assert.equal(done.cookieLater, 'session-full');
    assert.equal(done.business, 'b-full');
    assert.equal(done.afterPromise, 'registered');
    assert.equal(done.afterCallback, 'registered');
    await sleep(500);
    assert.ok(lines('full').includes('usage-recorded'), 'after(promise) did not settle');
    assert.ok(lines('full').includes('callback-ran'), 'after(callback) registered mid-stream did not run');
  });

  await t.test('a client disconnect stops the writing, not the work', async () => {
    const controller = new AbortController();
    const response = await fetch(`${base}/api/probe?id=gone&delay=400`, { method: 'POST', headers: { Cookie: 'probe=session-gone' }, signal: controller.signal });
    const reader = response.body.getReader();
    const first = new TextDecoder().decode((await reader.read()).value);
    assert.match(first, /^event: ready/);
    controller.abort();
    await sleep(1800);
    assert.ok(lines('gone').includes('cancelled'), 'the stream was not cancelled on disconnect');
    const result = finished('gone');
    assert.equal(result.cookie, 'session-gone');
    assert.equal(result.cookieLater, 'session-gone');
    assert.equal(result.business, 'b-gone');
    assert.equal(result.afterPromise, 'registered');
    assert.ok(result.dropped >= 1, 'writes after the disconnect should be dropped quietly');
    assert.ok(lines('gone').includes('usage-recorded'), 'usage recorded through after(promise) was lost after a disconnect');
    // Known Next behaviour (documented limit): a callback first registered after the client left never runs.
    assert.ok(!lines('gone').includes('callback-ran'), 'Next now runs after(callback) registered after a disconnect: revisit the M1 lifecycle note');
  });

  assert.doesNotMatch(output(), /unhandled|uncaught/i);
});
