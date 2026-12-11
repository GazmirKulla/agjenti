-- Correction of the order amounts left in an old currency by the website's currency switch (P0, audit §19.19).
-- Requires 20261219120000_order_line_currency.sql. NOT a migration: run only with separate approval, after it.
-- No amount is converted, invented or deleted without a copy: every value changed is first copied to
-- public.backfill_20261219_order_amounts, from which the rollback at the bottom restores it.
--
-- Part 1 (provenance, no amount changes): order_items.unit_currency for lines written before the migration.
--   * An order the website never switched to another currency: its lines are in the order's currency.
--   * An order the website switched, with no line change recorded at or after the first switch: its lines were priced
--     before it, in the currency the switch started from (order_changes.before.currency).
--   * Anything else (lines rewritten at or after a switch, possibly with the website's own prices): left null; the
--     analytics treat it as not in the order's currency (linesInAnotherCurrency), as they do now.
-- Part 2 (amounts): on a switched order, items_amount, discount_amount and fulfillment_fee recorded before the first
--   switch and not given again by the website after it are set to null (unknown in the new currency).
--   The line unit prices are kept (Part 1 records their real currency; displays and analytics no longer read them as
--   the order's).
-- Dry run (read-only): the two selects marked DRY RUN.
begin;
set local lock_timeout = '5s';

create table if not exists public.backfill_20261219_order_amounts (
  kind text not null check (kind in ('line', 'order')), id uuid not null, order_id uuid not null,
  unit_currency text, items_amount numeric, discount_amount numeric, fulfillment_fee numeric,
  recorded_at timestamptz not null default now(), primary key (kind, id));
alter table public.backfill_20261219_order_amounts enable row level security;
revoke all on public.backfill_20261219_order_amounts from public, anon, authenticated;

create temporary table switched on commit drop as
  select ch.order_id, min(ch.created_at) as first_switch,
    (array_agg(ch.before->>'currency' order by ch.created_at))[1] as from_currency
  from public.order_changes ch
  where ch.source = 'website' and ch.status = 'accepted' and ch.changes ? 'currency'
    and (ch.changes->>'currency') is distinct from (ch.before->>'currency')
  group by ch.order_id;

-- DRY RUN 1: the lines Part 1 would record, by rule.
-- select case when s.order_id is null then 'order_currency' else 'before_switch' end as rule, count(*)
--   from public.order_items i join public.orders o on o.id = i.order_id left join switched s on s.order_id = o.id
--   where i.unit_amount is not null and i.unit_currency is null
--     and (s.order_id is null or not exists (select 1 from public.order_changes c where c.order_id = o.id and c.status = 'accepted'
--       and c.changes ? 'lines' and c.created_at >= s.first_switch))
--   group by 1;

with target as (
  select i.id, i.order_id, coalesce(s.from_currency, o.currency) as currency
  from public.order_items i join public.orders o on o.id = i.order_id left join switched s on s.order_id = o.id
  where i.unit_amount is not null and i.unit_currency is null
    and (s.order_id is null or (s.from_currency ~ '^[A-Z]{3}$' and not exists (select 1 from public.order_changes c where c.order_id = o.id
      and c.status = 'accepted' and c.changes ? 'lines' and c.created_at >= s.first_switch)))
), saved as (
  insert into public.backfill_20261219_order_amounts(kind, id, order_id, unit_currency)
  select 'line', id, order_id, null from target on conflict do nothing returning id
)
update public.order_items i set unit_currency = t.currency from target t where i.id = t.id and i.id in (select id from saved);

-- DRY RUN 2: the orders Part 2 would change.
-- select o.order_number, o.currency, o.items_amount, o.discount_amount, o.fulfillment_fee from public.orders o join switched s on s.order_id = o.id
--   where (o.items_amount is not null or o.discount_amount is not null or o.fulfillment_fee is not null)
--     and not exists (select 1 from public.order_changes c where c.order_id = o.id and c.status = 'accepted' and c.created_at > s.first_switch
--       and (c.changes ? 'itemsAmount' or c.changes ? 'discount'));

with target as (
  select o.id from public.orders o join switched s on s.order_id = o.id
  where (o.items_amount is not null or o.discount_amount is not null or o.fulfillment_fee is not null)
    and not exists (select 1 from public.order_changes c where c.order_id = o.id and c.status = 'accepted' and c.created_at > s.first_switch
      and (c.changes ? 'itemsAmount' or c.changes ? 'discount'))
), saved as (
  insert into public.backfill_20261219_order_amounts(kind, id, order_id, items_amount, discount_amount, fulfillment_fee)
  select 'order', o.id, o.id, o.items_amount, o.discount_amount, o.fulfillment_fee from public.orders o where o.id in (select id from target)
  on conflict do nothing returning id
)
update public.orders o set items_amount = null, discount_amount = null, fulfillment_fee = null where o.id in (select id from saved);

commit;

-- ROLLBACK (restores every value from the copy, then drops it):
-- begin;
-- update public.order_items i set unit_currency = null from public.backfill_20261219_order_amounts b where b.kind = 'line' and b.id = i.id;
-- update public.orders o set items_amount = b.items_amount, discount_amount = b.discount_amount, fulfillment_fee = b.fulfillment_fee
--   from public.backfill_20261219_order_amounts b where b.kind = 'order' and b.id = o.id;
-- drop table public.backfill_20261219_order_amounts;
-- commit;
