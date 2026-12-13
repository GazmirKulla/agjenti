// Real PostgreSQL, real migrations, real roles. Run: yarn e2e:agent-testing
import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../local.mjs';
import { TEMP, applicationEnv, barrierProfile, runInside, runKey } from './barrier.mjs';
import { destroy, migrationFiles, provision, query, verify } from './environment.mjs';
import { exportSnapshot, importSnapshot, readConfiguration, undecidedTables } from './snapshot-store.mjs';
import { TABLES } from '../../src/lib/agent-testing/snapshot.ts';
import { PRIVATE, SOURCE, digest, seedSource } from './synthetic-source.mjs';

const files = migrationFiles();
let source, target;
before(() => { source = provision({ files }); seedSource(source); target = provision({ files }); });
after(() => { for (const environment of [source, target]) if (environment) destroy(environment); });
const inSource = sql => query(source, sql, { user: 'postgres' });
const user = sub => ({ as: 'authenticated', claims: { sub, role: 'authenticated' } });

test('two environments built from the same migrations have the same schema and different identities', () => {
  assert.equal(source.schema, target.schema);
  assert.notEqual(source.system, target.system);
  assert.deepEqual(verify(target, files), { testRunId: target.testRunId, migrations: target.migrations, schema: target.schema });
});

test('a start is refused when the database, the manifest or the migrations are not the expected ones', () => {
  assert.throws(() => verify({ ...target, directory: source.directory }, files), /atest_manifest_mismatch/);
  assert.throws(() => verify({ ...target, testRunId: source.testRunId }, files), /atest_manifest_mismatch/);
  assert.throws(() => verify({ ...target, directory: root }, files), /atest_directory_invalid/);
  assert.throws(() => verify(target, [...files, { name: '29990101000000_new.sql', payload: 'select 1;' }]), /atest_migration_drift/);
  // A grant made by hand is drift as much as a changed column.
  for (const [change, undo] of [
    ['grant execute on function public.reserve_ai_budget to anon;', 'revoke execute on function public.reserve_ai_budget from anon;'],
    ['alter table public.orders disable row level security;', 'alter table public.orders enable row level security;'],
    ['alter table public.products add column extra text;', 'alter table public.products drop column extra;'],
  ]) {
    query(target, change, { user: 'postgres' });
    assert.throws(() => verify(target, files), /atest_schema_drift/, change);
    query(target, undo, { user: 'postgres' });
  }
  verify(target, files);
  query(target, `update agent_testing.environment set test_run_id='${source.testRunId}';`);
  assert.throws(() => verify(target, files), /atest_database_identity_mismatch/);
  query(target, `update agent_testing.environment set test_run_id='${target.testRunId}';`);
});

