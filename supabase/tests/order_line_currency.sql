-- P0 monetary integrity (20261219120000_order_line_currency.sql): which order-line amounts are in the order's currency,
-- what the website's currency switch keeps, and what the analytics count. Run only in an isolated test database after
-- the migrations (the real-schema container of supabase/tests/real-schema); everything is rolled back.
-- Hand-computed expectations: no exchange rate exists anywhere, so no number here is converted.
begin;
set local timezone = 'UTC';
create temp table ids as select gen_random_uuid() a, gen_random_uuid() b, gen_random_uuid() p1, gen_random_uuid() p2, gen_random_uuid() p3, gen_random_uuid() pb;
create temp table results(name text, ok boolean, detail text);
create function pg_temp.check(p_name text, p_actual jsonb, p_expected jsonb) returns void language plpgsql as $$
begin insert into results values (p_name, p_actual is not distinct from p_expected, format('actual %s expected %s', p_actual, p_expected)); end $$;
create function pg_temp.q(p_business uuid, p_metric text, p_group text default null, p_filters jsonb default '{}') returns jsonb language sql as $$
  select public.assistant_analytics(p_business, p_metric, '2026-12-01T00:00:00+01', '2027-01-01T00:00:00+01', 'Europe/Tirane', p_group, p_filters, case when p_group is null or p_group in ('day','week','month') then null else 'value_desc' end, 20) $$;
-- The value per product and currency of a result's groups, as [label, currency, value].
create function pg_temp.byproduct(r jsonb) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_array(g->>'label', g->>'currency', (g->>'value')::numeric) order by g->>'currency', g->>'label'), '[]') from jsonb_array_elements(r->'groups') g $$;
create function pg_temp.fails(p_name text, p_sql text, p_code text) returns void language plpgsql as $$
begin
  begin execute p_sql; insert into results values (p_name, false, 'no error, expected ' || p_code);
  exception when others then insert into results values (p_name, sqlerrm = p_code, sqlerrm); end;
end $$;

-- Fixtures go in with the tables' other triggers off (numbering, stock, module guards are not under test); each
-- line's unit_currency is then what the database would have recorded (section 1 proves the trigger itself).
set local session_replication_role = replica;
insert into public.businesses(id, name, slug, timezone, created_at) select a, 'A', 'p0-a', 'Europe/Tirane', '2025-01-01T00:00:00Z'::timestamptz from ids
  union all select b, 'B', 'p0-b', 'Europe/Tirane', '2025-01-01T00:00:00Z'::timestamptz from ids;
