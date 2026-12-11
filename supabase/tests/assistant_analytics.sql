-- Golden test of the Step 1b analytics function (20261218120000_assistant_analytics.sql).
-- Run only in an isolated test database after the migrations (or the throwaway schema in
-- fixtures/assistant_analytics_schema.sql); everything is rolled back.
--
-- Each check compares the function's result with an independently written reference query over the same frozen rows:
-- the reference counts by local calendar date ((created_at at time zone tz)::date between first and last day), not by
-- the half-open instants the function receives, so a time-zone or boundary mistake in either shows as a mismatch.
-- Hand-computed values are asserted as well where the arithmetic is the point (ties, averages, exclusions).
-- All fixture rows lie before 2026-12-11, so now() never changes a count; it decides only which buckets of a period in
-- progress have begun (a bucket not yet begun is null, the one now falls in is partial), and those checks compute it.
begin;
set local timezone = 'UTC';
-- Fixture rows go in with the tables' own triggers off (order numbering, stock, ownership guards are not under test),
-- as agent_order_lines.sql does; the switch checks in section 12 run with triggers on.
set local session_replication_role = replica;
create temp table ids as select
  gen_random_uuid() a, gen_random_uuid() b, gen_random_uuid() admin,
  gen_random_uuid() p1, gen_random_uuid() p2, gen_random_uuid() p3, gen_random_uuid() pb,
  gen_random_uuid() c1, gen_random_uuid() c2, gen_random_uuid() c3, gen_random_uuid() c4, gen_random_uuid() cb,
  gen_random_uuid() v1, gen_random_uuid() v2, gen_random_uuid() vb;
insert into public.businesses(id, name, slug, timezone, created_at) select a, 'A', 'analytics-a', 'Europe/Tirane', '2025-06-01T00:00:00Z' from ids;
insert into public.businesses(id, name, slug, timezone, created_at) select b, 'B', 'analytics-b', 'Asia/Tokyo', '2025-06-01T00:00:00Z' from ids;
insert into public.platform_admins(user_id) select admin from ids;
insert into public.products(id, business_id, name) select p1, a, 'Puzzle' from ids union all select p2, a, 'Filxhan' from ids
  union all select p3, a, 'Kuti' from ids union all select pb, b, 'Tjetër' from ids;
insert into public.customers(id, business_id, display_name, username, phone, created_at) select c1, a, 'Ana', 'ana', '+355000', '2026-11-30T23:10:00Z'::timestamptz from ids
  union all select c2, a, 'Bledi', null, null, '2026-10-01T10:00:00Z' from ids
  union all select c3, a, '', 'c3', null, '2026-12-04T10:00:00Z' from ids
  union all select c4, a, null, null, '+355111', '2026-12-09T10:00:00Z' from ids
  union all select cb, b, 'Klient B', null, null, '2026-12-02T10:00:00Z' from ids;
insert into public.conversations(id, business_id, customer_id, channel) select v1, a, c1, 'instagram' from ids
  union all select v2, a, c2, 'whatsapp' from ids union all select vb, b, cb, 'instagram' from ids;

-- Orders of A (Europe/Tirane: UTC+1 in winter; summer time ended 2026-10-25).
create temp table o(n int, business text, conv text, cust text, status text, currency text, total numeric, at timestamptz);
insert into o values
  (1, 'a', 'v1', 'c1', 'confirmed', 'ALL', 1000, '2026-11-30T23:30:00Z'),          -- 1 Dec 00:30 local: December, not November
  (2, 'a', 'v2', 'c2', 'submitted', 'EUR', 50, '2026-12-03T09:00:00Z'),
  (3, 'a', 'v1', 'c1', 'confirmed', 'ALL', 2000, '2026-12-05T09:00:00Z'),
  (4, 'a', null, 'c3', 'pending_reconciliation', 'ALL', 700, '2026-12-05T10:00:00Z'),
  (5, 'a', null, 'c3', 'draft', 'ALL', 999, '2026-12-06T10:00:00Z'),
  (6, 'a', null, 'c3', 'failed', 'ALL', 888, '2026-12-06T11:00:00Z'),
  (7, 'a', null, 'c3', 'submitted', 'ALL', null, '2026-12-08T10:00:00Z'),          -- no stated total, no lines
  (8, 'a', 'v2', 'c2', 'confirmed', 'ALL', 1000, '2026-12-10T10:00:00Z'),
  (9, 'a', 'v2', 'c2', 'submitted', 'ALL', 1500, '2026-11-10T10:00:00Z'),
  (10, 'a', null, null, 'confirmed', 'ALL', 300, '2026-10-31T23:30:00Z'),           -- 1 Nov 00:30 local: November
  (11, 'a', 'v1', 'c1', 'confirmed', 'EUR', 20, '2026-11-30T22:30:00Z'),           -- 30 Nov 23:30 local: November
  (12, 'a', null, null, 'confirmed', 'ALL', 100, '2025-12-31T23:30:00Z'),           -- 1 Jan 2026 00:30 local: next year
  (13, 'a', null, null, 'confirmed', 'ALL', 100, '2025-12-31T22:30:00Z'),           -- 31 Dec 2025 23:30 local
  (20, 'b', 'vb', 'cb', 'confirmed', 'ALL', 5000, '2026-12-05T01:00:00Z'),          -- business B: never in A's results
  (21, 'b', null, 'cb', 'confirmed', 'ALL', 7000, '2026-11-30T16:00:00Z');          -- 1 Dec 01:00 in Tokyo