test('a process of the run reaches only its own socket and ports, and no settings file', () => {
  const scope = { directory: target.directory, ports: [55325] };
  const node = code => runInside(process.execPath, ['-e', code], scope);
  const connect = (host, port) => `require('net').connect(${port},'${host}').on('error',e=>console.log(e.code)).on('connect',()=>{console.log('CONNECTED');process.exit()})`;
  assert.equal(node(connect('192.0.2.1', 443)).stdout.trim(), 'EPERM');
  assert.equal(node(connect('127.0.0.1', 5432)).stdout.trim(), 'EPERM');
  assert.equal(node(connect('127.0.0.1', 55325)).stdout.trim(), 'ECONNREFUSED', 'the allowed port is reachable, nothing listens');
  assert.match(node("require('dns').lookup('example.com',e=>console.log(e.code))").stdout, /ENOTFOUND|EAI_AGAIN/);
  // A child process does not inherit Node's in-process guard; the system barrier still holds.
  assert.notEqual(runInside('/bin/sh', ['-c', 'curl -sS -m 5 http://192.0.2.1/'], scope).status, 0);
  const other = runInside('/bin/sh', ['-c', `curl -sS -m 5 --unix-socket ${source.directory}/.s.PGSQL.55443 http://x/`], scope);
  assert.match(other.stderr, /Couldn't connect|Could not connect|Failed to connect/i, "another run's database");
  const private_ = mkdtempSync(`${TEMP}/atest-env-`);
  try {
    for (const name of ['.env', '.env.local', '.env.production']) {
      writeFileSync(path.join(private_, name), 'SECRET=1');
      assert.match(runInside('/bin/cat', [path.join(private_, name)], scope).stderr, /Operation not permitted/);
    }
  } finally { rmSync(private_, { recursive: true }); }
  assert.throws(() => barrierProfile({ directory: '/' }), /atest_directory_invalid/);
  assert.throws(() => barrierProfile({ directory: target.directory, ports: ['*'] }), /atest_port_invalid/);
});

test("the database server itself cannot reach out, even as superuser", () => {
  query(target, 'create extension if not exists dblink with schema extensions;');
  assert.throws(() => query(target, "select extensions.dblink_connect('host=192.0.2.1 port=5432 dbname=x user=x password=x connect_timeout=3');"), /not permitted/);
  assert.throws(() => query(target, `copy (select 1) to program 'curl -sS -m 3 http://192.0.2.1/';`), /failed/);
  query(target, 'drop extension dblink;');
});

test('production addresses, keys and settings are refused', () => {
  const ports = [55321, 3103], { testRunId, secret } = target;
  const settings = { NEXT_PUBLIC_APP_URL: 'http://localhost:3103', NEXT_PUBLIC_SUPABASE_URL: 'http://127.0.0.1:55321',
    NEXT_PUBLIC_SUPABASE_ANON_KEY: runKey('anon', testRunId, secret), SUPABASE_SERVICE_ROLE_KEY: runKey('service_role', testRunId, secret) };
  const check = change => applicationEnv({ ...settings, ...change }, { testRunId, secret, ports });
  assert.equal(check({}).NEXT_PUBLIC_SUPABASE_URL, settings.NEXT_PUBLIC_SUPABASE_URL);
  for (const url of ['https://db.agjenti.app', 'http://db.agjenti.app:55321', 'http://127.0.0.1:5432', 'http://127.0.0.1.example:55321', 'http://x:y@127.0.0.1:55321', ''])
    assert.throws(() => check({ NEXT_PUBLIC_SUPABASE_URL: url }), /atest_destination_refused/, url);
  // A well-formed key signed by anyone else, another run's key, and a role swap.
  assert.throws(() => check({ SUPABASE_SERVICE_ROLE_KEY: runKey('service_role', testRunId, 'other-secret') }), /atest_foreign_credential/);
  assert.throws(() => check({ SUPABASE_SERVICE_ROLE_KEY: runKey('service_role', source.testRunId, source.secret) }), /atest_foreign_credential/);
  assert.throws(() => check({ NEXT_PUBLIC_SUPABASE_ANON_KEY: settings.SUPABASE_SERVICE_ROLE_KEY }), /atest_foreign_credential/);
  for (const name of ['OPENAI_API_KEY', 'META_APP_SECRET', 'POK_KEY_SECRET', 'GOOGLE_CALENDAR_CLIENT_SECRET', 'NODE_OPTIONS'])
    assert.throws(() => check({ [name]: 'x' }), /atest_setting_not_allowed/);
});

test('a snapshot travels from source to test: complete, sanitised, and without touching the source', () => {
  const before_ = digest(source);
  assert.deepEqual(undecidedTables(readConfiguration(inSource, SOURCE.business).businessTables), []);
  const snapshot = exportSnapshot(inSource, SOURCE.business, { customer: 'model-customer', assistant: 'model-assistant', utility: 'model-utility' });
  assert.equal(exportSnapshot(inSource, SOURCE.business, snapshot.models).hash, snapshot.hash, 'the same configuration has the same hash');
  assert.throws(() => importSnapshot(target, snapshot), /snapshot_review_required/);
  const imported = importSnapshot(target, snapshot, { approvedHash: snapshot.hash });
  // The application under test chooses its model as everywhere: the business's group, or the platform's.
  assert.equal(query(target, `select customer_model||' '||utility_model from model_tiers where id=coalesce((select model_tier from businesses where id='${imported.businessId}'),(select model_tier from app_settings));`), 'model-customer model-utility');
  assert.ok(Object.values(snapshot.tables).filter(rows => rows.length).length >= 15, 'the fixture fills the copied tables');

  // Nothing private anywhere in the test database, whichever table a trigger may have written it to.
  const everything = query(target, query(target, "select string_agg(format('select coalesce(string_agg(x::text, %L), %L) from %I.%I x', E'\\n', '', schemaname, tablename), ' union all ') from pg_tables where schemaname in ('public','auth','storage','realtime');"));
  for (const value of [...PRIVATE, ...Object.values(SOURCE)]) assert.ok(!everything.includes(value), value);
  for (const table of ['customers', 'conversations', 'messages', 'orders', 'integrations', 'business_learning_runs', 'ai_usage_daily', 'capability_events'])
    assert.equal(query(target, `select count(*) from ${table};`), '0', table);
  assert.ok(snapshot.omitted.some(item => item.at.startsWith('integrations')));
  assert.equal(query(target, 'select instruction from agent_training_memories;'), 'Shkruaj shkurt', 'what the owner taught the agent goes with it; a reader approves the words');

  // The published process still points to the copied service, and to its own nodes.
  const flow = JSON.parse(query(target, 'select graph from visual_workflow_versions;'));
  assert.equal(flow.flows[0].serviceIds[0], query(target, 'select id from booking_services;'));
  assert.equal(flow.flows[0].entryNodeId, flow.nodes[1].id);
  assert.equal(flow.edges[1].id, `${flow.nodes[1].id}-next`);
  assert.equal(query(target, 'select fulfillment_method_ids[1]=(select id from fulfillment_methods) from products;'), 't');
  assert.equal(query(target, `select count(*) from business_users where business_id='${imported.businessId}' and user_id='${imported.ownerId}';`), '1');

  // Work in the test leaves quotas, statistics, memory and learning of the source as they were.
  query(target, `update products set stock_quantity=0; insert into customers(business_id) values('${imported.businessId}'); insert into ai_usage_daily(business_id,day,model) values('${imported.businessId}','2026-12-12','x');`);
  assert.deepEqual(digest(source), before_);
});

test('the source is read in a transaction that cannot write', () => {
  assert.throws(() => inSource('begin transaction isolation level repeatable read read only; delete from products; commit;'), /read-only transaction/);
});

test('row-level security: an owner sees the own business and nothing of another, in every table with data', () => {
  const tables = JSON.parse(inSource(`select json_agg(distinct c.relname) from pg_class c join pg_attribute a on a.attrelid=c.oid and a.attname='business_id' where c.relnamespace='public'::regnamespace and c.relkind='r';`));
  assert.equal(inSource("select count(*) from pg_class where relnamespace='public'::regnamespace and relkind='r' and not relrowsecurity;"), '0');
  let exercised = 0, visible = 0;
  const count = (table, business, options) => {
    try { return Number(query(source, `select count(*) from public.${table} where business_id='${business}';`, options)); }
    catch (error) { assert.match(error.message, /permission denied/); return 0; }
  };
  for (const table of tables) {
    if (!Number(inSource(`select count(*) from public.${table} where business_id='${SOURCE.business}';`))) continue;
    exercised++;
    assert.equal(count(table, SOURCE.business, user(SOURCE.otherOwner)), 0, `${table}: read by another owner`);
    assert.equal(count(table, SOURCE.business, { as: 'anon' }), 0, `${table}: read without login`);
    if (count(table, SOURCE.business, user(SOURCE.owner))) visible++;
  }
  assert.ok(exercised >= 25, `${exercised} tables had rows`);
  assert.ok(visible >= 10, `the owner reads ${visible} of them, so the zeros above are not a broken login`);
});

test('row-level security refuses writes into another business', () => {
  const before_ = digest(source);
  for (const statement of [`insert into products(business_id,name) values('${SOURCE.business}','Ndërhyrje')`, `update products set price_amount=0 where business_id='${SOURCE.business}'`,
    `delete from conversations where business_id='${SOURCE.business}'`, `update business_users set user_id='${SOURCE.otherOwner}' where business_id='${SOURCE.business}'`]) {
    try { query(source, `${statement};`, user(SOURCE.otherOwner)); } catch (error) { assert.match(error.message, /permission denied|row-level security/); }
  }
  assert.deepEqual(digest(source), before_);
});

test('server functions are refused to API users and run for the service role', () => {
  const open = inSource(`select coalesce(string_agg(distinct p.proname, ',' order by p.proname), '') from pg_proc p where p.pronamespace='public'::regnamespace and p.proowner='postgres'::regrole and has_function_privilege('authenticated', p.oid, 'execute');`);
  assert.equal(open, 'current_user_can_create_product,current_user_module_allowed,is_business_member,is_platform_admin');
  assert.equal(inSource(`select count(*) from pg_proc p where p.pronamespace='public'::regnamespace and p.proowner='postgres'::regrole and has_function_privilege('anon', p.oid, 'execute');`), '0');
  const call = `select public.reserve_ai_budget('${SOURCE.business}','atest.scope',1,10)->>'ok';`;
  for (const options of [{ as: 'anon' }, user(SOURCE.owner)]) assert.throws(() => query(source, call, options), /permission denied for function/);
  assert.equal(query(source, call, { as: 'service_role' }), 'true');
});

test('removal belongs to the run that owns the environment and can be repeated', () => {
  const extra = provision({ files: [] });
  assert.throws(() => destroy({ ...extra, testRunId: target.testRunId }), /atest_not_owner/);
  assert.ok(existsSync(extra.directory));
  assert.throws(() => destroy({ ...extra, directory: TEMP }), /atest_directory_invalid/);
  assert.deepEqual(destroy(extra), { removed: true });
  assert.deepEqual(destroy(extra), { removed: false });
});

test('a failed migration stops the start and leaves nothing behind', () => {
  let message = '';
  try { provision({ files: [{ name: '1_broken.sql', payload: 'select * from missing_table;' }] }); } catch (error) { message = error.message; }
  assert.match(message, /atest_migration_failed:1_broken\.sql/);
});

// Production held no value in a column that its migration makes mandatory, and the first test there stopped on it.
test('a source behind its migrations is imported: a missing mandatory value gets the default of the migration', () => {
  const behind = provision({ files }), empty = provision({ files });
  try {
    seedSource(behind);
    const run = sql => query(behind, sql, { user: 'postgres' });
    const mandatory = JSON.parse(run(`select json_agg(json_build_array(table_name,column_name)) from information_schema.columns
      where table_schema='public' and is_nullable='NO' and column_default is not null and is_generated='NEVER';`))
      .filter(([table, column]) => ['value', 'json', 'text'].includes(TABLES[table]?.columns[column]) && !(TABLES[table].key ?? ['id']).includes(column) && column !== 'stock_mode'); // 'off' beside a counted stock is not a state any database holds.
    assert.ok(mandatory.length > 40 && mandatory.some(([table, column]) => `${table}.${column}` === 'businesses.allow_multiple_agents'));
    const checks = JSON.parse(run(`select json_agg(format('alter table %s drop constraint %I;', conrelid::regclass, conname)) from pg_constraint where contype='c' and connamespace='public'::regnamespace;`));
    query(behind, `set session_replication_role=replica;\n${checks.join('\n')}\n${mandatory.map(([table, column]) => `alter table public.${table} alter column ${column} drop not null; update public.${table} set ${column}=null;`).join('\n')}`);
    const snapshot = exportSnapshot(run, SOURCE.business);
    const { businessId } = importSnapshot(empty, snapshot, { approvedHash: snapshot.hash });
    assert.equal(query(empty, `select allow_multiple_agents from businesses where id='${businessId}';`), 'f');
  } finally { destroy(behind); destroy(empty); }
});
