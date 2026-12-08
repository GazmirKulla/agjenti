#!/usr/bin/env node
// Read-only: which migrations in supabase/schema-requirements.json are present in the database named by .env.local
// (NEXT_PUBLIC_SUPABASE_URL, through /pg/query with the service key). Runs one SELECT on the catalog; writes nothing.
// Usage: node scripts/db/schema-check.mjs   (exit 1 when a migration is only partly present)
import { readFileSync } from "node:fs";

function loadEnv(file) {
  try {
    for (const line of readFileSync(file, "utf8").split("\n")) {
      const at = line.indexOf("=");
      if (at < 1 || line.trimStart().startsWith("#")) continue;
      const key = line.slice(0, at).trim(), value = line.slice(at + 1).trim().replace(/^["']|["']$/g, "");
      if (key && process.env[key] == null) process.env[key] = value;
    }
  } catch { /* the variables may come from the environment */ }
}
loadEnv(new URL("../../.env.local", import.meta.url));
const url = process.env.NEXT_PUBLIC_SUPABASE_URL, key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) throw new Error("Mungojnë NEXT_PUBLIC_SUPABASE_URL ose SUPABASE_SERVICE_ROLE_KEY.");

const { migrations } = JSON.parse(readFileSync(new URL("../../supabase/schema-requirements.json", import.meta.url), "utf8"));
// A "revoked" object is "role:table:privilege": present when that role does NOT hold the privilege (a narrowing migration).
const name = object => object.table ? `table:${object.table}` : object.column ? `column:${object.column}` : object.revoked ? `revoked:${object.revoked}` : `function:${object.function}`;
const literal = value => `'${String(value).replace(/'/g, "''")}'`;
const probes = migrations.flatMap(m => m.objects).map(object => {
  if (object.table) return `select ${literal(name(object))} as object, to_regclass(${literal(`public.${object.table}`)}) is not null as present`;
  if (object.column) {
    const [table, column] = object.column.split(".");
    return `select ${literal(name(object))}, exists(select 1 from information_schema.columns where table_schema='public' and table_name=${literal(table)} and column_name=${literal(column)})`;
  }
  if (object.revoked) {
    const [role, table, privilege] = object.revoked.split(":");
    // A table that does not exist yet means its narrowing migration is not applied (has_table_privilege would fail).
    return `select ${literal(name(object))}, coalesce(to_regclass(${literal(`public.${table}`)}) is not null and not has_table_privilege(${literal(role)}, to_regclass(${literal(`public.${table}`)}), ${literal(privilege)}), false)`;
  }
  return `select ${literal(name(object))}, exists(select 1 from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname=${literal(object.function)})`;
});
const response = await fetch(`${url}/pg/query`, { method: "POST",
  headers: { apikey: key, Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
  body: JSON.stringify({ query: probes.join("\nunion all\n") }) });
if (!response.ok) throw new Error(`schema check failed: HTTP ${response.status}`);
const present = new Map((await response.json()).map(row => [row.object, row.present === true]));

let partial = false;
for (const migration of migrations) {
  const found = migration.objects.filter(object => present.get(name(object)));
  const state = found.length === migration.objects.length ? "applied" : found.length ? "PARTIAL" : "pending";
  if (state === "PARTIAL") partial = true;
  console.log(`${state.padEnd(8)} ${migration.name}`);
  if (state !== "applied") for (const object of migration.objects) console.log(`         ${present.get(name(object)) ? "✓" : "✗"} ${name(object)}`);
  if (state === "pending") console.log(`         without it: ${migration.without}`);
}
process.exit(partial ? 1 : 0);
