-- P0 monetary integrity (docs/research/assistant-generative-ui-audit.md §19.19).
--
-- Root cause: an order created in Agjenti is priced from the catalog in the product's currency (ALL) and sent to the
-- business website, which may price it again in another currency (EUR). Keeping the website's order
-- (apply_website_order) switched orders.currency and total_amount to the website's, but kept the order lines' unit
-- prices (and items_amount, discount, delivery fee) written in the old currency. A 25 EUR order then held a 2200 line,
-- read as 2200 EUR by product rankings. Order totals were right; line values were not in the order's currency.
--
-- 1. order_items.unit_currency: the currency of unit_amount, set by the database when the amount is written (the
--    order's currency at that moment). Every writer prices lines in the order's currency and writes the order first
--    (create_manual_order_lines, submit_process_order, finish_order_change, apply_website_order), so the value is
--    authoritative from now on. Lines written before this migration keep null: their currency is derived by readers
--    from the recorded history (an accepted website change that switched the currency makes it unknown).
--    Existing rows are not changed here (a separate, approved data correction may record it; see
--    supabase/data-corrections/20261219_order_line_currency.sql).
-- 2. apply_website_order: when the website changes the order's currency, every amount the website does not give in
--    the new currency is cleared instead of kept: line unit prices (and the payload's line snapshot), items_amount,
--    discount_amount, fulfillment_fee and, without a new total, total_amount. Nothing is converted. The values before
--    stay in order_changes.before.
-- 3. assistant_analytics (items.value): a line's value counts only when its amount is in the order's currency
--    (unit_currency equal to it, or, for an older line, no recorded currency switch); otherwise it is reported as
--    linesInAnotherCurrency and left out. Units (items.units) are unaffected.
--
-- Rollback: restore apply_website_order from 20261207160000_website_order_sync.sql and assistant_analytics from
-- 20261218120000_assistant_analytics.sql (both bodies unchanged in production), drop trigger order_items_unit_currency
-- and function order_item_unit_currency(), drop column order_items.unit_currency. Amounts already cleared by the new
-- apply_website_order are in order_changes.before.
begin;
set local lock_timeout = '5s';

alter table public.order_items add column if not exists unit_currency text;
alter table public.order_items drop constraint if exists order_items_unit_currency_code;
alter table public.order_items add constraint order_items_unit_currency_code check (unit_currency is null or unit_currency ~ '^[A-Z]{3}$');

-- The order's currency when the amount is written; an amount cleared has no currency. Definer: the writers include
-- service_role and definer functions; the read is one row by id.
create or replace function public.order_item_unit_currency() returns trigger language plpgsql security definer
set search_path = pg_catalog, pg_temp as $$
begin
  new.unit_currency := case when new.unit_amount is null then null
    else (select o.currency from public.orders o where o.id = new.order_id) end;
  return new;
end $$;
revoke all on function public.order_item_unit_currency() from public, anon, authenticated;
drop trigger if exists order_items_unit_currency on public.order_items;
create trigger order_items_unit_currency before insert or update of unit_amount, order_id on public.order_items
  for each row execute function public.order_item_unit_currency();

create or replace function public.apply_website_order(p_business uuid, p_order uuid, p_seen timestamptz, p_version timestamptz,
  p_before jsonb, p_changes jsonb)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare o orders; v_switch boolean;
begin
 if p_version is null or jsonb_typeof(p_changes) is distinct from 'object' or jsonb_typeof(p_before) is distinct from 'object'
   or exists(select 1 from jsonb_object_keys(p_changes) k where k not in ('customer','note','lines','total','itemsAmount','discount','currency'))
   then raise exception 'invalid_change'; end if;
 select * into o from orders where id=p_order and business_id=p_business and external_system='external' for update;
 if not found then return 'unknown_order'; end if;
 -- Someone changed the order after the server read it: the next read computes it again.
 if o.updated_at is distinct from p_seen then return 'moved'; end if;
 if o.external_updated_at is not null and o.external_updated_at >= p_version then return 'stale'; end if;
 -- Agjenti's own change is waiting for the website's answer: it settles first.
 if exists(select 1 from order_changes where order_id=o.id and status in ('pending','uncertain')) then return 'busy'; end if;
 if p_changes = '{}'::jsonb then
  update orders set external_updated_at=p_version where id=o.id;
  return 'unchanged';
 end if;
 -- The website prices the order in another currency: an amount it does not give in that currency is unknown, not kept.
 v_switch := p_changes ? 'currency' and (p_changes->>'currency') is distinct from o.currency;
 update orders set
  -- The payload keeps the delivery, the note and the lines' snapshot, as for Agjenti's own changes.
  payload = case when v_switch and not p_changes ? 'lines' and jsonb_typeof(o.payload->'lines') = 'array'
    then jsonb_set(order_change_apply(o.payload, p_changes - 'total' - 'itemsAmount' - 'discount' - 'currency'), '{lines}',
      (select coalesce(jsonb_agg(l || '{"unit": null, "line_total": null}'::jsonb order by n), '[]'::jsonb)
       from jsonb_array_elements(o.payload->'lines') with ordinality t(l, n)))
    else order_change_apply(o.payload, p_changes - 'total' - 'itemsAmount' - 'discount' - 'currency') end,
  total_amount = case when p_changes ? 'total' then (p_changes->>'total')::numeric when v_switch then null else o.total_amount end,
  items_amount = case when p_changes ? 'itemsAmount' then (p_changes->>'itemsAmount')::numeric when v_switch then null else o.items_amount end,
  discount_amount = case when p_changes ? 'discount' then nullif((p_changes->>'discount')::numeric, 0) when v_switch then null else o.discount_amount end,
  fulfillment_fee = case when v_switch then null else o.fulfillment_fee end,
  currency = case when p_changes ? 'currency' then p_changes->>'currency' else o.currency end,
  external_updated_at = p_version,
  updated_at = now()
 where id=o.id;
 if p_changes ? 'lines' then
  delete from order_items where order_id=o.id;
  insert into order_items(order_id, product_id, variant_id, quantity, options, unit_amount, position)
   select o.id, nullif(l->>'product_id','')::uuid, nullif(l->>'variant_id','')::uuid, (l->>'quantity')::numeric,
    coalesce(l->'options','{}'::jsonb), nullif(l->>'unit','')::numeric, n::integer
   from jsonb_array_elements(p_changes->'lines') with ordinality t(l,n);
 elsif v_switch then
  update order_items set unit_amount = null where order_id = o.id and unit_amount is not null;
 end if;
 insert into order_changes(business_id, order_id, change_id, source, external, before, changes, status)
  values (p_business, o.id, gen_random_uuid(), 'website', true, p_before, p_changes, 'accepted');
 return 'synced';
end $$;
revoke all on function public.apply_website_order(uuid, uuid, timestamptz, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.apply_website_order(uuid, uuid, timestamptz, timestamptz, jsonb, jsonb) to service_role;

-- p_from/p_to: the resolved half-open period. Rows are counted up to the earlier of p_to and now() (a period in progress),
-- except appointments (bookings.scheduled), which may lie ahead. p_timezone must equal the business's time zone: it is the
-- zone the server resolved the period in, and a changed zone is refused instead of bucketing days in another one.
-- p_group: one dimension or null. p_filters: {key: value} with keys from the list below. p_sort: value_desc, value_asc or
-- null (time buckets in order). p_limit: ranked groups per currency (1-20); one more is returned to show a tie at the cut.
create or replace function public.assistant_analytics(p_business uuid, p_metric text, p_from timestamptz, p_to timestamptz,
  p_timezone text, p_group text, p_filters jsonb, p_sort text, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_tz text; v_since timestamptz; v_until timestamptz; v_result jsonb;
  v_status text := p_filters->>'status'; v_channel text := p_filters->>'channel'; v_currency text := p_filters->>'currency';
  v_qstatus text := p_filters->>'question_status'; v_bstatus text := p_filters->>'booking_status';
  v_product uuid; v_customer uuid; v_key text;
  v_time boolean := coalesce(p_group in ('day', 'week', 'month'), false);
  -- The bucket unit; a constant for other groupings, so date_trunc never receives a dimension name.
  v_unit text := case when p_group in ('day', 'week', 'month') then p_group else 'day' end;
  v_orders boolean := p_metric in ('orders.count', 'orders.value', 'orders.average', 'items.units', 'items.value', 'customers.ordering');
  v_money boolean := p_metric in ('orders.value', 'orders.average', 'items.value');
begin
  if p_metric is null or p_metric not in ('orders.count', 'orders.value', 'orders.average', 'items.units', 'items.value', 'customers.new',
      'customers.ordering', 'messages.inbound', 'questions.asked', 'bookings.created', 'bookings.scheduled') then raise exception 'analytics_unknown_metric'; end if;
  if p_group is not null and p_group not in ('day', 'week', 'month', 'status', 'product', 'customer', 'channel', 'currency', 'customer_kind',
      'question_status', 'booking_status') then raise exception 'analytics_invalid_group'; end if;
  if p_sort is not null and p_sort not in ('value_desc', 'value_asc') then raise exception 'analytics_invalid_sort'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 20 then raise exception 'analytics_invalid_limit'; end if;
  -- At most 366 days, with an hour either side for a daylight-saving change.
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '366 days 1 hour' then raise exception 'analytics_invalid_period'; end if;
  if p_filters is null or jsonb_typeof(p_filters) <> 'object' then raise exception 'analytics_invalid_filter'; end if;
  for v_key in select jsonb_object_keys(p_filters) loop
    if v_key not in ('status', 'product_id', 'customer_id', 'channel', 'currency', 'question_status', 'booking_status')
      or jsonb_typeof(p_filters->v_key) <> 'string' then raise exception 'analytics_invalid_filter'; end if;
  end loop;
  if v_status is not null and v_status not in ('confirmed', 'submitted', 'pending_reconciliation') then raise exception 'analytics_invalid_filter'; end if;
  if v_channel is not null and v_channel not in ('instagram', 'whatsapp', 'panel', 'none') then raise exception 'analytics_invalid_filter'; end if;
  if v_currency is not null and v_currency !~ '^[A-Z]{3}$' then raise exception 'analytics_invalid_filter'; end if;
  if v_qstatus is not null and v_qstatus not in ('open', 'answered', 'dismissed') then raise exception 'analytics_invalid_filter'; end if;
  if v_bstatus is not null and v_bstatus not in ('pending', 'confirmed', 'cancelled') then raise exception 'analytics_invalid_filter'; end if;
  begin
    v_product := (p_filters->>'product_id')::uuid; v_customer := (p_filters->>'customer_id')::uuid;
  exception when invalid_text_representation then raise exception 'analytics_invalid_filter'; end;

  select timezone, created_at into v_tz, v_since from public.businesses where id = p_business;
  if not found then raise exception 'analytics_unknown_business'; end if;
  if v_tz is distinct from p_timezone then raise exception 'analytics_timezone_changed'; end if;
  -- An id from another business reads as absent, the same as one that does not exist.
  if v_product is not null and not exists (select 1 from public.products where business_id = p_business and id = v_product) then raise exception 'analytics_filter_not_found'; end if;
  if v_customer is not null and not exists (select 1 from public.customers where business_id = p_business and id = v_customer) then raise exception 'analytics_filter_not_found'; end if;
  v_until := case when p_metric = 'bookings.scheduled' then p_to else least(p_to, now()) end;

  with
  -- Orders in the period that may be counted: placed (confirmed, submitted) and awaiting reconciliation, with the filters
  -- other than status. counted: part of the totals (all rows of the asked status when the query names one).
  ord as (
    select o.id, o.created_at as at, o.status, o.currency, o.total_amount, o.customer_id, coalesce(c.channel, 'none') as channel,
      case when v_status is not null then true else o.status <> 'pending_reconciliation' end as counted
    from public.orders o left join public.conversations c on c.business_id = o.business_id and c.id = o.conversation_id
    where v_orders and o.business_id = p_business and o.created_at >= p_from and o.created_at < v_until
      and o.status in ('confirmed', 'submitted', 'pending_reconciliation') and (v_status is null or o.status = v_status)
      and (v_customer is null or o.customer_id = v_customer) and (v_channel is null or coalesce(c.channel, 'none') = v_channel)
      and (v_currency is null or o.currency = v_currency)
  ),
  -- priced: the line's amount is in the order's currency. Its own currency when recorded (unit_currency, set when the
  -- amount was written); for a line written before that, none when the website switched the order's currency (the
  -- line kept a price in the old one). Never converted.
  lines as (
    select ord.at, ord.currency, ord.counted, i.product_id, p.name as product_name, i.quantity, i.unit_amount,
      i.unit_amount is not null and case when i.unit_currency is not null then i.unit_currency = ord.currency
        else not exists (select 1 from public.order_changes ch where ch.business_id = p_business and ch.order_id = ord.id
          and ch.source = 'website' and ch.status = 'accepted' and ch.changes ? 'currency'
          and (ch.changes->>'currency') is distinct from (ch.before->>'currency')) end as priced
    from ord join public.order_items i on i.order_id = ord.id
      left join public.products p on p.business_id = p_business and p.id = i.product_id
    where p_metric in ('items.units', 'items.value') and (v_product is null or i.product_id = v_product)
  ),
  -- One row per counted record: when, the value it adds, its currency (money only) and the dimensions it can be grouped by.
  facts as (
    select at, case when p_metric = 'orders.count' then 1::numeric else total_amount end as value,
      case when v_money or p_group = 'currency' then currency end as currency,
      status as k_status, null::uuid as k_entity, null::text as k_label, channel as k_channel, customer_id, null::text as k_kind
    from ord where counted and p_metric in ('orders.count', 'orders.value', 'orders.average') and (p_metric = 'orders.count' or total_amount is not null)
    union all
    select at, case when p_metric = 'items.units' then quantity else quantity * unit_amount end,
      case when p_metric = 'items.value' then currency end, null, case when product_name is null then null else product_id end, product_name, null, null, null
    from lines where counted and (p_metric = 'items.units' or priced)
    union all
    select first_at, 1, case when p_group = 'currency' then currency end, null, null, null, null, customer_id,
      case when exists (select 1 from public.orders e where e.business_id = p_business and e.customer_id = first.customer_id
        and e.status in ('confirmed', 'submitted') and e.created_at < p_from) then 'returning' else 'first_time' end
    from (select distinct on (customer_id) customer_id, at as first_at, currency from ord
      where counted and customer_id is not null and p_metric = 'customers.ordering' order by customer_id, at) first
    union all
    select created_at, 1, null, null, null, null, null, null, null from public.customers
    where p_metric = 'customers.new' and business_id = p_business and created_at >= p_from and created_at < v_until
    union all
    select m.created_at, 1, null, null, null, null, coalesce(c.channel, 'none'), null, null
    from public.messages m left join public.conversations c on c.business_id = m.business_id and c.id = m.conversation_id
    where p_metric = 'messages.inbound' and m.business_id = p_business and m.direction = 'inbound' and m.source = 'customer'
      and m.created_at >= p_from and m.created_at < v_until and (v_channel is null or coalesce(c.channel, 'none') = v_channel)
    union all
    select created_at, 1, null, status, null, null, null, null, null from public.knowledge_requests
    where p_metric = 'questions.asked' and business_id = p_business and created_at >= p_from and created_at < v_until and (v_qstatus is null or status = v_qstatus)
    union all
    select case when p_metric = 'bookings.created' then created_at else starts_at end, 1, null, status, null, null, null, null, null from public.bookings
    where p_metric in ('bookings.created', 'bookings.scheduled') and business_id = p_business and (v_bstatus is null or status = v_bstatus)
      and case when p_metric = 'bookings.created' then created_at >= p_from and created_at < v_until else starts_at >= p_from and starts_at < v_until end
  ),
  keyed as (
    select f.*, case p_group
        when 'day' then to_char(date_trunc('day', f.at at time zone v_tz), 'YYYY-MM-DD')
        when 'week' then to_char(date_trunc('week', f.at at time zone v_tz), 'YYYY-MM-DD')
        when 'month' then to_char(date_trunc('month', f.at at time zone v_tz), 'YYYY-MM-DD')
        when 'status' then f.k_status when 'question_status' then f.k_status when 'booking_status' then f.k_status
        when 'product' then coalesce(f.k_entity::text, 'unlinked')
        when 'customer' then coalesce(f.customer_id::text, 'none')
        when 'channel' then f.k_channel when 'currency' then f.currency when 'customer_kind' then f.k_kind end as k
    from facts f
  ),
  -- A value per group: added, or for the average the sum over the orders that state a total, rounded to cents.
  agg as (
    select k, currency, count(*) as n, sum(value) as total, max(k_label) as k_label,
      case when p_metric = 'orders.average' then round(sum(value) / count(*), 2) else sum(value) end as value
    from keyed group by k, currency
  ),
  totals as (
    select currency, count(*) as n, sum(value) as total,
      case when p_metric = 'orders.average' then round(sum(value) / count(*), 2) else sum(value) end as value
    from facts group by currency
  ),
  buckets as (
    select to_char(b, 'YYYY-MM-DD') as k, b as starts, b + ('1 ' || v_unit)::interval as ends
    from generate_series(date_trunc(v_unit, p_from at time zone v_tz), (p_to at time zone v_tz) - interval '1 microsecond', ('1 ' || v_unit)::interval) b
    where v_time
  ),
  series as (
    select b.k, cur.currency, coalesce(a.n, 0) as n, coalesce(a.total, 0) as total, a.value as raw, coalesce(a.value, case when p_metric = 'orders.average' then null else 0 end) as value,
      b.starts < (p_from at time zone v_tz) or b.ends > (p_to at time zone v_tz) as partial
    from buckets b cross join (select distinct currency from totals union select null where not v_money) cur
      left join agg a on a.k = b.k and a.currency is not distinct from cur.currency
    where not v_money or cur.currency is not null
  ),
  ranked as (
    select a.*, row_number() over (partition by a.currency order by
        case when p_sort = 'value_asc' then a.value end asc nulls last, a.value desc nulls last,
        lbl.label nulls last, a.k) as rn, lbl.label,
      count(*) over (partition by a.currency) as of_groups
    from agg a left join lateral (
      select case p_group
        when 'product' then a.k_label
        when 'customer' then (select coalesce(nullif(btrim(cu.display_name), ''), '@' || nullif(btrim(cu.username), '')) from public.customers cu
          where cu.business_id = p_business and cu.id = nullif(a.k, 'none')::uuid) end as label
    ) lbl on true
    where not v_time
  ),
  timed as (
    select s.*, row_number() over (partition by s.currency order by case when p_sort = 'value_asc' then s.value end asc nulls last,
      case when p_sort = 'value_desc' then s.value end desc nulls last, s.k) as rn, count(*) over (partition by s.currency) as of_groups
    from series s
  )
  select jsonb_build_object(
    'timezone', v_tz, 'businessSince', v_since, 'countedUntil', v_until, 'generatedAt', now(),
    'totals', coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'n', n, 'total', total, 'value', value) order by currency) from totals), '[]'),
    -- Orders awaiting reconciliation: never in the totals unless asked for by status.
    'pending', case when v_orders and v_status is null then coalesce((select jsonb_agg(jsonb_build_object('currency', currency, 'n', n, 'total', total) order by currency)
      from (select currency, count(*) as n, sum(total_amount) as total from ord where not counted group by currency) p), '[]') end,
    'excluded', case when v_orders then (select jsonb_build_object('draft', count(*) filter (where o.status = 'draft'), 'failed', count(*) filter (where o.status = 'failed'))
      from public.orders o left join public.conversations c on c.business_id = o.business_id and c.id = o.conversation_id
      where o.business_id = p_business and o.created_at >= p_from and o.created_at < v_until and o.status in ('draft', 'failed')
        and (v_customer is null or o.customer_id = v_customer) and (v_channel is null or coalesce(c.channel, 'none') = v_channel)
        and (v_currency is null or o.currency = v_currency)) end,
    'gaps', jsonb_strip_nulls(jsonb_build_object(
      'ordersWithoutValue', case when p_metric in ('orders.value', 'orders.average') then (select count(*) from ord where counted and total_amount is null) end,
      'ordersWithoutLines', case when p_metric in ('items.units', 'items.value') then
        (select count(*) from ord where counted and not exists (select 1 from public.order_items i where i.order_id = ord.id)) end,
      'linesWithoutPrice', case when p_metric = 'items.value' then (select count(*) from lines where counted and unit_amount is null) end,
      'linesInAnotherCurrency', case when p_metric = 'items.value' then (select count(*) from lines where counted and unit_amount is not null and not priced) end,
      'unlinkedLines', case when p_metric in ('items.units', 'items.value') then (select count(*) from lines where counted and product_name is null) end,
      'ordersWithoutCustomer', case when p_metric = 'customers.ordering' then (select count(*) from ord where counted and customer_id is null) end,
      -- A JSON number with more than 15 significant digits may not reach JavaScript exactly: reported, never shown as exact.
      'valuesBeyondExactPrecision', nullif((select count(distinct x.v) from (select value as v from totals union all select total from totals union all select value from agg union all select total from agg) x
        where x.v is not null and length(ltrim(translate(trim_scale(abs(x.v))::text, '.', ''), '0')) > 15), 0))),
    'groups', case when p_group is null then null when v_time then
        coalesce((select jsonb_agg(jsonb_build_object('key', k, 'currency', currency, 'n', n, 'total', total, 'value', value, 'partial', partial)
          order by currency nulls first, rn) from timed where p_sort is null or rn <= p_limit + 1), '[]')
      else coalesce((select jsonb_agg(jsonb_build_object('key', k, 'label', label, 'currency', currency, 'n', n, 'total', total, 'value', value)
          order by currency nulls first, rn) from ranked where rn <= p_limit + 1), '[]') end,
    'groupCounts', case when p_group is null then null when v_time then
        coalesce((select jsonb_object_agg(coalesce(currency, ''), c) from (select currency, count(*) as c from series group by currency) t), '{}')
      else coalesce((select jsonb_object_agg(coalesce(currency, ''), c) from (select currency, count(*) as c from agg group by currency) t), '{}') end
  ) into v_result;
  return v_result;
end $$;
revoke all on function public.assistant_analytics(uuid, text, timestamptz, timestamptz, text, text, jsonb, text, integer) from public, anon, authenticated;
grant execute on function public.assistant_analytics(uuid, text, timestamptz, timestamptz, text, text, jsonb, text, integer) to service_role;

commit;
