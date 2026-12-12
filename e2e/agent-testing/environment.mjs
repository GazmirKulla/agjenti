// A disposable database per test run: real PostgreSQL 17 with every migration of this checkout, reachable only
// through a Unix socket in the run's own directory. Nothing here reads .env.local or opens a TCP port.
import { spawnSync } from 'node:child_process';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { appendFileSync, existsSync, mkdtempSync, readFileSync, readdirSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { migrationPreflight, migrationSql, root, safeEnv } from '../local.mjs';
import { runInside } from './barrier.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const bin = process.env.ATEST_PG_BIN ?? ['/opt/homebrew/opt/postgresql@17/bin', '/usr/local/opt/postgresql@17/bin'].find(existsSync);
const PORT = 55443; // Names the socket file only; listen_addresses is empty.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const hash = value => createHash('sha256').update(value).digest('hex');
const fail = code => { throw new Error(code); };

export function migrationFiles(directory = path.join(root, 'supabase/migrations')) {
  return readdirSync(directory).filter(name => name.endsWith('.sql')).sort()
    .map(name => ({ name, payload: readFileSync(path.join(directory, name), 'utf8') }));
}
export const migrationsHash = files => hash(files.map(file => `${file.name} ${hash(file.payload)}`).join('\n'));

function tool(environment, name, args, options = {}) {
  const result = runInside(path.join(bin, name), args, { directory: environment.directory }, { env: { ...safeEnv(), LC_ALL: 'C' }, ...options });
  if (result.status !== 0) throw new Error(`${name}: ${(result.stderr || String(result.error ?? '')).trim()}`);
  return (result.stdout ?? '').trim();
}
/** Runs SQL in the run's database. `as` is a database role; `claims` are what the API would put on the request. */
export function query(environment, statement, { user = 'supabase_admin', as, claims } = {}) {
  if (as && !['anon', 'authenticated', 'service_role'].includes(as)) fail('atest_role_invalid');
  const prefix = (claims ? `set request.jwt.claims = ${literal(JSON.stringify(claims))};\n` : '') + (as ? `set role ${as};\n` : '');
  return tool(environment, 'psql', ['-X', '-qAt', '-h', environment.directory, '-p', String(PORT), '-U', user, '-d', 'postgres', '-v', 'ON_ERROR_STOP=1'], { input: prefix + statement });
}
export const literal = value => value === null || value === undefined ? 'null' : `'${String(value).replaceAll("'", "''")}'`;

const fingerprint = environment => query(environment, readFileSync(path.join(here, 'schema-fingerprint.sql'), 'utf8'));
const systemIdentifier = environment => query(environment, 'select system_identifier from pg_control_system();');
const manifestPath = environment => path.join(environment.directory, 'environment.json');

export function provision({ testRunId = randomUUID(), files = migrationFiles() } = {}) {
  if (!UUID.test(testRunId)) fail('atest_run_id_invalid');
  if (!bin || !/PostgreSQL\) 17\./.test(spawnSync(path.join(bin, 'postgres'), ['--version'], { encoding: 'utf8' }).stdout ?? '')) fail('atest_postgres_17_required');
  // Short path: a macOS Unix socket path is limited to 104 bytes.
  const directory = mkdtempSync('/private/tmp/agjenti-atest-');
  const environment = { testRunId, directory, data: path.join(directory, 'data'), secret: randomBytes(32).toString('hex'), owner: { pid: process.pid, started: startedAt(process.pid) } };
  try {
    // Ownership is on disk before anything exists, so a crash during provisioning can still be cleaned by run id.
    writeFileSync(manifestPath(environment), JSON.stringify(environment), { mode: 0o600 });
    tool(environment, 'initdb', ['-D', environment.data, '-U', 'supabase_admin', '--auth=trust', '--no-locale', '--encoding=UTF8']);
    tool(environment, 'pg_ctl', ['-D', environment.data, '-l', path.join(directory, 'postgres.log'), '-w', 'start',
      '-o', `-k ${directory} -p ${PORT} -c listen_addresses='' -c unix_socket_permissions=0700 -c fsync=off -c wal_level=logical`], { stdio: ['ignore', 'ignore', 'pipe'] });
    query(environment, readFileSync(path.join(here, 'platform.sql'), 'utf8'));
    query(environment, `insert into agent_testing.environment(test_run_id) values (${literal(testRunId)});`);
    const own = statement => query(environment, statement, { user: 'postgres' });
    for (const file of files) {
      try { own(`${migrationPreflight(file.name, file.payload, own)}${migrationSql(file.payload)}`); }
      catch (error) { throw new Error(`atest_migration_failed:${file.name}\n${error.message}`); }
    }
    environment.migrations = migrationsHash(files);
    environment.schema = fingerprint(environment);
    environment.system = systemIdentifier(environment);
    query(environment, `update agent_testing.environment set migrations_hash=${literal(environment.migrations)}, schema_fingerprint=${literal(environment.schema)}, ready_at=now();`);
    writeFileSync(manifestPath(environment), JSON.stringify(environment), { mode: 0o600 });
    return environment;
  } catch (error) { destroy(environment); throw error; }
}

