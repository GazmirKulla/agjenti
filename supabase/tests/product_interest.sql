-- Product interest (20261220130000_product_interest_events.sql): the writer's checks and idempotency, and the analytics
-- metrics by evidence class as distinct customers per product. Run only in an isolated test database after the
-- migrations (the real-schema container); everything is rolled back. Expectations are computed by hand and, for the
-- distinct counts, by an independent reference query.
begin;
set local timezone = 'UTC';
set local session_replication_role = replica;
create temp table ids as select gen_random_uuid() a, gen_random_uuid() b,
  gen_random_uuid() p1, gen_random_uuid() p2, gen_random_uuid() p3, gen_random_uuid() pb,
  gen_random_uuid() c1, gen_random_uuid() v1, gen_random_uuid() v2, gen_random_uuid() v3, gen_random_uuid() v4, gen_random_uuid() vb,
  gen_random_uuid() m1, gen_random_uuid() m2, gen_random_uuid() m3, gen_random_uuid() m4, gen_random_uuid() m5, gen_random_uuid() mb;
insert into public.businesses(id, name, slug, timezone, created_at) select a, 'A', 'pi-a', 'Europe/Tirane', '2025-01-01T00:00:00Z'::timestamptz from ids
  union all select b, 'B', 'pi-b', 'Europe/Tirane', '2025-01-01T00:00:00Z'::timestamptz from ids;
insert into public.products(id, business_id, name, currency) select p1, a, 'Puzzle', 'ALL' from ids union all select p2, a, 'Filxhan', 'ALL' from ids
  union all select p3, a, 'Kuti', 'ALL' from ids union all select pb, b, 'Tjetër', 'ALL' from ids;
insert into public.customers(id, business_id, display_name, created_at) select c1, a, 'Ana', '2026-11-01T00:00:00Z'::timestamptz from ids;
-- v1 Ana; v2 and v3 the same Instagram participant (two conversations); v4 a WhatsApp participant; vb business B.
insert into public.conversations(id, business_id, customer_id, channel, instagram_participant_id, whatsapp_participant_id, status)
select v1, a, c1, 'instagram', 'ig-ana', null, 'active' from ids
union all select v2, a, null, 'instagram', 'ig-p2', null, 'completed' from ids
union all select v3, a, null, 'instagram', 'ig-p2', null, 'active' from ids
union all select v4, a, null, 'whatsapp', null, '35569', 'active' from ids
union all select vb, b, null, 'instagram', 'ig-b', null, 'active' from ids;
insert into public.messages(id, business_id, conversation_id, direction, source, created_at)
select m1, a, v1, 'inbound', 'customer', '2026-12-05T10:00:00Z'::timestamptz from ids union all select m2, a, v2, 'inbound', 'customer', '2026-12-05T11:00:00Z'::timestamptz from ids
union all select m3, a, v3, 'inbound', 'customer', '2026-12-06T11:00:00Z'::timestamptz from ids union all select m4, a, v4, 'inbound', 'customer', '2026-12-06T12:00:00Z'::timestamptz from ids
union all select m5, a, v1, 'outbound', 'agent', '2026-12-05T10:01:00Z'::timestamptz from ids union all select mb, b, vb, 'inbound', 'customer', '2026-12-05T10:00:00Z'::timestamptz from ids;
set local session_replication_role = origin;

create temp table results(name text, ok boolean, detail text);
create function pg_temp.check(p_name text, p_actual jsonb, p_expected jsonb) returns void language plpgsql as $$
begin insert into results values (p_name, p_actual is not distinct from p_expected, format('actual %s expected %s', p_actual, p_expected)); end $$;
create function pg_temp.fails(p_name text, p_sql text, p_code text) returns void language plpgsql as $$
begin
  begin execute p_sql; insert into results values (p_name, false, 'no error, expected ' || p_code);
  exception when others then insert into results values (p_name, sqlerrm = p_code, sqlerrm); end;
end $$;
create function pg_temp.rec(p_business uuid, p_conv uuid, p_msg uuid, p_at timestamptz, p_events jsonb) returns jsonb language sql as $$
  select to_jsonb(public.record_product_interest(p_business, p_conv, 'message:' || p_msg, p_at, p_events)) $$;
