// Step 1b migration validation on a production-equivalent schema (docs/research/assistant-generative-ui-audit.md §19.16).
// Read-only on production: reads the catalog (pg/query with the service key from .env.local) and writes schema-only DDL
// for the objects the migration reads or changes (tables with constraints, indexes, triggers, policies, grants, owners;
// trigger, helper, switch, module and report functions), plus a fingerprint of them. No row data is read.
// Usage: node extract.mjs <work>/prod-schema.sql <work>/prod-fingerprint.json
//   docker run -d --name agjenti-analytics-validate --network none -e POSTGRES_PASSWORD=x public.ecr.aws/supabase/postgres:17.11.0.004
//   docker exec -i agjenti-analytics-validate psql -U supabase_admin -d postgres -v ON_ERROR_STOP=1 < <work>/prod-schema.sql
//   WORK=<work> supabase/tests/real-schema/validate.sh   (from the repository root)
import { readFileSync, writeFileSync } from 'node:fs';
process.loadEnvFile(new URL('../../../.env.local', import.meta.url));
const q = async query => { const r = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/pg/query`, { method: 'POST', headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY,
  Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ query }) }); if (!r.ok) throw new Error(await r.text()); return r.json(); };
// EXTRA_TABLES / EXTRA_FUNCTIONS (comma-separated): further objects a later migration reads or changes.
const extra = name => (process.env[name] ?? '').split(',').map(x => x.trim()).filter(x => /^[a-z_][a-z0-9_]*$/.test(x));
const TABLES = ['businesses', 'business_users', 'platform_admins', 'capability_events', 'products', 'customers', 'conversations', 'orders', 'order_items', 'messages', 'knowledge_requests', 'bookings', 'business_usage', ...extra('EXTRA_TABLES')];
const FUNCTIONS = ['set_assistant_feature', 'guard_assistant_features', 'current_user_module_allowed', 'business_module_allowed', 'assistant_analytics', 'business_report', ...extra('EXTRA_FUNCTIONS')];
const list = TABLES.map(t => `'${t}'`).join(',');
const out = ['set check_function_bodies = off;', "set client_min_messages = warning;"];
// Extensions as installed in production (same schema); ones the image lacks are reported by the load.
for (const e of await q(`select e.extname, n.nspname from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname not in ('plpgsql')`))
  out.push(`create extension if not exists "${e.extname}" with schema ${e.nspname};`);
// Sequences used by defaults.
for (const s of await q(`select distinct substring(pg_get_expr(d.adbin, d.adrelid) from 'nextval\\(''([^'']+)''') seq from pg_attrdef d join pg_class c on c.oid=d.adrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (${list}) and pg_get_expr(d.adbin, d.adrelid) like 'nextval%'`))
  if (s.seq) out.push(`create sequence if not exists ${s.seq.includes('.') ? s.seq : 'public.' + s.seq};`);
// Enum/domain types used by columns.
for (const t of await q(`select distinct format_type(a.atttypid, a.atttypmod) typ, t.typtype, t.oid from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace join pg_type t on t.oid=a.atttypid join pg_namespace tn on tn.oid=t.typnamespace where n.nspname='public' and c.relname in (${list}) and a.attnum>0 and not a.attisdropped and tn.nspname='public' and t.typtype in ('e','d')`)) {
  if (t.typtype === 'e') { const labels = await q(`select string_agg(quote_literal(enumlabel), ',' order by enumsortorder) l from pg_enum where enumtypid=${t.oid}`); out.push(`create type public.${t.typ.replace(/^public\./, '')} as enum (${labels[0].l});`); }
}
// Helper functions that constraints, defaults, indexes and policies call: created before the tables.
const exprs = (await q(`select pg_get_constraintdef(con.oid) e from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (${list})
  union all select pg_get_expr(d.adbin, d.adrelid) from pg_attrdef d join pg_class c on c.oid=d.adrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (${list})
  union all select coalesce(qual,'') || ' ' || coalesce(with_check,'') from pg_policies where schemaname='public' and tablename in (${list})
  union all select pg_get_indexdef(i.indexrelid) from pg_index i join pg_class c on c.oid=i.indrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (${list})`)).map(r => r.e).join(' ');
const publicFns = new Set((await q(`select proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public'`)).map(r => r.proname));
const helpers = [...new Set([...exprs.matchAll(/([a-z_][a-z0-9_]*)\(/g)].map(m => m[1]).filter(n => publicFns.has(n)))];
const helperDefs = helpers.length ? await q(`select p.oid, p.proname, pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in (${helpers.map(h => `'${h}'`).join(',')})`) : [];
for (const f of helperDefs) out.push(`${f.def};`);
// Tables with columns, defaults and not null.
for (const t of TABLES) {
  const cols = await q(`select a.attname, format_type(a.atttypid, a.atttypmod) typ, a.attnotnull nn, pg_get_expr(d.adbin, d.adrelid) def, a.attgenerated gen, a.attidentity ident from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum where n.nspname='public' and c.relname='${t}' and a.attnum>0 and not a.attisdropped order by a.attnum`);
  out.push(`create table public.${t} (\n  ${cols.map(c => `"${c.attname}" ${c.typ}${c.gen === 's' ? ` generated always as (${c.def}) stored` : c.ident ? ` generated ${c.ident === 'a' ? 'always' : 'by default'} as identity` : c.def ? ` default ${c.def}` : ''}${c.nn ? ' not null' : ''}`).join(',\n  ')}\n);`);
}
// Constraints: primary/unique/check first, foreign keys only to tables in this set or auth.users.
const cons = await q(`select c.relname t, con.conname, con.contype, pg_get_constraintdef(con.oid) def, coalesce(fc.relname, '') ref, coalesce(fn.nspname, '') refns from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace left join pg_class fc on fc.oid=con.confrelid left join pg_namespace fn on fn.oid=fc.relnamespace where n.nspname='public' and c.relname in (${list}) and con.contype <> 't' order by case con.contype when 'p' then 0 when 'u' then 1 when 'c' then 2 else 3 end`);
const skipped = [];
for (const c of cons) {
  if (c.contype === 'f' && !((c.refns === 'public' && TABLES.includes(c.ref)) || (c.refns === 'auth' && c.ref === 'users'))) { skipped.push(`${c.t}.${c.conname} -> ${c.refns}.${c.ref}`); continue; }
  out.push(`alter table public.${c.t} add constraint "${c.conname}" ${c.def};`);
}
// Indexes not backing constraints.
for (const i of await q(`select pg_get_indexdef(i.indexrelid) def from pg_index i join pg_class c on c.oid=i.indrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (${list}) and not exists (select 1 from pg_constraint con where con.conindid=i.indexrelid)`)) out.push(`${i.def};`);
// Functions: trigger functions on these tables, the switch functions and the module checks, as defined in production.
const fns = await q(`select distinct p.oid, p.proname, pg_get_functiondef(p.oid) def from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and (p.oid in (select tgfoid from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace cn on cn.oid=c.relnamespace where cn.nspname='public' and c.relname in (${list}) and not tg.tgisinternal) or p.proname in (${FUNCTIONS.map(f => `'${f}'`).join(',')}))`);
for (const f of fns) out.push(`${f.def};`);
// Triggers.
for (const tg of await q(`select pg_get_triggerdef(tg.oid) def from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (${list}) and not tg.tgisinternal`)) out.push(`${tg.def};`);
// RLS and policies.
for (const r of await q(`select c.relname t, c.relrowsecurity rls, c.relforcerowsecurity force from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (${list})`)) {
  if (r.rls) out.push(`alter table public.${r.t} enable row level security;`);
  if (r.force) out.push(`alter table public.${r.t} force row level security;`);
}
for (const p of await q(`select tablename t, policyname, permissive, roles, cmd, qual, with_check from pg_policies where schemaname='public' and tablename in (${list})`))
  out.push(`create policy "${p.policyname}" on public.${p.t} as ${p.permissive} for ${p.cmd} to ${p.roles.replace(/[{}]/g, '')}${p.qual ? ` using (${p.qual})` : ''}${p.with_check ? ` with check (${p.with_check})` : ''};`);
// Table grants and function grants, as in production.
for (const t of TABLES) out.push(`revoke all on public.${t} from public, anon, authenticated, service_role;`);
for (const g of await q(`select table_name t, grantee, string_agg(privilege_type, ', ') privs from information_schema.role_table_grants where table_schema='public' and table_name in (${list}) and grantee in ('anon','authenticated','service_role') group by 1, 2`))
  out.push(`grant ${g.privs} on public.${g.t} to ${g.grantee};`);
for (const f of [...helperDefs, ...fns]) {
  const sig = (await q(`select ${f.oid}::regprocedure::text s`))[0].s;
  out.push(`revoke all on function ${sig} from public, anon, authenticated, service_role;`);
  for (const g of await q(`select r.rolname from aclexplode((select proacl from pg_proc where oid=${f.oid})) a join pg_roles r on r.oid=a.grantee where a.privilege_type='EXECUTE' and r.rolname in ('anon','authenticated','service_role')`))
    out.push(`grant execute on function ${sig} to ${g.rolname};`);
  const pub = await q(`select exists(select 1 from aclexplode(coalesce((select proacl from pg_proc where oid=${f.oid}), acldefault('f', (select proowner from pg_proc where oid=${f.oid})))) a where a.grantee=0 and a.privilege_type='EXECUTE') p`);
  if (pub[0].p) out.push(`grant execute on function ${sig} to public;`);
}
// Owners as in production (the migration role must own what it alters).
for (const o of await q(`select c.relname t, pg_get_userbyid(c.relowner) owner from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (${list})`))
  out.push(`alter table public.${o.t} owner to ${o.owner};`);
for (const f of [...helperDefs, ...fns]) {
  const [o] = await q(`select ${f.oid}::regprocedure::text s, pg_get_userbyid(proowner) owner from pg_proc where oid=${f.oid}`);
  out.push(`alter function ${o.s} owner to ${o.owner};`);
}
writeFileSync(process.argv[2], out.join('\n') + '\n');
// Fingerprint of what was read, to compare with the local load.
const fp = await q(FINGERPRINT(list));
writeFileSync(process.argv[3], JSON.stringify({ skippedForeignKeys: skipped, fingerprint: fp }, null, 2));
console.log(`helpers ${helperDefs.map(f => f.proname).join(',')}; ddl statements ${out.length}, functions ${fns.length} (${fns.map(f => f.proname).join(',')}), skipped fks ${skipped.length}`);
function FINGERPRINT(list) { return readFileSync(new URL('./fingerprint.sql', import.meta.url), 'utf8').replaceAll(':list', list); }
