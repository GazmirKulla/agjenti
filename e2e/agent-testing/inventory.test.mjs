import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import path from 'node:path';
import { root } from '../local.mjs';
import { DATABASE_JOBS, DESTINATIONS, JOBS, OUTBOUND, STORAGE } from './inventory.mjs';

const read = file => readFileSync(path.join(root, file), 'utf8');
const server = readdirSync(path.join(root, 'src'), { recursive: true }).map(file => `src/${file}`)
  .filter(file => /\.tsx?$/.test(file) && !/\.test\.|test-support|src\/test\/|\.testing\.|fixture/.test(file))
  .map(file => ({ file, code: read(file) })).filter(({ code }) => !/^\s*["']use client["']/.test(code));
const sorted = values => [...values].sort();

test('every scheduled job has a decision', () => {
  const routes = readdirSync(path.join(root, 'src/app/api/cron'));
  assert.deepEqual(sorted(Object.keys(JOBS)), sorted(routes));
  assert.deepEqual(sorted(JSON.parse(read('vercel.json')).crons.map(cron => cron.path.split('/').pop())), sorted(routes));
  const scheduled = readdirSync(path.join(root, 'supabase/operations')).filter(f => f.endsWith('.sql'))
    .flatMap(f => [...read(`supabase/operations/${f}`).matchAll(/cron\.schedule\('([^']+)'/g)].map(m => m[1]));
  assert.deepEqual(sorted(scheduled), sorted(DATABASE_JOBS));
  for (const job of Object.values(JOBS)) for (const name of job.reaches) assert.ok(DESTINATIONS[name], name);
});
test('every server file that opens a connection is listed with its destination', () => {
  // The model client is a class of src/lib/ai/openai.ts, so its users are not separate exits.
  const exits = server.filter(({ file, code }) => /\bfetch\(|[=:(,?] ?fetch\b(?! Request)|from "node:(?:https?|net|tls|dgram)"|\bundici\b/.test(code.replace(/^\s*(?:\/\/|\*|\/\*).*$/gm, '')) && file !== 'src/lib/workflows/visual/save-client.ts');
  assert.deepEqual(sorted(exits.map(({ file }) => file)), sorted(Object.keys(OUTBOUND)));
  for (const name of Object.values(OUTBOUND)) assert.ok(DESTINATIONS[name], name);
  // Nobody else may construct the SDK's own client, which would bypass both metering and this list.
  assert.deepEqual(server.filter(({ file, code }) => /^import OpenAI\b[^;]*from "openai";/m.test(code) && file !== 'src/lib/ai/openai.ts').map(({ file }) => file), []);
});
test('every file that touches Storage is listed', () => {
  assert.deepEqual(sorted(server.filter(({ code }) => /\.storage\b/.test(code)).map(({ file }) => file)), sorted(STORAGE));
});