create temp table oid as select n, gen_random_uuid() id from o;
insert into public.orders(id, business_id, conversation_id, customer_id, status, currency, total_amount, created_at, order_number)
select oid.id, case o.business when 'a' then ids.a else ids.b end,
  case o.conv when 'v1' then ids.v1 when 'v2' then ids.v2 when 'vb' then ids.vb end,
  case o.cust when 'c1' then ids.c1 when 'c2' then ids.c2 when 'c3' then ids.c3 when 'cb' then ids.cb end,
  o.status, o.currency, o.total, o.at, 1000 + o.n from o join oid using (n), ids;
-- Lines: order 1: P1 x2 @400; 2: P2 x1 @50 EUR; 3: P1 x1 @1500, P3 x1 @500; 4 (pending): P1 x5 @100; 5 (draft): P1 x9;
-- 8: unlinked x3 @100, P3 x1 @null; 9: P2 x3 @500; 20 (B): P1 of A x4 (cross-tenant product id on B's own order).
insert into public.order_items(order_id, product_id, quantity, unit_amount)
select (select id from oid where n = l.n), case l.p when 'p1' then ids.p1 when 'p2' then ids.p2 when 'p3' then ids.p3 end, l.q, l.u
from (values (1, 'p1', 2, 400), (2, 'p2', 1, 50), (3, 'p1', 1, 1500), (3, 'p3', 1, 500), (4, 'p1', 5, 100), (5, 'p1', 9, 100),
  (8, null, 3, 100), (8, 'p3', 1, null), (9, 'p2', 3, 500), (20, 'p1', 4, 100)) l(n, p, q, u), ids;
insert into public.messages(business_id, conversation_id, direction, source, created_at)
select ids.a, case m.c when 'v1' then ids.v1 when 'v2' then ids.v2 end, m.d, m.s, m.at::timestamptz from ids,
 (values ('v1', 'inbound', 'customer', '2026-12-01T08:00:00Z'), ('v1', 'inbound', 'customer', '2026-12-01T09:00:00Z'),
  ('v2', 'inbound', 'customer', '2026-12-02T09:00:00Z'), ('v1', 'outbound', 'agent', '2026-12-01T08:01:00Z'),
  ('v2', 'outbound', 'staff', '2026-12-02T09:05:00Z'), ('v2', 'inbound', 'customer', '2026-12-09T23:30:00Z')) m(c, d, s, at)
union all select ids.b, ids.vb, 'inbound', 'customer', '2026-12-02T09:00:00Z' from ids;
insert into public.knowledge_requests(business_id, question, status, created_at) select ids.a, 'Pyetje sintetike', s, at::timestamptz from ids,
 (values ('open', '2026-12-02T10:00:00Z'), ('open', '2026-12-04T10:00:00Z'), ('answered', '2026-12-03T10:00:00Z'), ('dismissed', '2026-11-20T10:00:00Z')) k(s, at);
insert into public.bookings(business_id, status, starts_at, ends_at, blocked_until, service_id, service_name, customer_name, created_at)
 select ids.a, s, st::timestamptz, st::timestamptz + interval '1 hour', st::timestamptz + interval '1 hour', gen_random_uuid(), 'Shërbim', 'Klient', cr::timestamptz from ids,
 (values ('confirmed', '2026-12-20T10:00:00Z', '2026-12-02T10:00:00Z'), ('cancelled', '2026-12-04T10:00:00Z', '2026-12-01T10:00:00Z'),
  ('pending', '2027-01-05T10:00:00Z', '2026-12-09T10:00:00Z')) bk(s, st, cr);

-- Periods as the server resolves them (half-open instants in each business's zone).
create temp table per as select
  '2026-12-01T00:00:00+01'::timestamptz dec_from, '2027-01-01T00:00:00+01'::timestamptz dec_to,
  '2026-11-01T00:00:00+01'::timestamptz nov_from, '2026-12-01T00:00:00+01'::timestamptz nov_to,
  '2025-12-31T00:00:00+01'::timestamptz y_from, '2026-01-01T00:00:00+01'::timestamptz y_to,
  '2026-10-24T00:00:00+02'::timestamptz dst_from, '2026-10-27T00:00:00+01'::timestamptz dst_to;

create temp table results(name text, ok boolean, detail text);
create function pg_temp.check(p_name text, p_actual jsonb, p_expected jsonb) returns void language plpgsql as $$
begin insert into results values (p_name, p_actual is not distinct from p_expected, format('actual %s expected %s', p_actual, p_expected)); end $$;
create function pg_temp.q(p_business uuid, p_metric text, p_from timestamptz, p_to timestamptz, p_group text default null, p_filters jsonb default '{}',
  p_sort text default null, p_limit integer default 10, p_tz text default 'Europe/Tirane') returns jsonb language sql as $$
  select public.assistant_analytics(p_business, p_metric, p_from, p_to, p_tz, p_group, p_filters, p_sort, p_limit) $$;
create function pg_temp.fails(p_name text, p_sql text, p_code text) returns void language plpgsql as $$
begin
  begin execute p_sql; insert into results values (p_name, false, 'no error, expected ' || p_code);
  exception when others then insert into results values (p_name, sqlerrm = p_code, sqlerrm); end;
end $$;
-- Reference: A's counted orders (confirmed, submitted) by local calendar date in Europe/Tirane.
create function pg_temp.ref_orders(p_first date, p_last date) returns setof public.orders language sql as $$
  select o.* from public.orders o, ids where o.business_id = ids.a and o.status in ('confirmed', 'submitted')
    and (o.created_at at time zone 'Europe/Tirane')::date between p_first and p_last $$;

-- 1. Orders placed in December: count, value per currency, average per currency, against the reference.
select pg_temp.check('orders.count december', (pg_temp.q(a, 'orders.count', dec_from, dec_to)->'totals'),
  (select jsonb_build_array(jsonb_build_object('currency', null, 'n', count(*), 'total', count(*), 'value', count(*))) from pg_temp.ref_orders('2026-12-01', '2026-12-31'))) from ids, per;
select pg_temp.check('orders.count december = 5 by hand', (pg_temp.q(a, 'orders.count', dec_from, dec_to)->'totals'->0->'value'), '5') from ids, per;
select pg_temp.check('orders.value december per currency', (pg_temp.q(a, 'orders.value', dec_from, dec_to)->'totals'),
  (select jsonb_agg(jsonb_build_object('currency', currency, 'n', n, 'total', s, 'value', s) order by currency)
   from (select currency, count(*) n, sum(total_amount) s from pg_temp.ref_orders('2026-12-01', '2026-12-31') where total_amount is not null group by currency) r)) from ids, per;
select pg_temp.check('orders.value december: ALL 4000 and EUR 50, never added', (select jsonb_agg(jsonb_build_array(t->>'currency', (t->>'value')::numeric))
  from jsonb_array_elements(pg_temp.q(a, 'orders.value', dec_from, dec_to)->'totals') t), '[["ALL", 4000], ["EUR", 50]]') from ids, per;
select pg_temp.check('orders.average december per currency', (pg_temp.q(a, 'orders.average', dec_from, dec_to)->'totals'),
  (select jsonb_agg(jsonb_build_object('currency', currency, 'n', n, 'total', s, 'value', round(s / n, 2)) order by currency)
   from (select currency, count(*) n, sum(total_amount) s from pg_temp.ref_orders('2026-12-01', '2026-12-31') where total_amount is not null group by currency) r)) from ids, per;
select pg_temp.check('orders.average ALL = 1333.33 (4000 / 3, order without total left out)',
  (select t->'value' from jsonb_array_elements(pg_temp.q(a, 'orders.average', dec_from, dec_to)->'totals') t where t->>'currency' = 'ALL'), '1333.33') from ids, per;
select pg_temp.check('orders.value gaps: one order without a stated total', pg_temp.q(a, 'orders.value', dec_from, dec_to)->'gaps', '{"ordersWithoutValue": 1}') from ids, per;

-- 2. Exclusions and pending reconciliation.
select pg_temp.check('excluded draft and failed', pg_temp.q(a, 'orders.count', dec_from, dec_to)->'excluded', '{"draft": 1, "failed": 1}') from ids, per;
select pg_temp.check('pending reconciliation apart, with its value', pg_temp.q(a, 'orders.count', dec_from, dec_to)->'pending', '[{"currency": "ALL", "n": 1, "total": 700}]') from ids, per;
select pg_temp.check('status filter pending_reconciliation counts only those', pg_temp.q(a, 'orders.count', dec_from, dec_to, null, '{"status":"pending_reconciliation"}')->'totals'->0->'n', '1') from ids, per;
select pg_temp.check('status filter: no separate pending', pg_temp.q(a, 'orders.count', dec_from, dec_to, null, '{"status":"confirmed"}')->'pending', 'null') from ids, per;

-- 3. Boundaries: month transition (1 Dec 00:30 local is December; 30 Nov 23:30 local is November), year, DST.
select pg_temp.check('november count (reference)', (pg_temp.q(a, 'orders.count', nov_from, nov_to)->'totals'->0->'n'),
  (select to_jsonb(count(*)) from pg_temp.ref_orders('2026-11-01', '2026-11-30'))) from ids, per;
select pg_temp.check('november = orders 9, 10, 11', (pg_temp.q(a, 'orders.count', nov_from, nov_to)->'totals'->0->'n'), '3') from ids, per;
select pg_temp.check('year transition: 31 Dec 2025 has one order, not two', (pg_temp.q(a, 'orders.count', y_from, y_to)->'totals'->0->'n'),
  (select to_jsonb(count(*)) from pg_temp.ref_orders('2025-12-31', '2025-12-31'))) from ids, per;
select pg_temp.check('year transition by hand', (pg_temp.q(a, 'orders.count', y_from, y_to)->'totals'->0->'n'), '1') from ids, per;
select pg_temp.check('DST: day buckets 24, 25 (25 hours), 26 October', (select jsonb_agg(g->>'key') from jsonb_array_elements(pg_temp.q(a, 'orders.count', dst_from, dst_to, 'day')->'groups') g),
  '["2026-10-24", "2026-10-25", "2026-10-26"]') from ids, per;

-- 4. Time series: every bucket present (zeros filled), groups add up to the total, partial buckets marked.
select pg_temp.check('december by day: 31 buckets', (select to_jsonb(count(*)) from jsonb_array_elements(pg_temp.q(a, 'orders.count', dec_from, dec_to, 'day')->'groups')), '31') from ids, per;
select pg_temp.check('december by day: values (reference)', (select jsonb_object_agg(g->>'key', (g->>'value')::int) filter (where (g->>'value')::int > 0) from jsonb_array_elements(pg_temp.q(a, 'orders.count', dec_from, dec_to, 'day')->'groups') g),
  (select jsonb_object_agg(d, n) from (select to_char((created_at at time zone 'Europe/Tirane')::date, 'YYYY-MM-DD') d, count(*) n from pg_temp.ref_orders('2026-12-01', '2026-12-31') group by 1) r)) from ids, per;
select pg_temp.check('december by day: groups sum to total', (select to_jsonb(sum((g->>'value')::int)) from jsonb_array_elements(pg_temp.q(a, 'orders.count', dec_from, dec_to, 'day')->'groups') g), '5') from ids, per;
select pg_temp.check('december by week: ISO weeks from Monday 30 Nov, first and last partial; a week not yet begun is null, the current one partial',
  (select jsonb_agg(jsonb_build_array(g->>'key', (g->>'value')::int, (g->>'partial')::boolean)) from jsonb_array_elements(pg_temp.q(a, 'orders.count', dec_from, dec_to, 'week')->'groups') g),
  (select jsonb_agg(jsonb_build_array(k, case when k::timestamp >= (now() at time zone 'Europe/Tirane') then null else v end,
     p or (k::timestamp <= (now() at time zone 'Europe/Tirane') and k::timestamp + interval '7 days' > (now() at time zone 'Europe/Tirane'))) order by k)
   from (values ('2026-11-30', 3, true), ('2026-12-07', 2, false), ('2026-12-14', 0, false), ('2026-12-21', 0, false), ('2026-12-28', 0, true)) w(k, v, p))) from ids, per;
-- A period in progress: yesterday and today are known (today partial), the days ahead are null, never zero.
select pg_temp.check('period in progress by day: days ahead null, today partial',
  (select jsonb_agg(jsonb_build_array(g->'value' = 'null'::jsonb, (g->>'partial')::boolean) order by g->>'key') from jsonb_array_elements(pg_temp.q(a, 'orders.count',
    (date_trunc('day', now() at time zone 'Europe/Tirane') - interval '1 day') at time zone 'Europe/Tirane',
    (date_trunc('day', now() at time zone 'Europe/Tirane') + interval '4 days') at time zone 'Europe/Tirane', 'day')->'groups') g),
  '[[false, false], [false, true], [true, false], [true, false], [true, false]]') from ids;
select pg_temp.check('appointments ahead stay counted: no day of bookings.scheduled is null',
  (select to_jsonb(count(*) filter (where g->'value' = 'null'::jsonb)) from jsonb_array_elements(pg_temp.q(a, 'bookings.scheduled',
    (date_trunc('day', now() at time zone 'Europe/Tirane') - interval '1 day') at time zone 'Europe/Tirane',
    (date_trunc('day', now() at time zone 'Europe/Tirane') + interval '4 days') at time zone 'Europe/Tirane', 'day')->'groups') g), '0') from ids;
select pg_temp.check('order value by month: per currency, zeros filled', (select jsonb_agg(jsonb_build_array(g->>'key', g->>'currency', (g->>'value')::numeric)) from jsonb_array_elements(pg_temp.q(a, 'orders.value', nov_from, dec_to, 'month')->'groups') g),
  '[["2026-11-01", "ALL", 1800], ["2026-12-01", "ALL", 4000], ["2026-11-01", "EUR", 20], ["2026-12-01", "EUR", 50]]') from ids, per;
select pg_temp.check('average by day: an empty day has no average (null), not zero',
  (select g->'value' from jsonb_array_elements(pg_temp.q(a, 'orders.average', dec_from, dec_to, 'day')->'groups') g where g->>'key' = '2026-12-02' and g->>'currency' = 'ALL'), 'null') from ids, per;

-- 5. Grouped totals reconcile; status and channel distributions.
select pg_temp.check('by status: confirmed 3, submitted 2 (pending apart)', (select jsonb_object_agg(g->>'key', (g->>'value')::int) from jsonb_array_elements(pg_temp.q(a, 'orders.count', dec_from, dec_to, 'status')->'groups') g),
  '{"confirmed": 3, "submitted": 2}') from ids, per;
select pg_temp.check('by channel (reference)', (select jsonb_object_agg(g->>'key', (g->>'value')::int) from jsonb_array_elements(pg_temp.q(a, 'orders.count', dec_from, dec_to, 'channel')->'groups') g),
  (select jsonb_object_agg(ch, n) from (select coalesce(c.channel, 'none') ch, count(*) n from pg_temp.ref_orders('2026-12-01', '2026-12-31') r left join public.conversations c on c.id = r.conversation_id group by 1) x)) from ids, per;
select pg_temp.check('order count by currency', (select jsonb_object_agg(g->>'key', (g->>'value')::int) from jsonb_array_elements(pg_temp.q(a, 'orders.count', dec_from, dec_to, 'currency')->'groups') g), '{"ALL": 4, "EUR": 1}') from ids, per;

-- 6. Rankings: products by units (pending, draft and B's lines left out), ties, unlinked lines grouped apart.
select pg_temp.check('units by product (reference)', (select jsonb_object_agg(g->>'key', (g->>'value')::numeric) from jsonb_array_elements(pg_temp.q(a, 'items.units', dec_from, dec_to, 'product', '{}', 'value_desc')->'groups') g),
  (select jsonb_object_agg(coalesce(p.id::text, 'unlinked'), q) from (select i.product_id, sum(i.quantity) q from public.order_items i join pg_temp.ref_orders('2026-12-01', '2026-12-31') r on r.id = i.order_id group by 1) x
   left join public.products p on p.id = x.product_id)) from ids, per;
select pg_temp.check('units ranking: P1 3, then a tie at 3 broken by name, then 2, 1', (select jsonb_agg(jsonb_build_array(coalesce(g->>'label', g->>'key'), (g->>'value')::numeric)) from jsonb_array_elements(pg_temp.q(a, 'items.units', dec_from, dec_to, 'product', '{}', 'value_desc')->'groups') g),
  '[["Puzzle", 3], ["unlinked", 3], ["Kuti", 2], ["Filxhan", 1]]') from ids, per;
select pg_temp.check('units: limit 1 returns one more to show the tie at the cut', (select to_jsonb(count(*)) from jsonb_array_elements(pg_temp.q(a, 'items.units', dec_from, dec_to, 'product', '{}', 'value_desc', 1)->'groups')), '2') from ids, per;
select pg_temp.check('units gaps', pg_temp.q(a, 'items.units', dec_from, dec_to, 'product')->'gaps', '{"ordersWithoutLines": 1, "unlinkedLines": 1}') from ids, per;
select pg_temp.check('line value per product per currency (reference)', (select jsonb_agg(jsonb_build_array(coalesce(g->>'label', g->>'key'), g->>'currency', (g->>'value')::numeric)) from jsonb_array_elements(pg_temp.q(a, 'items.value', dec_from, dec_to, 'product', '{}', 'value_desc')->'groups') g),
  (select jsonb_agg(jsonb_build_array(coalesce(p.name, 'unlinked'), x.currency, x.v) order by x.currency, x.v desc, p.name nulls last) from (select i.product_id, r.currency, sum(i.quantity * i.unit_amount) v from public.order_items i join pg_temp.ref_orders('2026-12-01', '2026-12-31') r on r.id = i.order_id where i.unit_amount is not null group by 1, 2) x
   left join public.products p on p.id = x.product_id)) from ids, per;
select pg_temp.check('line value gaps: a line without price', pg_temp.q(a, 'items.value', dec_from, dec_to)->'gaps', '{"ordersWithoutLines": 1, "linesWithoutPrice": 1, "linesInAnotherCurrency": 0, "unlinkedLines": 1}') from ids, per;
select pg_temp.check('product filter: P1 units only', pg_temp.q(a, 'items.units', dec_from, dec_to, null, jsonb_build_object('product_id', p1))->'totals'->0->'value', '3') from ids, per;
-- Customers by orders: Ana 2, Bledi 2 (tie, by name), c3 1; never a phone number as a label.
select pg_temp.check('customers by orders, tie by name', (select jsonb_agg(jsonb_build_array(g->>'label', (g->>'value')::int)) from jsonb_array_elements(pg_temp.q(a, 'orders.count', dec_from, dec_to, 'customer', '{}', 'value_desc')->'groups') g),
  '[["Ana", 2], ["Bledi", 2], ["@c3", 1]]') from ids, per;
select pg_temp.check('ascending ranking', (select jsonb_agg(g->>'label') from jsonb_array_elements(pg_temp.q(a, 'orders.count', dec_from, dec_to, 'customer', '{}', 'value_asc')->'groups') g), '["@c3", "Ana", "Bledi"]') from ids, per;

-- 7. Customers: new by first contact; ordering split first-time / returning.
select pg_temp.check('new customers december (reference)', pg_temp.q(a, 'customers.new', dec_from, dec_to)->'totals'->0->'n',
  (select to_jsonb(count(*)) from public.customers c, ids where c.business_id = ids.a and (c.created_at at time zone 'Europe/Tirane')::date between '2026-12-01' and '2026-12-31')) from ids, per;
-- Ana ordered in November (order 11) and Bledi too (order 9): both returning; c3 first time.
select pg_temp.check('ordering customers: c3 first time, Ana and Bledi returning', (select jsonb_object_agg(g->>'key', (g->>'value')::int) from jsonb_array_elements(pg_temp.q(a, 'customers.ordering', dec_from, dec_to, 'customer_kind')->'groups') g),
  '{"first_time": 1, "returning": 2}') from ids, per;
select pg_temp.check('returning customers (reference)', (select g->'value' from jsonb_array_elements(pg_temp.q(a, 'customers.ordering', dec_from, dec_to, 'customer_kind')->'groups') g where g->>'key' = 'returning'),
  (select to_jsonb(count(distinct r.customer_id)) from pg_temp.ref_orders('2026-12-01', '2026-12-31') r
   where exists (select 1 from pg_temp.ref_orders('1900-01-01', '2026-11-30') e where e.customer_id = r.customer_id))) from ids, per;
select pg_temp.check('ordering customers total = groups', pg_temp.q(a, 'customers.ordering', dec_from, dec_to)->'totals'->0->'n', '3') from ids, per;

-- 8. Messages, questions, bookings.
select pg_temp.check('inbound messages by channel', (select jsonb_object_agg(g->>'key', (g->>'value')::int) from jsonb_array_elements(pg_temp.q(a, 'messages.inbound', dec_from, dec_to, 'channel')->'groups') g),
  '{"instagram": 2, "whatsapp": 2}') from ids, per;
select pg_temp.check('questions by status', (select jsonb_object_agg(g->>'key', (g->>'value')::int) from jsonb_array_elements(pg_temp.q(a, 'questions.asked', dec_from, dec_to, 'question_status')->'groups') g), '{"answered": 1, "open": 2}') from ids, per;
select pg_temp.check('open questions filter', pg_temp.q(a, 'questions.asked', nov_from, dec_to, null, '{"question_status":"open"}')->'totals'->0->'n', '2') from ids, per;
select pg_temp.check('bookings made in december', pg_temp.q(a, 'bookings.created', dec_from, dec_to)->'totals'->0->'n', '3') from ids, per;
select pg_temp.check('appointments in december, future included', pg_temp.q(a, 'bookings.scheduled', dec_from, dec_to)->'totals'->0->'n', '2') from ids, per;

-- 9. Empty period and zero denominators: no totals, no average, explicit.
select pg_temp.check('empty period: no totals', pg_temp.q(a, 'orders.value', '2026-02-01T00:00:00+01', '2026-03-01T00:00:00+01')->'totals', '[]') from ids;
select pg_temp.check('empty period: no average', pg_temp.q(a, 'orders.average', '2026-02-01T00:00:00+01', '2026-03-01T00:00:00+01')->'totals', '[]') from ids;
select pg_temp.check('empty period by day: zero buckets for counts', (select to_jsonb(sum((g->>'value')::int)) from jsonb_array_elements(pg_temp.q(a, 'orders.count', '2026-02-01T00:00:00+01', '2026-03-01T00:00:00+01', 'day')->'groups') g), '0') from ids;

-- 10. Tenant isolation: B's rows never reach A; B's own zone buckets its own days.
select pg_temp.check('A never sees B', pg_temp.q(a, 'orders.value', dec_from, dec_to)->'totals'->0->'value', '4000') from ids, per;
select pg_temp.check('B december in Tokyo includes 1 Dec 01:00 local', pg_temp.q(b, 'orders.count', '2026-12-01T00:00:00+09', '2027-01-01T00:00:00+09', null, '{}', null, 10, 'Asia/Tokyo')->'totals'->0->'n', '2') from ids;
select pg_temp.check('B units ignore A''s product id on B''s line? no: counted on B only', pg_temp.q(b, 'items.units', '2026-12-01T00:00:00+09', '2027-01-01T00:00:00+09', null, '{}', null, 10, 'Asia/Tokyo')->'totals'->0->'value', '4') from ids;
select pg_temp.check('B product label never shows A''s product name', (select jsonb_agg(coalesce(g->>'label', g->>'key')) from jsonb_array_elements(pg_temp.q(b, 'items.units', '2026-12-01T00:00:00+09', '2027-01-01T00:00:00+09', 'product', '{}', null, 10, 'Asia/Tokyo')->'groups') g), '["unlinked"]') from ids;

-- 10b. Numbers as they leave the database: decimal sums exact in the JSON text, half-away rounding of averages, large
-- totals, the 15-significant-digit limit of JavaScript numbers reported, rows after now and after a cut not counted.
create temp table c as select gen_random_uuid() id;
insert into public.businesses(id, name, slug, timezone, created_at) select id, 'C', 'analytics-c', 'Europe/Tirane', '2025-06-01T00:00:00Z' from c;
insert into public.orders(business_id, status, currency, total_amount, created_at, order_number) select c.id, 'confirmed', v.cur, v.amount, v.at::timestamptz, 2000 + v.n from c,
 (values (1, 'ALL', 0.10, '2026-10-05T10:00:00Z'), (2, 'ALL', 0.20, '2026-10-05T11:00:00Z'), (3, 'EUR', 0.01, '2026-10-06T10:00:00Z'), (4, 'EUR', 0.02, '2026-10-06T11:00:00Z'),
  (5, 'USD', 12345678901.23, '2026-10-07T10:00:00Z'), (6, 'USD', 0.02, '2026-10-07T11:00:00Z'), (7, 'GBP', 99999999999999.99, '2026-10-08T10:00:00Z'),
  (8, 'ALL', 1.00, '2026-10-10T13:00:00Z'), (9, 'ALL', 2.00, '2026-10-10T14:00:00Z')) v(n, cur, amount, at);
-- A future row (clock skew, a bad import) is never counted in a period in progress.
insert into public.orders(business_id, status, currency, total_amount, created_at, order_number) select c.id, 'confirmed', 'ALL', 5, now() + interval '1 hour', 2099 from c;
create function pg_temp.num(p_metric text, p_from timestamptz, p_to timestamptz) returns jsonb language sql as $$
  select public.assistant_analytics((select id from c), p_metric, p_from, p_to, 'Europe/Tirane', null, '{}', null, 10) $$;
select pg_temp.check('decimal sum exact in JSON text (0.10 + 0.20)', to_jsonb((select t->>'value' from jsonb_array_elements(pg_temp.num('orders.value', '2026-10-05T00:00:00+02', '2026-10-06T00:00:00+02')->'totals') t)), '"0.30"');
select pg_temp.check('large total exact in JSON text', to_jsonb((select t->>'value' from jsonb_array_elements(pg_temp.num('orders.value', '2026-10-07T00:00:00+02', '2026-10-08T00:00:00+02')->'totals') t)), '"12345678901.25"');
select pg_temp.check('average rounds half away from zero (0.015 -> 0.02)', to_jsonb((select t->>'value' from jsonb_array_elements(pg_temp.num('orders.average', '2026-10-06T00:00:00+02', '2026-10-07T00:00:00+02')->'totals') t)), '"0.02"');
select pg_temp.check('a value beyond 15 significant digits is reported', pg_temp.num('orders.value', '2026-10-08T00:00:00+02', '2026-10-09T00:00:00+02')->'gaps', '{"ordersWithoutValue": 0, "valuesBeyondExactPrecision": 1}');
select pg_temp.check('values within 15 digits report no precision gap', pg_temp.num('orders.value', '2026-10-07T00:00:00+02', '2026-10-08T00:00:00+02')->'gaps', '{"ordersWithoutValue": 0}');
select pg_temp.check('a period cut mid-day (elapsed comparison) counts only before the cut', pg_temp.num('orders.count', '2026-10-10T00:00:00+02', '2026-10-10T15:30:00+02')->'totals'->0->'n', '1');
select pg_temp.check('in progress: counted until now, a future row left out', to_jsonb((select r->'totals' = '[]'::jsonb and (r->>'countedUntil')::timestamptz <= now() from (select pg_temp.num('orders.count', now() - interval '1 minute', now() + interval '1 day') r) x)), 'true');

-- 11. Refusals: controlled codes, nothing computed.
select pg_temp.fails('unknown metric', format('select pg_temp.q(%L, %L, now() - interval ''1 day'', now())', a, 'payments.collected'), 'analytics_unknown_metric') from ids;
select pg_temp.fails('injected metric', format('select pg_temp.q(%L, %L, now() - interval ''1 day'', now())', a, 'orders.count; drop table public.orders'), 'analytics_unknown_metric') from ids;
select pg_temp.fails('invalid group', format('select pg_temp.q(%L, ''orders.count'', now() - interval ''1 day'', now(), ''hour'')', a), 'analytics_invalid_group') from ids;
select pg_temp.fails('period over 366 days', format('select pg_temp.q(%L, ''orders.count'', now() - interval ''400 days'', now())', a), 'analytics_invalid_period') from ids;
select pg_temp.fails('reversed period', format('select pg_temp.q(%L, ''orders.count'', now(), now() - interval ''1 day'')', a), 'analytics_invalid_period') from ids;
select pg_temp.fails('limit too large', format('select pg_temp.q(%L, ''orders.count'', now() - interval ''1 day'', now(), ''customer'', ''{}'', ''value_desc'', 500)', a), 'analytics_invalid_limit') from ids;
select pg_temp.fails('unknown filter key', format('select pg_temp.q(%L, ''orders.count'', now() - interval ''1 day'', now(), null, ''{"business_id":"x"}'')', a), 'analytics_invalid_filter') from ids;
select pg_temp.fails('draft is not a filter', format('select pg_temp.q(%L, ''orders.count'', now() - interval ''1 day'', now(), null, ''{"status":"draft"}'')', a), 'analytics_invalid_filter') from ids;
select pg_temp.fails('malformed id', format('select pg_temp.q(%L, ''items.units'', now() - interval ''1 day'', now(), null, ''{"product_id":"1 or 1=1"}'')', a), 'analytics_invalid_filter') from ids;
select pg_temp.fails('another business''s product', format('select pg_temp.q(%L, ''items.units'', now() - interval ''1 day'', now(), null, %L)', a, jsonb_build_object('product_id', pb)), 'analytics_filter_not_found') from ids;
select pg_temp.fails('another business''s customer', format('select pg_temp.q(%L, ''orders.count'', now() - interval ''1 day'', now(), null, %L)', a, jsonb_build_object('customer_id', cb)), 'analytics_filter_not_found') from ids;
select pg_temp.fails('changed time zone', format('select pg_temp.q(%L, ''orders.count'', now() - interval ''1 day'', now(), null, ''{}'', null, 10, ''UTC'')', a), 'analytics_timezone_changed') from ids;
select pg_temp.fails('unknown business', format('select pg_temp.q(%L, ''orders.count'', now() - interval ''1 day'', now())', gen_random_uuid()), 'analytics_unknown_business');

set local session_replication_role = origin;
-- 12. Grants and the switch: only service_role may run it; the switch changes only through the admin function.
select pg_temp.check('anon cannot execute', to_jsonb(has_function_privilege('anon', 'public.assistant_analytics(uuid,text,timestamptz,timestamptz,text,text,jsonb,text,integer)', 'execute')), 'false');
select pg_temp.check('authenticated cannot execute', to_jsonb(has_function_privilege('authenticated', 'public.assistant_analytics(uuid,text,timestamptz,timestamptz,text,text,jsonb,text,integer)', 'execute')), 'false');
select pg_temp.check('service_role can execute', to_jsonb(has_function_privilege('service_role', 'public.assistant_analytics(uuid,text,timestamptz,timestamptz,text,text,jsonb,text,integer)', 'execute')), 'true');
select pg_temp.check('switch off by default', to_jsonb((select assistant_analytics from public.businesses, ids where id = ids.a)), 'false');
select pg_temp.fails('switch refuses a non-admin', format('select public.set_assistant_feature(%L, %L, ''assistant_analytics'', true)', a, gen_random_uuid()), 'unauthorized') from ids;
select pg_temp.check('admin turns it on', to_jsonb(public.set_assistant_feature(a, admin, 'assistant_analytics', true)), 'true') from ids;
select pg_temp.check('surfaces untouched', to_jsonb((select assistant_surfaces from public.businesses, ids where id = ids.a)), 'false');
select pg_temp.check('change recorded', to_jsonb((select reason from public.capability_events, ids where business_id = ids.a order by id desc limit 1)), '"assistant_analytics:on"');
grant select on ids to service_role; grant insert on results to service_role;
set local role service_role;
select pg_temp.fails('service_role cannot flip the column directly', format('update public.businesses set assistant_analytics = false where id = %L', (select a from ids)), 'assistant_features_require_admin_rpc');
reset role;

-- Report: each failed check with its values, then fail the script if any failed.
do $$ declare bad int; total int; r record;
begin
  for r in select name, detail from results where not ok order by name loop raise notice 'FAIL %: %', r.name, r.detail; end loop;
  select count(*) filter (where not ok), count(*) into bad, total from results;
  raise notice 'assistant_analytics golden: % of % checks passed', total - bad, total;
  if bad > 0 then raise exception 'assistant_analytics golden: % checks failed', bad; end if; end $$;
rollback;
