-- The same business metrics across the Assistant's paths (Step 1b, docs/research/assistant-generative-ui-audit.md §19.16).
-- Run in an isolated database with the production schema, 20261220120000_canonical_order_metrics.sql and the analytics function
-- (supabase/tests/fixtures/assistant_analytics_schema.sql has no business_report); everything is rolled back.
--
-- For one business, one period (the last 7 days including today, in its time zone) and the same rows, compares the
-- analytics function with the definitions the other paths use today, as their code reads them:
--   business_report().orders             Raportet, the Assistant order chart and its composed report (report-chart.ts, report-surface.ts)
--   count(orders) in the period           the Assistant briefing (briefing.ts: every status)
--   non-draft orders and their value       the Home orders card (home/summary.ts: status <> draft, value of those rows)
-- Where a definition is the same metric it must give the same number; where it differs on purpose or by history, the
-- difference must be exactly the statuses it adds, so every number shown can be reconciled with the others.
begin;
set local session_replication_role = replica;
create temp table d as select gen_random_uuid() id, gen_random_uuid() conv, gen_random_uuid() cust;
insert into public.businesses(id, name, slug, timezone, created_at) select id, 'Consistency', 'consistency-d', 'Europe/Tirane', now() - interval '400 days' from d;
insert into public.customers(id, business_id, created_at) select cust, id, now() - interval '2 days' from d;
insert into public.conversations(id, business_id, customer_id, channel) select conv, id, cust, 'instagram' from d;
-- Rows within the last 7 local days (an hour ago at most; never before the period's first local midnight).
insert into public.orders(business_id, conversation_id, customer_id, status, currency, total_amount, created_at, order_number) select d.id, d.conv, d.cust, s, cur, amount, now() - ago::interval, n from d,
 (values (1001, 'confirmed', 'ALL', 100.00, '1 hour'), (1002, 'confirmed', 'ALL', 250.50, '1 day'), (1003, 'confirmed', 'EUR', 10.00, '2 days'), (1004, 'submitted', 'ALL', 50.00, '3 days'),
  (1005, 'pending_reconciliation', 'ALL', 700.00, '2 days'), (1006, 'draft', 'ALL', 999.00, '1 day'), (1007, 'failed', 'EUR', 88.00, '3 days'), (1008, 'submitted', 'ALL', null, '4 days')) v(n, s, cur, amount, ago);
insert into public.messages(business_id, conversation_id, direction, source, created_at) select d.id, d.conv, 'inbound', 'customer', now() - (g || ' hours')::interval from d, generate_series(1, 5) g;
insert into public.messages(business_id, conversation_id, direction, source, created_at) select d.id, d.conv, 'outbound', 'agent', now() - interval '1 hour' from d;
insert into public.bookings(business_id, status, starts_at, ends_at, blocked_until, service_id, service_name, customer_name, created_at)
 select d.id, s, now() + interval '3 days', now() + interval '3 days 1 hour', now() + interval '3 days 1 hour', gen_random_uuid(), 'Shërbim', 'Klient', now() - interval '1 day' from d, (values ('confirmed'), ('cancelled')) b(s);
set local session_replication_role = origin;

create temp table results(name text, ok boolean, detail text);
create function pg_temp.check(p_name text, p_actual numeric, p_expected numeric) returns void language sql as $$
  insert into results values (p_name, p_actual is not distinct from p_expected, format('actual %s expected %s', p_actual, p_expected)) $$;
-- The period as both paths compute it: business_report's last 7 days, and the same days as a half-open range.
create temp table per as select (date_trunc('day', now() at time zone 'Europe/Tirane') - interval '6 days') at time zone 'Europe/Tirane' as from_at,
  (date_trunc('day', now() at time zone 'Europe/Tirane') + interval '1 day') at time zone 'Europe/Tirane' as to_at;
create function pg_temp.report(p_metric text) returns numeric language sql as $$
  select sum((e.dd->>p_metric)::numeric) from (select jsonb_array_elements(public.business_report((select id from d), 7)->'days') as dd offset 7) e $$;
create function pg_temp.an(p_metric text, p_filters jsonb default '{}') returns jsonb language sql as $$
  select public.assistant_analytics((select id from d), p_metric, (select from_at from per), (select to_at from per), 'Europe/Tirane', null, p_filters, null, 10) $$;
create function pg_temp.value_of(p jsonb, p_currency text) returns numeric language sql as $$
  select (t->>'value')::numeric from jsonb_array_elements(p->'totals') t where t->>'currency' is not distinct from p_currency $$;

-- 1. Same metric, same number: inbound messages, new customers and bookings made are defined alike in both.
select pg_temp.check('inbound messages: report = analytics', pg_temp.report('inbound'), (pg_temp.an('messages.inbound')->'totals'->0->>'value')::numeric);
select pg_temp.check('new customers: report = analytics', pg_temp.report('customers'), (pg_temp.an('customers.new')->'totals'->0->>'value')::numeric);
select pg_temp.check('bookings made: report = analytics', pg_temp.report('bookings'), (pg_temp.an('bookings.created')->'totals'->0->>'value')::numeric);

-- 2. Orders placed, the shared definition (20261220120000): Raportet, the Assistant's order chart and composed report
-- (business_report.placedOrders), the briefing (confirmed + submitted) and Home (assistant_analytics orders.value) give
-- the same number as analytics orders.count; the other categories are reported apart, never added.
select pg_temp.check('report placedOrders = analytics orders placed', pg_temp.report('placedOrders'), (pg_temp.an('orders.count')->'totals'->0->>'n')::numeric);
select pg_temp.check('report awaiting reconciliation = analytics pending', pg_temp.report('ordersAwaitingReconciliation'),
  (select coalesce(sum((p->>'n')::numeric), 0) from jsonb_array_elements(pg_temp.an('orders.count')->'pending') p));
select pg_temp.check('report not placed = analytics draft + failed', pg_temp.report('ordersNotPlaced'),
  (select (r->'excluded'->>'draft')::numeric + (r->'excluded'->>'failed')::numeric from (select pg_temp.an('orders.count') r) x));
select pg_temp.check('the three categories add up to every record created (orders, the old meaning, kept)', pg_temp.report('orders'),
  pg_temp.report('placedOrders') + pg_temp.report('ordersAwaitingReconciliation') + pg_temp.report('ordersNotPlaced'));
select pg_temp.check('orders placed by hand: 5 (confirmed 3, submitted 2)', (pg_temp.an('orders.count')->'totals'->0->>'n')::numeric, 5);
select pg_temp.check('report orders by hand: 8 (every status)', pg_temp.report('orders'), 8);
select pg_temp.check('briefing count (confirmed + submitted in the period) = report placedOrders',
  (select count(*) from public.orders o, per where o.business_id = (select id from d) and o.created_at >= per.from_at and o.created_at < now() and o.status in ('confirmed','submitted')), pg_temp.report('placedOrders'));
-- 3. Home reads orders.value: its count is the orders with a total plus those without (ordersWithoutValue).
select pg_temp.check('Home count from orders.value = orders placed', (select (select coalesce(sum((t->>'n')::numeric), 0) from jsonb_array_elements(r->'totals') t) + coalesce((r->'gaps'->>'ordersWithoutValue')::numeric, 0)
  from (select pg_temp.an('orders.value') r) x), (pg_temp.an('orders.count')->'totals'->0->>'n')::numeric);
select pg_temp.check('Home ALL value = placed ALL value (awaiting reconciliation apart)', pg_temp.value_of(pg_temp.an('orders.value'), 'ALL'),
  (select sum(total_amount) from public.orders o, per where o.business_id = (select id from d) and o.created_at >= per.from_at and o.status in ('confirmed','submitted') and currency = 'ALL'));
select pg_temp.check('Home EUR value = placed EUR value (failed apart)', pg_temp.value_of(pg_temp.an('orders.value'), 'EUR'),
  (select sum(total_amount) from public.orders o, per where o.business_id = (select id from d) and o.created_at >= per.from_at and o.status in ('confirmed','submitted') and currency = 'EUR'));
-- 4. Within analytics: the ungrouped total, the groups by day, by status and by currency all add up to the same orders.
select pg_temp.check('by day adds up to the total', (select sum((g->>'value')::numeric) from jsonb_array_elements(public.assistant_analytics((select id from d), 'orders.count', (select from_at from per), (select to_at from per), 'Europe/Tirane', 'day', '{}', null, 10)->'groups') g), 5);
select pg_temp.check('by status adds up to the total', (select sum((g->>'value')::numeric) from jsonb_array_elements(public.assistant_analytics((select id from d), 'orders.count', (select from_at from per), (select to_at from per), 'Europe/Tirane', 'status', '{}', null, 10)->'groups') g), 5);
select pg_temp.check('by currency adds up to the total', (select sum((g->>'value')::numeric) from jsonb_array_elements(public.assistant_analytics((select id from d), 'orders.count', (select from_at from per), (select to_at from per), 'Europe/Tirane', 'currency', '{}', null, 10)->'groups') g), 5);
select pg_temp.check('ALL value by day adds up to the ALL total', (select sum((g->>'value')::numeric) from jsonb_array_elements(public.assistant_analytics((select id from d), 'orders.value', (select from_at from per), (select to_at from per), 'Europe/Tirane', 'day', '{}', null, 10)->'groups') g where g->>'currency' = 'ALL'),
  pg_temp.value_of(pg_temp.an('orders.value'), 'ALL'));
select pg_temp.check('status filter equals its group', (pg_temp.an('orders.count', '{"status":"submitted"}')->'totals'->0->>'n')::numeric,
  (select (g->>'value')::numeric from jsonb_array_elements(public.assistant_analytics((select id from d), 'orders.count', (select from_at from per), (select to_at from per), 'Europe/Tirane', 'status', '{}', null, 10)->'groups') g where g->>'key' = 'submitted'));

do $$ declare bad int; total int; r record;
begin
  for r in select name, detail from results where not ok order by name loop raise notice 'FAIL %: %', r.name, r.detail; end loop;
  select count(*) filter (where not ok), count(*) into bad, total from results;
  raise notice 'order metrics consistency: % of % checks passed', total - bad, total;
  if bad > 0 then raise exception 'order metrics consistency: % checks failed', bad; end if; end $$;
rollback;
