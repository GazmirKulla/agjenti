-- Product interest, from evidence the customer agent's committed turn already has (docs/research/assistant-phase4-entity-
-- contract.md §5; audit §19.24). No model call, no background job, no historical backfill: recording starts when this
-- writer first runs, and the analytics say so (coveredFrom).
--
-- 1. product_interest_events: one row per conversation turn, product and evidence class:
--      presented   the agent showed the product in its reply (server-rendered catalog reference)
--      referenced  the customer pointed at the product: shared the business's own post, replied to its story, quoted a
--                  product photo; matched by id only, never by a name in the text
--      requested   an order process for the product began in the turn (the agent's reading, checked against the catalog)
--    with_interest: the same turn carried buying interest (the agent's reading). evidence_key: the turn's stored customer
--    message (or job), so a retried turn records nothing twice. The customer is resolved through the conversation at read
--    time; deleting the conversation deletes its rows. A deleted product keeps only its name at the time (product_name),
--    and the analytics group it as unlinked.
-- 2. assistant_record_coverage: since when a source is recorded. 'product_interest' is written by the writer's first
--    successful call, not by this migration: the code that records ships after the migration, and the minutes between
--    must read as not recorded (unknown), never as recorded with nothing in them. Until then the metrics have no coverage.
-- 3. record_product_interest(...): the only writer, service_role only; checks that the conversation, the message and
--    every product belong to the business.
-- 4. assistant_analytics: products.presented / products.referenced / products.requested, distinct customers per product.
--
-- Rollback: re-create assistant_analytics from 20261219140000_assistant_analytics_future_buckets.sql (same signature and
-- grants); drop function record_product_interest(uuid, uuid, text, timestamptz, jsonb); drop table
-- product_interest_events; delete from assistant_record_coverage where source = 'product_interest' (drop the table if it
-- holds nothing else).
begin;
set local lock_timeout = '5s';

create table if not exists public.assistant_record_coverage (
  source text primary key check (source ~ '^[a-z_]{1,40}$'),
  since timestamptz not null
);
alter table public.assistant_record_coverage enable row level security;
revoke all on public.assistant_record_coverage from public, anon, authenticated;
grant select on public.assistant_record_coverage to service_role;

create table if not exists public.product_interest_events (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  product_id uuid references public.products(id) on delete set null,
  product_name text not null check (char_length(product_name) between 1 and 300),
  kind text not null check (kind in ('presented', 'referenced', 'requested')),
  with_interest boolean not null default false,
  evidence_key text not null check (evidence_key ~ '^(message|job):[A-Za-z0-9-]{1,64}$'),
  occurred_at timestamptz not null,
  recorded_at timestamptz not null default now()
);
create unique index if not exists product_interest_events_once
  on public.product_interest_events(business_id, conversation_id, kind, product_id, evidence_key);
create index if not exists product_interest_events_read on public.product_interest_events(business_id, kind, occurred_at);
alter table public.product_interest_events enable row level security;
revoke all on public.product_interest_events from public, anon, authenticated;
grant select, insert on public.product_interest_events to service_role;

-- p_events: [{"product_id": uuid, "kind": "presented"|"referenced"|"requested", "with_interest": bool}], at most 40.
-- Returns how many rows were new. A product, conversation or message of another business is refused (nothing written).
create or replace function public.record_product_interest(p_business uuid, p_conversation uuid, p_evidence text,
  p_at timestamptz, p_events jsonb)
returns integer language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_count integer;
begin
  if p_evidence is null or p_evidence !~ '^(message|job):[A-Za-z0-9-]{1,64}$' or p_at is null or p_at > now() + interval '5 minutes'
    or jsonb_typeof(p_events) is distinct from 'array' or jsonb_array_length(p_events) > 40
    or exists (select 1 from jsonb_array_elements(p_events) e where jsonb_typeof(e) <> 'object'
      or (e - 'product_id' - 'kind' - 'with_interest') <> '{}'::jsonb
      or coalesce(e->>'kind', '') not in ('presented', 'referenced', 'requested')
      or coalesce(e->>'product_id', '') !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or jsonb_typeof(coalesce(e->'with_interest', 'false'::jsonb)) <> 'boolean')
    then raise exception 'invalid_product_interest'; end if;
  if not exists (select 1 from public.conversations where id = p_conversation and business_id = p_business) then raise exception 'invalid_product_interest'; end if;
  if p_evidence like 'message:%' and (substr(p_evidence, 9) !~ '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$'
      or not exists (select 1 from public.messages where id = substr(p_evidence, 9)::uuid and business_id = p_business
        and conversation_id = p_conversation and direction = 'inbound')) then raise exception 'invalid_product_interest'; end if;
  if exists (select 1 from jsonb_array_elements(p_events) e where not exists (select 1 from public.products p
      where p.business_id = p_business and p.id = (e->>'product_id')::uuid)) then raise exception 'invalid_product_interest'; end if;
  -- Recording is operational from the first accepted turn (within a minute before now, so that turn is inside it); later
  -- calls never move it.
  insert into public.assistant_record_coverage(source, since) values ('product_interest', least(now(), greatest(p_at, now() - interval '1 minute')))
    on conflict (source) do nothing;
  insert into public.product_interest_events(business_id, conversation_id, product_id, product_name, kind, with_interest, evidence_key, occurred_at)
  select p_business, p_conversation, p.id, left(coalesce(nullif(btrim(p.name), ''), 'Produkt'), 300), e->>'kind', coalesce((e->>'with_interest')::boolean, false), p_evidence, p_at
  from jsonb_array_elements(p_events) e join public.products p on p.business_id = p_business and p.id = (e->>'product_id')::uuid
  on conflict (business_id, conversation_id, kind, product_id, evidence_key) do nothing;
  get diagnostics v_count = row_count;
  return v_count;
end $$;
revoke all on function public.record_product_interest(uuid, uuid, text, timestamptz, jsonb) from public, anon, authenticated;
grant execute on function public.record_product_interest(uuid, uuid, text, timestamptz, jsonb) to service_role;

-- p_from/p_to: the resolved half-open period. Rows are counted up to the earlier of p_to and now() (a period in progress),
-- except appointments (bookings.scheduled), which may lie ahead. p_timezone must equal the business's time zone: it is the
-- zone the server resolved the period in, and a changed zone is refused instead of bucketing days in another one.
-- p_group: one dimension or null. p_filters: {key: value} with keys from the list below. p_sort: value_desc, value_asc or
-- null (time buckets in order). p_limit: ranked groups per currency (1-20); one more is returned to show a tie at the cut.
-- coveredFrom: since when the metric's records exist (the business's creation, or the later start of what records it);
-- before it nothing is known, so a time bucket wholly before it is null, never zero, and the server compares no period
-- that lies before it.
create or replace function public.assistant_analytics(p_business uuid, p_metric text, p_from timestamptz, p_to timestamptz,
  p_timezone text, p_group text, p_filters jsonb, p_sort text, p_limit integer)
returns jsonb language plpgsql stable security definer set search_path = pg_catalog, pg_temp as $$
declare
  v_tz text; v_since timestamptz; v_until timestamptz; v_result jsonb;
  v_status text := p_filters->>'status'; v_channel text := p_filters->>'channel'; v_currency text := p_filters->>'currency';
  v_qstatus text := p_filters->>'question_status'; v_bstatus text := p_filters->>'booking_status'; v_lead text := p_filters->>'lead_status';
  v_cover timestamptz;
  -- Distinct customers per group (a customer asking twice, or interested in two conversations, counts once).
  v_distinct boolean := p_metric in ('questions.customers', 'interest.customers', 'products.presented', 'products.referenced', 'products.requested');
  -- The product-interest class a products.* metric reads (product_interest_events.kind).
  v_interest text := case p_metric when 'products.presented' then 'presented' when 'products.referenced' then 'referenced'
    when 'products.requested' then 'requested' end;
  v_product uuid; v_customer uuid; v_key text;
  v_time boolean := coalesce(p_group in ('day', 'week', 'month'), false);
  -- The bucket unit; a constant for other groupings, so date_trunc never receives a dimension name.
  v_unit text := case when p_group in ('day', 'week', 'month') then p_group else 'day' end;
  v_orders boolean := p_metric in ('orders.count', 'orders.value', 'orders.average', 'items.units', 'items.value', 'customers.ordering');
  v_money boolean := p_metric in ('orders.value', 'orders.average', 'items.value');
begin
  if p_metric is null or p_metric not in ('orders.count', 'orders.value', 'orders.average', 'items.units', 'items.value', 'customers.new',
      'customers.ordering', 'messages.inbound', 'questions.asked', 'questions.customers', 'interest.customers', 'products.presented', 'products.referenced', 'products.requested',
      'bookings.created', 'bookings.scheduled')
    then raise exception 'analytics_unknown_metric'; end if;
  if p_group is not null and p_group not in ('day', 'week', 'month', 'status', 'product', 'customer', 'channel', 'currency', 'customer_kind',
      'question_status', 'booking_status', 'question', 'lead_status') then raise exception 'analytics_invalid_group'; end if;
  if p_sort is not null and p_sort not in ('value_desc', 'value_asc') then raise exception 'analytics_invalid_sort'; end if;
  if p_limit is null or p_limit < 1 or p_limit > 20 then raise exception 'analytics_invalid_limit'; end if;
  -- At most 366 days, with an hour either side for a daylight-saving change.
  if p_from is null or p_to is null or p_to <= p_from or p_to - p_from > interval '366 days 1 hour' then raise exception 'analytics_invalid_period'; end if;
  if p_filters is null or jsonb_typeof(p_filters) <> 'object' then raise exception 'analytics_invalid_filter'; end if;
  for v_key in select jsonb_object_keys(p_filters) loop
    if v_key not in ('status', 'product_id', 'customer_id', 'channel', 'currency', 'question_status', 'booking_status', 'lead_status')
      or jsonb_typeof(p_filters->v_key) <> 'string' then raise exception 'analytics_invalid_filter'; end if;
  end loop;
  if v_status is not null and v_status not in ('confirmed', 'submitted', 'pending_reconciliation') then raise exception 'analytics_invalid_filter'; end if;
  if v_channel is not null and v_channel not in ('instagram', 'whatsapp', 'panel', 'none') then raise exception 'analytics_invalid_filter'; end if;
  if v_currency is not null and v_currency !~ '^[A-Z]{3}$' then raise exception 'analytics_invalid_filter'; end if;
  if v_qstatus is not null and v_qstatus not in ('open', 'answered', 'dismissed') then raise exception 'analytics_invalid_filter'; end if;
  if v_bstatus is not null and v_bstatus not in ('pending', 'confirmed', 'cancelled') then raise exception 'analytics_invalid_filter'; end if;
  if v_lead is not null and v_lead not in ('new', 'contacted', 'won', 'lost') then raise exception 'analytics_invalid_filter'; end if;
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
  -- Platform history, verified in production on 2026-12-11, from the start of the day (Europe/Tirane) it began:
  -- customer questions are recorded since knowledge requests exist (20261201120000; first row 2026-12-01 10:12 UTC);
  -- buying interest is the model's reading since 2026-11-22 (20261121170000; the last value of the earlier phrase rule
  -- is 2026-11-21 14:xx UTC, those are not counted).
  v_cover := greatest(v_since, case when p_metric in ('questions.asked', 'questions.customers') then '2026-12-01T00:00:00+01'::timestamptz
    when p_metric = 'interest.customers' then '2026-11-22T00:00:00+01'::timestamptz
    -- Product interest is recorded from the writer's first accepted turn (assistant_record_coverage); without that row, never.
    when v_interest is not null then coalesce((select since from public.assistant_record_coverage where source = 'product_interest'), 'infinity'::timestamptz)
    else v_since end);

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
      status as k_status, null::uuid as k_entity, null::text as k_label, channel as k_channel, customer_id, null::text as k_kind, null::text as who
    from ord where counted and p_metric in ('orders.count', 'orders.value', 'orders.average') and (p_metric = 'orders.count' or total_amount is not null)
    union all
    select at, case when p_metric = 'items.units' then quantity else quantity * unit_amount end,
      case when p_metric = 'items.value' then currency end, null, case when product_name is null then null else product_id end, product_name, null, null, null, null
    from lines where counted and (p_metric = 'items.units' or priced)
    union all
    select first_at, 1, case when p_group = 'currency' then currency end, null, null, null, null, customer_id,
      case when exists (select 1 from public.orders e where e.business_id = p_business and e.customer_id = first.customer_id
        and e.status in ('confirmed', 'submitted') and e.created_at < p_from) then 'returning' else 'first_time' end, null
    from (select distinct on (customer_id) customer_id, at as first_at, currency from ord
      where counted and customer_id is not null and p_metric = 'customers.ordering' order by customer_id, at) first
    union all
    select created_at, 1, null, null, null, null, null, null, null, null from public.customers
    where p_metric = 'customers.new' and business_id = p_business and created_at >= p_from and created_at < v_until
    union all
    select m.created_at, 1, null, null, null, null, coalesce(c.channel, 'none'), null, null, null
    from public.messages m left join public.conversations c on c.business_id = m.business_id and c.id = m.conversation_id
    where p_metric = 'messages.inbound' and m.business_id = p_business and m.direction = 'inbound' and m.source = 'customer'
      and m.created_at >= p_from and m.created_at < v_until and (v_channel is null or coalesce(c.channel, 'none') = v_channel)
    union all
    select created_at, 1, null, status, null, null, null, null, null, null from public.knowledge_requests
    where p_metric = 'questions.asked' and business_id = p_business and created_at >= greatest(p_from, v_cover) and created_at < v_until and (v_qstatus is null or status = v_qstatus)
    union all
    -- Each conversation that asked a question (one row per question and conversation, when it was asked), with who
    -- asked: the customer, else the channel participant, else the conversation itself.
    select k.created_at, 1, null, r.status, r.id, left(r.question, 300), coalesce(c.channel, 'none'), null, null,
      coalesce('c:' || c.customer_id::text, 'p:' || c.channel || ':' || coalesce(c.instagram_participant_id, c.whatsapp_participant_id, c.panel_user_id::text), 'v:' || c.id::text)
    from public.knowledge_request_conversations k
      join public.knowledge_requests r on r.business_id = p_business and r.id = k.request_id
      join public.conversations c on c.business_id = p_business and c.id = k.conversation_id
    where p_metric = 'questions.customers' and k.business_id = p_business and k.created_at >= greatest(p_from, v_cover) and k.created_at < v_until
      and (v_qstatus is null or r.status = v_qstatus) and (v_channel is null or coalesce(c.channel, 'none') = v_channel)
    union all
    -- Conversations whose latest buying interest (the model's reading) falls in the period, by what followed it.
    select c.lead_at, 1, null, c.lead_status, null, null, coalesce(c.channel, 'none'), null, null,
      coalesce('c:' || c.customer_id::text, 'p:' || c.channel || ':' || coalesce(c.instagram_participant_id, c.whatsapp_participant_id, c.panel_user_id::text), 'v:' || c.id::text)
    from public.conversations c
    where p_metric = 'interest.customers' and c.business_id = p_business and c.lead_status is not null
      and c.lead_at >= greatest(p_from, v_cover) and c.lead_at < v_until
      and (v_lead is null or c.lead_status = v_lead) and (v_channel is null or coalesce(c.channel, 'none') = v_channel)
    union all
    -- Product interest by evidence class, one row per turn that recorded it; who is resolved through the conversation
    -- (a customer counts once). A product deleted since keeps no id: it is grouped as unlinked, never under its old name.
    select e.occurred_at, 1, null, null, e.product_id, case when e.product_id is null then null else coalesce(p.name, e.product_name) end,
      coalesce(c.channel, 'none'), null, null,
      coalesce('c:' || c.customer_id::text, 'p:' || c.channel || ':' || coalesce(c.instagram_participant_id, c.whatsapp_participant_id, c.panel_user_id::text), 'v:' || c.id::text)
    from public.product_interest_events e
      join public.conversations c on c.business_id = p_business and c.id = e.conversation_id
      left join public.products p on p.business_id = p_business and p.id = e.product_id
    where v_interest is not null and e.business_id = p_business and e.kind = v_interest
      and e.occurred_at >= greatest(p_from, v_cover) and e.occurred_at < v_until
      and (v_product is null or e.product_id = v_product) and (v_channel is null or coalesce(c.channel, 'none') = v_channel)
    union all
    select case when p_metric = 'bookings.created' then created_at else starts_at end, 1, null, status, null, null, null, null, null, null from public.bookings
    where p_metric in ('bookings.created', 'bookings.scheduled') and business_id = p_business and (v_bstatus is null or status = v_bstatus)
      and case when p_metric = 'bookings.created' then created_at >= p_from and created_at < v_until else starts_at >= p_from and starts_at < v_until end
  ),
  keyed as (
    select f.*, case p_group
        when 'day' then to_char(date_trunc('day', f.at at time zone v_tz), 'YYYY-MM-DD')
        when 'week' then to_char(date_trunc('week', f.at at time zone v_tz), 'YYYY-MM-DD')
        when 'month' then to_char(date_trunc('month', f.at at time zone v_tz), 'YYYY-MM-DD')
        when 'status' then f.k_status when 'question_status' then f.k_status when 'booking_status' then f.k_status when 'lead_status' then f.k_status
        when 'question' then f.k_entity::text
        when 'product' then coalesce(f.k_entity::text, 'unlinked')
        when 'customer' then coalesce(f.customer_id::text, 'none')
        when 'channel' then f.k_channel when 'currency' then f.currency when 'customer_kind' then f.k_kind end as k
    from facts f
  ),
  -- A value per group: added, or for the average the sum over the orders that state a total, rounded to cents.
  agg as (
    select k, currency, count(*) as n, case when v_distinct then count(distinct who) else sum(value) end as total, max(k_label) as k_label,
      case when p_metric = 'orders.average' then round(sum(value) / count(*), 2) when v_distinct then count(distinct who) else sum(value) end as value
    from keyed group by k, currency
  ),
  totals as (
    select currency, count(*) as n, case when v_distinct then count(distinct who) else sum(value) end as total,
      case when p_metric = 'orders.average' then round(sum(value) / count(*), 2) when v_distinct then count(distinct who) else sum(value) end as value
    from facts group by currency
  ),
  buckets as (
    select to_char(b, 'YYYY-MM-DD') as k, b as starts, b + ('1 ' || v_unit)::interval as ends
    from generate_series(date_trunc(v_unit, p_from at time zone v_tz), (p_to at time zone v_tz) - interval '1 microsecond', ('1 ' || v_unit)::interval) b
    where v_time
  ),
  series as (
    select b.k, cur.currency, coalesce(a.n, 0) as n, coalesce(a.total, 0) as total, a.value as raw,
      case when b.ends <= (v_cover at time zone v_tz) or b.starts >= (v_until at time zone v_tz) then null
        else coalesce(a.value, case when p_metric = 'orders.average' then null else 0 end) end as value,
      b.starts < (p_from at time zone v_tz) or b.ends > (p_to at time zone v_tz) or (b.starts < (v_cover at time zone v_tz) and b.ends > (v_cover at time zone v_tz))
        or (b.starts < (v_until at time zone v_tz) and b.ends > (v_until at time zone v_tz)) as partial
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
        when 'product' then a.k_label when 'question' then a.k_label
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
    'timezone', v_tz, 'businessSince', v_since, 'coveredFrom', v_cover, 'countedUntil', v_until, 'generatedAt', now(),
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
