// What a process of a test run may reach and which credentials it may hold.
// The barrier is the operating system's (macOS sandbox): it also binds child processes and native code, and
// it does not depend on the application respecting it. e2e/network-guard.cjs stays as the in-process layer.
import { spawn, spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createHmac, timingSafeEqual } from 'node:crypto';
import { safeEnv } from '../local.mjs';

const SANDBOX = '/usr/bin/sandbox-exec';
const DIRECTORY = /^\/private\/tmp\/agjenti-atest-[A-Za-z0-9]{6}$/;

/** Everything is refused except the run's own socket directory and the named loopback ports. */
export function barrierProfile({ directory, ports = [] }) {
  if (!DIRECTORY.test(directory)) throw new Error('atest_directory_invalid');
  if (!ports.every(port => Number.isInteger(port) && port >= 1024 && port <= 65535)) throw new Error('atest_port_invalid');
  return [
    '(version 1)', '(allow default)', '(deny network*)',
    `(allow network* (local unix-socket (subpath "${directory}")))`,
    `(allow network* (remote unix-socket (subpath "${directory}")))`,
    ...ports.flatMap(port => [
      `(allow network-outbound (remote ip "localhost:${port}"))`,
      `(allow network-bind network-inbound (local ip "localhost:${port}"))`,
    ]),
    // No production settings, not even by path: .env, .env.local and the backups of them.
    '(deny file-read* (regex #"/\\.env(\\.[^/]*)?$"))',
    '(deny file-read* (regex #"/\\.env-backups(/|$)"))',
  ].join('\n');
}

function command(exe, args, scope) {
  // Without an enforced barrier there is no functional run: refuse, never continue unprotected.
  if (process.platform !== 'darwin' || !existsSync(SANDBOX)) throw new Error('atest_barrier_unavailable');
  return [SANDBOX, ['-p', barrierProfile(scope), exe, ...args]];
}
export function runInside(exe, args, scope, options = {}) {
  return spawnSync(...command(exe, args, scope), { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, env: safeEnv(), ...options });
}
export function spawnInside(exe, args, scope, options = {}) {
  return spawn(...command(exe, args, scope), { env: safeEnv(), ...options });
}

const base64 = value => Buffer.from(value).toString('base64url');
const sign = (body, secret) => createHmac('sha256', secret).update(body).digest();
/** API keys of this run only: signed with the run's own secret and naming the run. */
export function runKey(role, testRunId, secret) {
  const body = `${base64(JSON.stringify({ alg: 'HS256', typ: 'JWT' }))}.${base64(JSON.stringify({ role, atest_run: testRunId }))}`;
  return `${body}.${sign(body, secret).toString('base64url')}`;
}
function assertRunKey(key, role, testRunId, secret) {
  const parts = String(key ?? '').split('.');
  const given = Buffer.from(parts[2] ?? '', 'base64url'), expected = sign(`${parts[0]}.${parts[1]}`, secret);
  if (parts.length !== 3 || given.length !== expected.length || !timingSafeEqual(given, expected)) throw new Error('atest_foreign_credential');
  const claims = JSON.parse(Buffer.from(parts[1], 'base64url').toString('utf8'));
  if (claims.role !== role || claims.atest_run !== testRunId) throw new Error('atest_foreign_credential');
}

const SETTINGS = new Set(['NEXT_PUBLIC_APP_URL', 'NEXT_PUBLIC_SUPABASE_URL', 'NEXT_PUBLIC_SUPABASE_ANON_KEY', 'SUPABASE_SERVICE_ROLE_KEY', 'TOKEN_ENCRYPTION_KEY', 'CRON_SECRET', 'AGENT_TEST_RUNNER_TOKEN']);
/**
 * The environment of an application process in a run. Only named settings are accepted, URLs must be the
 * run's loopback ports and the keys must be signed by the run, so a production key is refused by its signature
 * and not by its name.
 */
export function applicationEnv(settings, { testRunId, secret, ports }) {
  for (const name of Object.keys(settings)) if (!SETTINGS.has(name)) throw new Error(`atest_setting_not_allowed:${name}`);
  for (const name of ['NEXT_PUBLIC_APP_URL', 'NEXT_PUBLIC_SUPABASE_URL']) {
    let url;
    try { url = new URL(settings[name]); } catch { throw new Error(`atest_destination_refused:${name}`); }
    if (url.protocol !== 'http:' || !['127.0.0.1', 'localhost'].includes(url.hostname) || url.username || url.password || !ports.includes(Number(url.port)))
      throw new Error(`atest_destination_refused:${name}`);
  }
  assertRunKey(settings.NEXT_PUBLIC_SUPABASE_ANON_KEY, 'anon', testRunId, secret);
  assertRunKey(settings.SUPABASE_SERVICE_ROLE_KEY, 'service_role', testRunId, secret);
  return { ...safeEnv(), ...settings };
}