/** Called before every start: the database must be the one the manifest names, with this checkout's schema, unchanged. */
export function verify(environment, files = migrationFiles()) {
  const recorded = readManifest(environment);
  for (const key of ['testRunId', 'data', 'system', 'migrations', 'schema', 'secret']) if (!recorded[key] || recorded[key] !== environment[key]) fail('atest_manifest_mismatch');
  if (migrationsHash(files) !== recorded.migrations) fail('atest_migration_drift');
  const row = JSON.parse(query(environment, `select json_build_object('run', test_run_id, 'migrations', migrations_hash, 'schema', schema_fingerprint, 'ready', ready_at is not null,
    'data', current_setting('data_directory'), 'listen', current_setting('listen_addresses'), 'subscriptions', (select count(*) from pg_subscription)) from agent_testing.environment;`));
  if (row.run !== recorded.testRunId || !row.ready || systemIdentifier(environment) !== recorded.system || row.data !== recorded.data) fail('atest_database_identity_mismatch');
  if (row.listen !== '' || row.subscriptions !== 0) fail('atest_database_exposed');
  if (row.migrations !== recorded.migrations || row.schema !== recorded.schema || fingerprint(environment) !== recorded.schema) fail('atest_schema_drift');
  return { testRunId: row.run, migrations: row.migrations, schema: row.schema };
}

function readManifest(environment) {
  const directory = environment.directory;
  if (!/^\/private\/tmp\/agjenti-atest-[A-Za-z0-9]{6}$/.test(directory ?? '') || !existsSync(directory) || realpathSync(directory) !== directory) fail('atest_directory_invalid');
  if (!existsSync(manifestPath(environment))) fail('atest_manifest_missing');
  return JSON.parse(readFileSync(manifestPath(environment), 'utf8'));
}

// Processes outlive a runner that crashes, so each is written down when it starts, with its start time: a process id
// alone may by then belong to an unrelated program.
const startedAt = pid => spawnSync('/bin/ps', ['-o', 'lstart=', '-p', String(pid)], { encoding: 'utf8' }).stdout.trim();
const pause = ms => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
export function recordProcess(environment, pid) {
  const started = startedAt(pid);
  if (!started) fail('atest_process_not_started');
  appendFileSync(path.join(environment.directory, 'processes'), `${pid}\t${started}\n`);
}
function endProcesses(directory) {
  const file = path.join(directory, 'processes');
  if (!existsSync(file)) return;
  for (const line of readFileSync(file, 'utf8').trim().split('\n').filter(Boolean)) {
    const [pid, started] = line.split('\t');
    if (startedAt(pid) !== started) continue;
    try { process.kill(-Number(pid), 'SIGKILL'); } catch (error) { if (error.code !== 'ESRCH') throw error; }
  }
}
/** Process ids that still work in the directory or hold one of its files, whoever started them. */
export const usersOf = directory => [...new Set((spawnSync('/usr/sbin/lsof', ['-t', '+D', directory], { encoding: 'utf8' }).stdout ?? '').split('\n').filter(Boolean).map(Number))];

/**
 * Removes a run's environment: writers first, then the database, then the files. Safe to repeat and to run after a
 * crash of the runner. It refuses another run's directory, and keeps everything when a process cannot be ended.
 */
export function destroy(environment) {
  if (!/^\/private\/tmp\/agjenti-atest-[A-Za-z0-9]{6}$/.test(environment.directory ?? '')) fail('atest_directory_invalid');
  if (!existsSync(environment.directory)) return { removed: false };
  if (readManifest(environment).testRunId !== environment.testRunId) fail('atest_not_owner');
  const data = path.join(environment.directory, 'data');
  endProcesses(environment.directory);
  // `status` is 0 for a running server; a leftover pid file of a crashed one is not a server.
  if (existsSync(path.join(data, 'postmaster.pid')) && spawnSync(path.join(bin, 'pg_ctl'), ['-D', data, 'status']).status === 0)
    tool(environment, 'pg_ctl', ['-D', data, '-m', 'immediate', '-w', 'stop']);
  let left = [];
  for (let i = 0; i < 50 && (left = usersOf(environment.directory)).length; i++) pause(100);
  if (left.length) fail(`atest_processes_remain:${left.join(',')}`);
  rmSync(environment.directory, { recursive: true });
  return { removed: !existsSync(environment.directory) };
}

/** Environments on this machine that were not removed, read from their own manifests. `orphaned`: their runner is gone. */
export function leftovers() {
  return readdirSync('/private/tmp').filter(name => /^agjenti-atest-[A-Za-z0-9]{6}$/.test(name)).map(name => {
    const directory = `/private/tmp/${name}`;
    try {
      const { testRunId, owner } = JSON.parse(readFileSync(path.join(directory, 'environment.json'), 'utf8'));
      return { directory, testRunId, orphaned: Boolean(owner) && startedAt(owner.pid) !== owner.started };
    } catch { return { directory, testRunId: null, orphaned: false }; }
  });
}
/** Cleanup by run id alone, as from a button or after a restart. An unknown run has nothing to remove. */
export function destroyRun(testRunId) {
  if (!UUID.test(testRunId)) fail('atest_run_id_invalid');
  const found = leftovers().find(item => item.testRunId === testRunId);
  return found ? destroy(found) : { removed: false };
}