create function pg_temp.q(p_business uuid, p_metric text, p_group text default null, p_filters jsonb default '{}', p_from timestamptz default '2026-12-01T00:00:00+01',
  p_to timestamptz default '2027-01-01T00:00:00+01') returns jsonb language sql as $$
  select public.assistant_analytics(p_business, p_metric, p_from, p_to, 'Europe/Tirane', p_group, p_filters,
    case when p_group in ('product', 'channel') then 'value_desc' end, 10) $$;
create function pg_temp.groups(r jsonb) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_array(coalesce(g->>'label', g->>'key'), (g->>'value')::numeric) order by (g->>'value')::numeric desc, coalesce(g->>'label', g->>'key')), '[]') from jsonb_array_elements(r->'groups') g $$;

-- 0. Before any write there is no coverage row: the metrics read as never recorded (coveredFrom infinity), not zero.
delete from public.assistant_record_coverage where source = 'product_interest';
select pg_temp.check('before the first write nothing is covered', to_jsonb(pg_temp.q(a, 'products.presented')->>'coveredFrom'), '"infinity"') from ids;
-- Recording began on 4 December in this test (in production: the writer's first accepted turn).
insert into public.assistant_record_coverage(source, since) values ('product_interest', '2026-12-04T00:00:00+01');

-- 1. The writer. Ana (v1): the agent presented P1 and P2, she pointed at P1 (with buying interest) and began ordering P1.
select pg_temp.check('a turn records each product and class once', pg_temp.rec(a, v1, m1, '2026-12-05T10:00:00Z', jsonb_build_array(
  jsonb_build_object('product_id', p1, 'kind', 'presented'), jsonb_build_object('product_id', p2, 'kind', 'presented'),
  jsonb_build_object('product_id', p1, 'kind', 'referenced', 'with_interest', true), jsonb_build_object('product_id', p1, 'kind', 'requested'))), '4') from ids;
select pg_temp.check('the same turn again (a retry) records nothing', pg_temp.rec(a, v1, m1, '2026-12-05T10:00:00Z', jsonb_build_array(
  jsonb_build_object('product_id', p1, 'kind', 'presented'), jsonb_build_object('product_id', p1, 'kind', 'requested'))), '0') from ids;
-- The Instagram participant, in two conversations, is shown P1 twice and points at P3; the WhatsApp one is shown P1.
select pg_temp.rec(a, v2, m2, '2026-12-05T11:00:00Z', jsonb_build_array(jsonb_build_object('product_id', p1, 'kind', 'presented'))) from ids;
select pg_temp.rec(a, v3, m3, '2026-12-06T11:00:00Z', jsonb_build_array(jsonb_build_object('product_id', p1, 'kind', 'presented'), jsonb_build_object('product_id', p3, 'kind', 'referenced'))) from ids;
select pg_temp.rec(a, v4, m4, '2026-12-06T12:00:00Z', jsonb_build_array(jsonb_build_object('product_id', p1, 'kind', 'presented'))) from ids;
select pg_temp.rec(b, vb, mb, '2026-12-05T10:00:00Z', jsonb_build_array(jsonb_build_object('product_id', pb, 'kind', 'presented'))) from ids;
select pg_temp.check('with_interest is kept on the row it came with', (select to_jsonb(array_agg(kind order by kind)) from public.product_interest_events where with_interest), '["referenced"]');

select pg_temp.fails('another business''s product', format('select pg_temp.rec(%L, %L, %L, now(), %L)', (select a from ids), (select v1 from ids), (select m1 from ids),
  jsonb_build_array(jsonb_build_object('product_id', (select pb from ids), 'kind', 'presented'))), 'invalid_product_interest');
select pg_temp.fails('another business''s conversation', format('select pg_temp.rec(%L, %L, %L, now(), %L)', (select a from ids), (select vb from ids), (select mb from ids),
  jsonb_build_array(jsonb_build_object('product_id', (select p1 from ids), 'kind', 'presented'))), 'invalid_product_interest');
select pg_temp.fails('a message of another conversation', format('select pg_temp.rec(%L, %L, %L, now(), %L)', (select a from ids), (select v1 from ids), (select m4 from ids),
  jsonb_build_array(jsonb_build_object('product_id', (select p1 from ids), 'kind', 'presented'))), 'invalid_product_interest');
select pg_temp.fails('the agent''s own message is not the evidence', format('select pg_temp.rec(%L, %L, %L, now(), %L)', (select a from ids), (select v1 from ids), (select m5 from ids),
  jsonb_build_array(jsonb_build_object('product_id', (select p1 from ids), 'kind', 'presented'))), 'invalid_product_interest');
select pg_temp.fails('an unknown class', format('select pg_temp.rec(%L, %L, %L, now(), %L)', (select a from ids), (select v1 from ids), (select m1 from ids),
  jsonb_build_array(jsonb_build_object('product_id', (select p1 from ids), 'kind', 'liked'))), 'invalid_product_interest');
select pg_temp.fails('an extra key', format('select pg_temp.rec(%L, %L, %L, now(), %L)', (select a from ids), (select v1 from ids), (select m1 from ids),
  jsonb_build_array(jsonb_build_object('product_id', (select p1 from ids), 'kind', 'presented', 'price', 1))), 'invalid_product_interest');
select pg_temp.fails('a time in the future', format('select pg_temp.rec(%L, %L, %L, now() + interval ''1 day'', %L)', (select a from ids), (select v1 from ids), (select m1 from ids),
  jsonb_build_array(jsonb_build_object('product_id', (select p1 from ids), 'kind', 'presented'))), 'invalid_product_interest');
select pg_temp.check('a refused call wrote nothing', (select to_jsonb(count(*)) from public.product_interest_events), '9');

-- 2. Analytics: distinct customers per product and class (December, recorded from 4 December).
-- presented P1: Ana, the Instagram participant (two conversations, once), the WhatsApp participant = 3; P2: Ana = 1.
select pg_temp.check('products.presented by product', pg_temp.groups(pg_temp.q(a, 'products.presented', 'product')), '[["Puzzle", 3], ["Filxhan", 1]]') from ids;
select pg_temp.check('products.presented = independent reference', pg_temp.q(a, 'products.presented')->'totals'->0->'value',
  (select to_jsonb(count(distinct coalesce('c:' || c.customer_id, 'p:' || c.channel || ':' || coalesce(c.instagram_participant_id, c.whatsapp_participant_id), 'v:' || c.id)))
   from public.product_interest_events e join public.conversations c on c.id = e.conversation_id where e.business_id = ids.a and e.kind = 'presented')) from ids;
select pg_temp.check('products.presented n counts the turns, value the customers', (select jsonb_build_array((g->>'n')::int, (g->>'value')::int)
  from jsonb_array_elements(pg_temp.q(a, 'products.presented', 'product')->'groups') g where g->>'label' = 'Puzzle'), '[4, 3]') from ids;
select pg_temp.check('products.referenced by product', pg_temp.groups(pg_temp.q(a, 'products.referenced', 'product')), '[["Kuti", 1], ["Puzzle", 1]]') from ids;
select pg_temp.check('products.requested by product', pg_temp.groups(pg_temp.q(a, 'products.requested', 'product')), '[["Puzzle", 1]]') from ids;
select pg_temp.check('filter by product', pg_temp.q(a, 'products.presented', null, jsonb_build_object('product_id', ids.p2))->'totals'->0->'value', '1') from ids;
select pg_temp.check('by channel', pg_temp.groups(pg_temp.q(a, 'products.presented', 'channel')), '[["instagram", 2], ["whatsapp", 1]]') from ids;
-- 3. Coverage: recording began on 4 December; November is unknown (empty totals with coverage after it), not zero.
select pg_temp.check('coveredFrom is when recording began', to_jsonb((pg_temp.q(a, 'products.presented')->>'coveredFrom')::timestamptz = '2026-12-04T00:00:00+01'), 'true') from ids;
select pg_temp.check('a period before recording: nothing known', jsonb_build_array(pg_temp.q(a, 'products.presented', null, '{}', '2026-11-01T00:00:00+01', '2026-12-01T00:00:00+01')->'totals',
  (pg_temp.q(a, 'products.presented', null, '{}', '2026-11-01T00:00:00+01', '2026-12-01T00:00:00+01')->>'coveredFrom')::timestamptz >= '2026-12-01T00:00:00+01'), '[[], true]') from ids;
-- 4. Renamed, archived and deleted products.
update public.products set name = 'Puzzle me Personazhe' where id = (select p1 from ids);
update public.products set archived_at = now(), is_active = false where id = (select p2 from ids);
select pg_temp.check('a renamed product is shown by its current name; an archived one still counts', pg_temp.groups(pg_temp.q(a, 'products.presented', 'product')),
  '[["Puzzle me Personazhe", 3], ["Filxhan", 1]]') from ids;
-- Product history protection is not under test (its helper is outside this schema extract); the foreign key's own action is.
alter table public.products disable trigger protect_product_history;
delete from public.products where id = (select p3 from ids);
alter table public.products enable trigger protect_product_history;
select pg_temp.check('a deleted product keeps its rows without an id, grouped as unlinked (never under its old name)',
  (select jsonb_agg(jsonb_build_array(g->>'key', g->'label', (g->>'value')::int)) from jsonb_array_elements(pg_temp.q(a, 'products.referenced', 'product')->'groups') g where g->>'key' = 'unlinked'), '[["unlinked", null, 1]]') from ids;
select pg_temp.check('the deleted product''s name at the time is kept on the row', (select to_jsonb(product_name) from public.product_interest_events where product_id is null), '"Kuti"');
-- 5. Interest is not sales: no class reads orders, and orders read none of these rows.
select pg_temp.check('orders.count is untouched by interest rows', coalesce(pg_temp.q(a, 'orders.count')->'totals'->0->'value', '0'), '0') from ids;
-- 6. Tenant isolation and access.
select pg_temp.check('B sees its own row only', pg_temp.groups(pg_temp.q(b, 'products.presented', 'product')), '[["Tjetër", 1]]') from ids;
select pg_temp.check('authenticated cannot write', to_jsonb(has_function_privilege('authenticated', 'public.record_product_interest(uuid,uuid,text,timestamptz,jsonb)', 'execute')), 'false');
select pg_temp.check('authenticated cannot read the rows', to_jsonb(has_table_privilege('authenticated', 'public.product_interest_events', 'select')), 'false');
select pg_temp.check('anon cannot read the coverage table', to_jsonb(has_table_privilege('anon', 'public.assistant_record_coverage', 'select')), 'false');
-- 7. Coverage starts at the writer's first accepted turn; later turns never move it.
select pg_temp.check('later writes keep the coverage start', to_jsonb((select since from public.assistant_record_coverage where source = 'product_interest') = '2026-12-04T00:00:00+01'::timestamptz), 'true');
delete from public.assistant_record_coverage where source = 'product_interest';
select pg_temp.rec(a, v4, m4, now() - interval '10 seconds', jsonb_build_array(jsonb_build_object('product_id', p2, 'kind', 'presented'))) from ids;
select pg_temp.check('the first accepted turn starts coverage at its own time', to_jsonb((select since between now() - interval '1 minute' and now() from public.assistant_record_coverage where source = 'product_interest')), 'true');
select pg_temp.check('a refused turn starts nothing', to_jsonb((select count(*) from public.assistant_record_coverage where source = 'product_interest')), '1');
delete from public.assistant_record_coverage where source = 'product_interest';
select pg_temp.fails('a product of another business is refused', format('select public.record_product_interest(%L, %L, %L, now(), %L)', a, v4, 'message:' || m4,
  jsonb_build_array(jsonb_build_object('product_id', pb, 'kind', 'presented'))), 'invalid_product_interest') from ids;
select pg_temp.check('a refused first turn leaves coverage unstarted', to_jsonb((select count(*) from public.assistant_record_coverage where source = 'product_interest')), '0');

do $$ declare total int; bad int; r record;
begin
  select count(*), count(*) filter (where not ok) into total, bad from results;
  for r in select name, detail from results where not ok order by name loop raise notice 'FAIL %: %', r.name, r.detail; end loop;
  raise notice 'product interest: % of % checks passed', total - bad, total;
end $$;
rollback;
