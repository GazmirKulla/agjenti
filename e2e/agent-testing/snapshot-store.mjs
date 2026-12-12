// Reading a business's configuration from a database, and writing a snapshot into a run's environment.
import { AFFECTS_AGENT, NOT_COPIED, OWNER, SnapshotRefused, TABLES, assertApproved, buildSnapshot, canonical } from '../../src/lib/agent-testing/snapshot.ts';
import { literal, query, verify } from './environment.mjs';

const parse = text => JSON.parse(text || 'null');
/** Reads through the same database function as the panel (src/lib/agent-testing/store.ts): one moment, no way to write. */
export function readConfiguration(execute, businessId) {
  if (!/^[0-9a-f-]{36}$/.test(businessId)) throw new SnapshotRefused('invalid_business', ['businessId']);
  const array = names => `array[${names.map(literal).join(',')}]::text[]`;
  return parse(execute(`select public.agent_test_configuration(${literal(businessId)}, ${array(Object.keys(TABLES))}, ${array(Object.keys(AFFECTS_AGENT))});`));
}
/** Every public table with a business_id must have a decision: copied, or not copied with a reason. */
export function undecidedTables(tables) {
  const decided = new Set([...Object.keys(TABLES), ...Object.values(NOT_COPIED).flat()]);
  return tables.filter(name => !decided.has(name));
}
export function exportSnapshot(execute, businessId) {
  const { rows, columns, notCopied, businessTables } = readConfiguration(execute, businessId);
  const undecided = undecidedTables(businessTables);
  if (undecided.length) throw new SnapshotRefused('undecided_table', undecided);
  return buildSnapshot(businessId, rows, columns, notCopied);
}

// Parents before children; the service's knowledge entry before the service; the version before the workflow.
const ORDER = Object.keys(TABLES);
/** Imports with every trigger and constraint on, then reads the rows back and compares them with the snapshot. */
export function importSnapshot(environment, snapshot, { approvedHash = null } = {}) {
  verify(environment);
  assertApproved(snapshot, approvedHash);
  const owner = { id: OWNER, email: 'owner@snapshot.invalid' };
  const statements = [`insert into auth.users(id,email) values(${literal(owner.id)},${literal(owner.email)}) on conflict do nothing;`,
    `insert into public.profiles(id,email,display_name) values(${literal(owner.id)},${literal(owner.email)},'Pronari i provës') on conflict do nothing;`];
  const add = (table, row) => {
    const columns = Object.keys(row);
    statements.push(`insert into public.${table}(${columns.join(',')}) select ${columns.map(c => `r.${c}`).join(',')} from json_populate_record(null::public.${table}, ${literal(JSON.stringify(row))}) r;`);
  };
  for (const table of ORDER) for (const row of snapshot.tables[table]) {
    if (table === 'businesses') {
      add(table, { ...row, slug: `prova-${snapshot.businessId.slice(0, 8)}`, billing_user_id: owner.id });
      statements.push(`insert into public.business_users(business_id,user_id,role) values(${literal(snapshot.businessId)},${literal(owner.id)},'owner');`);
    } else if (table === 'visual_workflows') {
      const version = snapshot.tables.visual_workflow_versions.find(item => item.id === row.published_version_id);
      add(table, { ...row, draft: version?.graph ?? { version: 1, name: 'Prova', nodes: [], edges: [] } });
    } else add(table, row);
  }
  query(environment, `begin;\n${statements.join('\n')}\ncommit;`, { user: 'postgres' });

  const { rows } = readConfiguration(sql => query(environment, sql), snapshot.businessId);
  const key = (table, row) => (TABLES[table].key ?? ['id']).map(c => row[c]).join('/');
  const different = [];
  for (const table of ORDER) {
    const stored = new Map(rows[table].map(row => [key(table, row), row]));
    if (stored.size !== snapshot.tables[table].length) different.push(`${table}: ${stored.size} rows, expected ${snapshot.tables[table].length}`);
    for (const row of snapshot.tables[table]) for (const [column, value] of Object.entries(row))
      if (JSON.stringify(canonical(stored.get(key(table, row))?.[column] ?? null)) !== JSON.stringify(canonical(value))) different.push(`${table}/${key(table, row)}.${column}`);
  }
  if (different.length) throw new SnapshotRefused('import_differs', different.slice(0, 20));
  return { businessId: snapshot.businessId, ownerId: owner.id, hash: snapshot.hash };
}