-- Catalog: P1 in ALL (2200, also 25 EUR as the business's own price), P2 in EUR, P3 in ALL. Prices change later (section 6).
insert into public.products(id, business_id, name, price_amount, currency) select p1, a, 'Puzzle', 2200, 'ALL' from ids
  union all select p2, a, 'Filxhan', 15, 'EUR' from ids union all select p3, a, 'Kuti', 1000, 'ALL' from ids
  union all select pb, b, 'Tjetër', 100, 'ALL' from ids;

create temp table o(n int, business text, currency text, total numeric, items numeric, fee numeric, discount numeric, at timestamptz, ext boolean);
insert into o values
  (1, 'a', 'ALL', 2000, null, null, null, '2026-12-02T10:00:00Z', false),   -- ALL catalog, ALL order: P1 x2 @1000 (price at the time)
  (2, 'a', 'EUR', 25, 2200, null, null, '2026-12-03T10:00:00Z', true),      -- legacy: website switched ALL -> EUR, line kept 2200 (no unit_currency)
  (3, 'a', 'ALL', 2500, 2200, 300, null, '2026-12-04T10:00:00Z', true),     -- switched in section 2 by the new apply_website_order, no lines given
  (4, 'a', 'ALL', 2500, 2200, 300, null, '2026-12-05T10:00:00Z', true),     -- switched in section 2 with the website's own line price (20 EUR)
  (5, 'a', 'EUR', 30, null, null, null, '2026-12-06T10:00:00Z', false),     -- EUR order of an EUR product: P2 x2 @15
  (6, 'a', 'ALL', 2800, 3000, 300, 500, '2026-12-07T10:00:00Z', false),     -- discount and delivery: P3 x3 @1000, items 3000 + 300 - 500
  (7, 'a', 'EUR', 40, null, null, null, '2026-12-08T10:00:00Z', false),     -- owner's own change re-priced it in EUR (order_changes without before.currency)
  (8, 'a', 'ALL', 1100, null, null, null, '2026-12-09T10:00:00Z', true),    -- website changed the lines, not the currency: kept
  (9, 'a', 'EUR', 50, null, null, null, '2026-12-09T11:00:00Z', false),     -- a line recorded in ALL on an EUR order (unit_currency says so)
  (20, 'b', 'ALL', 900, null, null, null, '2026-12-05T10:00:00Z', false);   -- business B, with A's product id on its line
create temp table oid as select n, gen_random_uuid() id from o;
insert into public.orders(id, business_id, status, currency, total_amount, items_amount, fulfillment_fee, discount_amount, created_at, order_number,
  external_system, external_order_id, updated_at, payload)
select oid.id, case o.business when 'a' then ids.a else ids.b end, 'confirmed', o.currency, o.total, o.items, o.fee, o.discount, o.at, 1000 + o.n,
  case when o.ext then 'external' end, case when o.ext then 'w' || o.n end, '2026-12-10T00:00:00Z',
  jsonb_build_object('lines', jsonb_build_array(jsonb_build_object('product_id', ids.p1, 'quantity', 1, 'unit', 2200, 'line_total', 2200)))
from o join oid using (n), ids;
insert into public.order_items(order_id, product_id, quantity, unit_amount, unit_currency, position)
select (select id from oid where n = l.n), case l.p when 'p1' then ids.p1 when 'p2' then ids.p2 when 'p3' then ids.p3 end, l.q, l.u, l.c, 1
from (values (1, 'p1', 2, 1000, 'ALL'), (2, 'p1', 1, 2200, null), (3, 'p1', 1, 2200, 'ALL'), (4, 'p1', 1, 2200, 'ALL'), (5, 'p2', 2, 15, 'EUR'),
  (6, 'p3', 3, 1000, 'ALL'), (7, 'p2', 1, 40, null), (8, 'p3', 1, 1100, null), (9, 'p3', 1, 5000, 'ALL'), (20, 'p1', 4, 100, 'ALL')) l(n, p, q, u, c), ids;
insert into public.order_changes(business_id, order_id, change_id, source, external, before, changes, status, created_at)
select ids.a, (select id from oid where n = 2), gen_random_uuid(), 'website', true, '{"currency": "ALL", "total": 2200}'::jsonb, '{"currency": "EUR", "total": 25}'::jsonb, 'accepted', '2026-12-03T12:00:00Z'::timestamptz from ids
union all select ids.a, (select id from oid where n = 7), gen_random_uuid(), 'owner', false, '{"customer": {}, "note": null}', '{"lines": [], "currency": "EUR", "total": 40}', 'accepted', '2026-12-08T12:00:00Z'::timestamptz from ids
union all select ids.a, (select id from oid where n = 8), gen_random_uuid(), 'website', true, '{"currency": "ALL"}', '{"lines": []}', 'accepted', '2026-12-09T12:00:00Z'::timestamptz from ids;
set local session_replication_role = origin;

-- 1. The trigger: the order's currency when the amount is written, whatever the writer says; none without an amount.
set local session_replication_role = replica;
insert into public.order_items(order_id, product_id, quantity, unit_amount, unit_currency, position) select (select id from oid where n = 20), pb, 1, 7, 'EUR', 2 from ids;
set local session_replication_role = origin;
select pg_temp.check('trigger off: the fixture keeps what it was given', (select to_jsonb(unit_currency) from public.order_items where order_id = (select id from oid where n = 20) and position = 2), '"EUR"');
update public.order_items set unit_amount = 8 where order_id = (select id from oid where n = 20) and position = 2;
select pg_temp.check('trigger: a written amount takes the order''s currency', (select to_jsonb(unit_currency) from public.order_items where order_id = (select id from oid where n = 20) and position = 2), '"ALL"');
update public.order_items set unit_amount = null where order_id = (select id from oid where n = 20) and position = 2;
select pg_temp.check('trigger: a cleared amount has no currency', (select coalesce(to_jsonb(unit_currency), 'null') from public.order_items where order_id = (select id from oid where n = 20) and position = 2), 'null');
delete from public.order_items where order_id = (select id from oid where n = 20) and position = 2;

-- 2. apply_website_order (security definer: the caller's role does not change what it writes; section 8 checks who may call it).
select pg_temp.check('switch without lines: synced', to_jsonb(public.apply_website_order(ids.a, (select id from oid where n = 3), '2026-12-10T00:00:00Z', '2026-12-10T01:00:00Z',
  '{"currency": "ALL", "total": 2500}', '{"currency": "EUR", "total": 25}')), '"synced"') from ids;
select pg_temp.check('switch without lines: amounts in the old currency cleared, the new total kept',
  (select jsonb_build_object('currency', currency, 'total', total_amount, 'items', items_amount, 'fee', fulfillment_fee, 'discount', discount_amount) from public.orders where id = (select id from oid where n = 3)),
  '{"currency": "EUR", "total": 25, "items": null, "fee": null, "discount": null}');
select pg_temp.check('switch without lines: the line keeps product and quantity, not the old price',
  (select jsonb_build_object('q', quantity, 'unit', unit_amount, 'cur', unit_currency, 'product', product_id = ids.p1) from public.order_items where order_id = (select id from oid where n = 3)),
  '{"q": 1, "unit": null, "cur": null, "product": true}') from ids;
select pg_temp.check('switch without lines: the payload snapshot loses the old price', (select payload->'lines'->0->'unit' from public.orders where id = (select id from oid where n = 3)), 'null');
select pg_temp.check('switch without lines: the values before stay on record',
  (select before from public.order_changes where order_id = (select id from oid where n = 3) and source = 'website'), '{"currency": "ALL", "total": 2500}');
select pg_temp.check('switch with the website''s line price: synced', to_jsonb(public.apply_website_order(ids.a, (select id from oid where n = 4), '2026-12-10T00:00:00Z', '2026-12-10T01:00:00Z',
  '{"currency": "ALL"}', jsonb_build_object('currency', 'EUR', 'total', 23, 'itemsAmount', 20, 'lines', jsonb_build_array(jsonb_build_object('product_id', ids.p1, 'quantity', 1, 'unit', 20))))), '"synced"') from ids;
select pg_temp.check('switch with the website''s line price: recorded in EUR',
  (select jsonb_build_object('unit', unit_amount, 'cur', unit_currency) from public.order_items where order_id = (select id from oid where n = 4)), '{"unit": 20, "cur": "EUR"}');
select pg_temp.check('switch with a subtotal: the website''s subtotal kept, the old fee cleared',
  (select jsonb_build_object('total', total_amount, 'items', items_amount, 'fee', fulfillment_fee) from public.orders where id = (select id from oid where n = 4)), '{"total": 23, "items": 20, "fee": null}');
select pg_temp.check('same currency: nothing cleared', to_jsonb(public.apply_website_order(ids.a, (select id from oid where n = 8), '2026-12-10T00:00:00Z', '2026-12-10T01:00:00Z',
  '{"note": null, "currency": "ALL"}', '{"note": "x"}')), '"synced"') from ids;
select pg_temp.check('same currency: line price and total kept',
  (select jsonb_build_object('total', o.total_amount, 'unit', i.unit_amount, 'cur', i.unit_currency) from public.orders o join public.order_items i on i.order_id = o.id where o.id = (select id from oid where n = 8)),
  '{"total": 1100, "unit": 1100, "cur": null}');

-- 3. Product values: only lines in their order's currency, per currency, never converted or added across currencies.
-- ALL: P1 2000 (order 1), P3 3000 (order 6) + 1100 (order 8: lines changed, not the currency). EUR: P1 20 (order 4), P2 30 (5) + 40 (7).
-- Left out: order 2 (legacy line in ALL on an EUR order), 3 (price cleared), 9 (line recorded in ALL on an EUR order).
select pg_temp.check('items.value by product: per currency, lines in another currency left out', pg_temp.byproduct(pg_temp.q(ids.a, 'items.value', 'product')),
  '[["Kuti", "ALL", 4100], ["Puzzle", "ALL", 2000], ["Filxhan", "EUR", 70], ["Puzzle", "EUR", 20]]') from ids;
select pg_temp.check('items.value totals: ALL and EUR apart', (select jsonb_agg(jsonb_build_array(t->>'currency', (t->>'value')::numeric) order by t->>'currency')
  from jsonb_array_elements(pg_temp.q(ids.a, 'items.value')->'totals') t), '[["ALL", 6100], ["EUR", 90]]') from ids;
select pg_temp.check('items.value gaps: a cleared price and two lines in another currency', pg_temp.q(ids.a, 'items.value')->'gaps',
  '{"ordersWithoutLines": 0, "linesWithoutPrice": 1, "linesInAnotherCurrency": 2, "unlinkedLines": 0}') from ids;
select pg_temp.check('the 26,925-style error is gone: no EUR product value above the EUR orders'' totals',
  to_jsonb((select sum((t->>'value')::numeric) from jsonb_array_elements(pg_temp.q(ids.a, 'items.value')->'totals') t where t->>'currency' = 'EUR')
    <= (select sum(total_amount) from public.orders where business_id = ids.a and currency = 'EUR')), 'true') from ids;

-- 4. Quantities stay whole whatever the amounts: every line of a counted order.
select pg_temp.check('items.units by product: amounts unknown or not', pg_temp.byproduct(pg_temp.q(ids.a, 'items.units', 'product')),
  '[["Filxhan", null, 3], ["Kuti", null, 5], ["Puzzle", null, 5]]') from ids;
select pg_temp.check('items.units has no money gaps', pg_temp.q(ids.a, 'items.units')->'gaps', '{"ordersWithoutLines": 0, "unlinkedLines": 0}') from ids;

-- 5. Order values: the orders' own totals (after discount, with delivery), per currency; order 3's new total included.
select pg_temp.check('orders.value per currency', (select jsonb_agg(jsonb_build_array(t->>'currency', (t->>'value')::numeric) order by t->>'currency')
  from jsonb_array_elements(pg_temp.q(ids.a, 'orders.value')->'totals') t), '[["ALL", 5900], ["EUR", 193]]') from ids;
select pg_temp.check('discount and delivery: the line value is before both, the order value after; nothing is allocated',
  jsonb_build_array((select (g->>'value')::numeric from jsonb_array_elements(pg_temp.q(ids.a, 'items.value', 'product', jsonb_build_object('product_id', ids.p3, 'currency', 'ALL'))->'groups') g),
    (select total_amount from public.orders where id = (select id from oid where n = 6))), '[4100, 2800]') from ids;

-- 6. Historical prices: the line's own amount, not today's catalog price.
update public.products set price_amount = 9999 where id = (select p1 from ids);
select pg_temp.check('a catalog price change does not move past values', pg_temp.byproduct(pg_temp.q(ids.a, 'items.value', 'product', jsonb_build_object('product_id', ids.p1))),
  '[["Puzzle", "ALL", 2000], ["Puzzle", "EUR", 20]]') from ids;

-- 7. Tenant isolation: B's line with A's product id never reaches A; A's product filter is refused for B.
select pg_temp.check('B''s rows are not A''s', to_jsonb((pg_temp.q(ids.b, 'items.value', 'product')->'totals'->0->>'value')::numeric), '400') from ids;
select pg_temp.fails('A''s product id as a filter for B', format('select pg_temp.q(%L, %L, null, %L)', (select b from ids), 'items.value', jsonb_build_object('product_id', (select p1 from ids))), 'analytics_filter_not_found');
select pg_temp.check('A''s result unchanged by B', to_jsonb((select count(*) from jsonb_array_elements(pg_temp.q(ids.a, 'items.units', 'product')->'groups'))), '3') from ids;

-- 8. Who may run what: the analytics and the website change are service_role only.
select pg_temp.check('authenticated cannot run apply_website_order', to_jsonb(has_function_privilege('authenticated', 'public.apply_website_order(uuid,uuid,timestamptz,timestamptz,jsonb,jsonb)', 'execute')), 'false');
select pg_temp.check('authenticated cannot run the trigger function', to_jsonb(has_function_privilege('authenticated', 'public.order_item_unit_currency()', 'execute')), 'false');
select pg_temp.check('service_role runs the analytics', to_jsonb(has_function_privilege('service_role', 'public.assistant_analytics(uuid,text,timestamptz,timestamptz,text,text,jsonb,text,integer)', 'execute')), 'true');

do $$ declare total int; bad int; r record;
begin
  select count(*), count(*) filter (where not ok) into total, bad from results;
  for r in select name, detail from results where not ok order by name loop raise notice 'FAIL %: %', r.name, r.detail; end loop;
  raise notice 'order_line_currency: % of % checks passed', total - bad, total;
end $$;
rollback;
