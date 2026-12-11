-- Step 1b closure and Step 1c (20261219130000_assistant_analytics_coverage_interest.sql): customer questions and buying
-- interest as distinct customers, kept apart from orders; missing history reported as unknown, never as zero.
-- Run only in an isolated test database after the migrations (the real-schema container); everything is rolled back.
-- Expectations are computed by hand and, for the distinct counts, by an independent reference query.
begin;
set local timezone = 'UTC';
set local session_replication_role = replica;
create temp table ids as select gen_random_uuid() a, gen_random_uuid() b, gen_random_uuid() n,
  gen_random_uuid() c1, gen_random_uuid() cb,
  gen_random_uuid() v1, gen_random_uuid() v2, gen_random_uuid() v3, gen_random_uuid() v4, gen_random_uuid() v5, gen_random_uuid() v6, gen_random_uuid() v7, gen_random_uuid() vb,
  gen_random_uuid() r1, gen_random_uuid() r2, gen_random_uuid() r3, gen_random_uuid() rb;
insert into public.businesses(id, name, slug, timezone, created_at) select a, 'A', 'c1-a', 'Europe/Tirane', '2025-01-01T00:00:00Z'::timestamptz from ids
  union all select b, 'B', 'c1-b', 'Europe/Tirane', '2025-01-01T00:00:00Z'::timestamptz from ids
  -- N began on 5 December 2026 at 11:00 local time.
  union all select n, 'N', 'c1-n', 'Europe/Tirane', '2026-12-05T10:00:00Z'::timestamptz from ids;
insert into public.customers(id, business_id, display_name, created_at) select c1, a, 'Ana', '2026-11-01T00:00:00Z'::timestamptz from ids
  union all select cb, b, 'B', '2026-11-01T00:00:00Z'::timestamptz from ids;
-- A's conversations: v1 is Ana's; v2 and v3 are the same Instagram participant (no customer record), twice; v4 and v5
-- the same WhatsApp participant; v6 a panel test chat; v7 shows interest before the model read it.
insert into public.conversations(id, business_id, customer_id, channel, instagram_participant_id, whatsapp_participant_id, lead_status, lead_at, lead_interest, status, panel_user_id, panel_stream_id)
select v1, a, c1, 'instagram', 'ig-ana', null, 'won', '2026-12-03T10:00:00Z'::timestamptz, 'çmimi', 'active', null::uuid, null::uuid from ids
union all select v2, a, null, 'instagram', 'ig-p2', null, null, null, '', 'completed', null::uuid, null::uuid from ids
union all select v3, a, null, 'instagram', 'ig-p2', null, null, null, '', 'active', null::uuid, null::uuid from ids
union all select v4, a, null, 'whatsapp', null, '35569', 'new', '2026-12-04T10:00:00Z'::timestamptz, 'disponueshmëria', 'completed', null::uuid, null::uuid from ids
union all select v5, a, null, 'whatsapp', null, '35569', 'contacted', '2026-12-06T10:00:00Z'::timestamptz, 'porosi', 'active', null::uuid, null::uuid from ids
union all select v6, a, null, 'panel', null, null, 'contacted', '2026-12-07T10:00:00Z'::timestamptz, 'test', 'active', gen_random_uuid(), gen_random_uuid() from ids
union all select v7, a, null, 'instagram', 'ig-old', null, 'contacted', '2026-11-21T10:00:00Z'::timestamptz, 'e vjetër', 'active', null::uuid, null::uuid from ids
union all select vb, b, cb, 'instagram', 'ig-ana', null, 'new', '2026-12-03T10:00:00Z'::timestamptz, 'B', 'active', null::uuid, null::uuid from ids;
insert into public.knowledge_requests(id, business_id, question, status, created_at)
select r1, a, 'A e keni në ngjyrë të kuqe?', 'open', '2026-12-02T09:00:00Z'::timestamptz from ids
union all select r2, a, 'Sa kushton dërgesa në Kosovë?', 'answered', '2026-12-03T09:00:00Z'::timestamptz from ids
union all select r3, a, 'Pyetje e regjistruar para se të ekzistonin pyetjet', 'dismissed', '2026-11-28T09:00:00Z'::timestamptz from ids
union all select rb, b, 'Pyetje e B', 'open', '2026-12-02T09:00:00Z'::timestamptz from ids;
-- r1: Ana (v1), the Instagram participant in two conversations (v2, v3): 3 conversations, 2 customers. r2: Ana again.
insert into public.knowledge_request_conversations(request_id, business_id, conversation_id, created_at)
select r1, a, v1, '2026-12-02T09:00:00Z'::timestamptz from ids union all select r1, a, v2, '2026-12-04T09:00:00Z'::timestamptz from ids
union all select r1, a, v3, '2026-12-08T09:00:00Z'::timestamptz from ids union all select r2, a, v1, '2026-12-03T09:00:00Z'::timestamptz from ids
union all select r3, a, v2, '2026-11-28T09:00:00Z'::timestamptz from ids union all select rb, b, vb, '2026-12-02T09:00:00Z'::timestamptz from ids;
-- Orders: Ana placed one (interest is not an order, an order is not interest); N's first order on 6 December.
insert into public.orders(business_id, conversation_id, customer_id, status, currency, total_amount, created_at, order_number)
select a, v1, c1, 'confirmed', 'ALL', 2200, '2026-12-03T12:00:00Z'::timestamptz, 1001 from ids
union all select n, null, null, 'confirmed', 'ALL', 1000, '2026-12-06T12:00:00Z'::timestamptz, 1001 from ids;
set local session_replication_role = origin;

create temp table results(name text, ok boolean, detail text);
create function pg_temp.check(p_name text, p_actual jsonb, p_expected jsonb) returns void language plpgsql as $$
begin insert into results values (p_name, p_actual is not distinct from p_expected, format('actual %s expected %s', p_actual, p_expected)); end $$;
create function pg_temp.q(p_business uuid, p_metric text, p_from timestamptz, p_to timestamptz, p_group text default null, p_filters jsonb default '{}', p_sort text default null) returns jsonb language sql as $$
  select public.assistant_analytics(p_business, p_metric, p_from, p_to, 'Europe/Tirane', p_group, p_filters, p_sort, 10) $$;
create function pg_temp.fails(p_name text, p_sql text, p_code text) returns void language plpgsql as $$
begin
  begin execute p_sql; insert into results values (p_name, false, 'no error, expected ' || p_code);
  exception when others then insert into results values (p_name, sqlerrm = p_code, sqlerrm); end;
end $$;
create temp table per as select '2026-12-01T00:00:00+01'::timestamptz dec_from, '2027-01-01T00:00:00+01'::timestamptz dec_to,
  '2026-11-01T00:00:00+01'::timestamptz nov_from, '2026-12-01T00:00:00+01'::timestamptz nov_to;
create function pg_temp.total(r jsonb) returns jsonb language sql as $$ select r->'totals'->0->'value' $$;
create function pg_temp.groups(r jsonb) returns jsonb language sql as $$
  select coalesce(jsonb_agg(jsonb_build_array(coalesce(g->>'label', g->>'key'), (g->>'value')::numeric) order by (g->>'value')::numeric desc, coalesce(g->>'label', g->>'key')), '[]') from jsonb_array_elements(r->'groups') g $$;

-- 1. Questions customers repeat: distinct customers per question, not conversations or messages.
select pg_temp.check('questions.customers december: Ana and one Instagram participant', pg_temp.total(pg_temp.q(a, 'questions.customers', dec_from, dec_to)), '2') from ids, per;
select pg_temp.check('questions.customers = independent reference', pg_temp.total(pg_temp.q(a, 'questions.customers', dec_from, dec_to)),
  (select to_jsonb(count(distinct coalesce('c:' || c.customer_id, 'p:' || c.channel || ':' || coalesce(c.instagram_participant_id, c.whatsapp_participant_id), 'v:' || c.id)))
   from public.knowledge_request_conversations k join public.conversations c on c.id = k.conversation_id
   where k.business_id = ids.a and (k.created_at at time zone 'Europe/Tirane')::date between '2026-12-01' and '2026-12-31')) from ids, per;
select pg_temp.check('by question: the red one asked by 2 customers (3 conversations), delivery by 1', pg_temp.groups(pg_temp.q(a, 'questions.customers', dec_from, dec_to, 'question', '{}', 'value_desc')),
  '[["A e keni në ngjyrë të kuqe?", 2], ["Sa kushton dërgesa në Kosovë?", 1]]') from ids, per;
select pg_temp.check('by question: n is the conversations, value the customers', (select jsonb_agg(jsonb_build_array((g->>'n')::int, (g->>'value')::int) order by g->>'label')
  from jsonb_array_elements(pg_temp.q(a, 'questions.customers', dec_from, dec_to, 'question', '{}', 'value_desc')->'groups') g), '[[3, 2], [1, 1]]') from ids, per;
select pg_temp.check('by question status', pg_temp.groups(pg_temp.q(a, 'questions.customers', dec_from, dec_to, 'question_status', '{}', 'value_desc')),
  '[["open", 2], ["answered", 1]]') from ids, per;
select pg_temp.check('questions.asked december: two questions', pg_temp.total(pg_temp.q(a, 'questions.asked', dec_from, dec_to)), '2') from ids, per;

-- 2. Before questions were recorded: unknown, not zero.
select pg_temp.check('questions coverage starts when questions were recorded', to_jsonb((pg_temp.q(a, 'questions.customers', nov_from, nov_to)->>'coveredFrom')::timestamptz = '2026-12-01T00:00:00+01'), 'true') from ids, per;
-- An empty total with coverage after the period is unknown (the reader says so), not zero.
select pg_temp.check('a November row is not counted (it predates the records)', jsonb_build_array(pg_temp.q(a, 'questions.customers', nov_from, nov_to)->'totals',
  (pg_temp.q(a, 'questions.customers', nov_from, nov_to)->>'coveredFrom')::timestamptz >= nov_to), '[[], true]') from ids, per;
select pg_temp.check('November by week: buckets before the records are null; the week cut by their start is a partial zero',
  (select jsonb_agg(jsonb_build_array(g->'value', (g->>'partial')::boolean) order by g->>'key') from jsonb_array_elements(pg_temp.q(a, 'questions.asked', nov_from, nov_to, 'week')->'groups') g),
  '[[null, true], [null, false], [null, false], [null, false], [null, false], [0, true]]') from ids, per;

-- 3. Buying interest: distinct customers by their conversation's latest interest; repeated conversations count once.
-- December: Ana (won), the WhatsApp participant (new in v4, contacted in v5), the panel chat (v6). v7 is before the model read it.
select pg_temp.check('interest.customers december', pg_temp.total(pg_temp.q(a, 'interest.customers', dec_from, dec_to)), '3') from ids, per;
select pg_temp.check('interest.customers = independent reference', pg_temp.total(pg_temp.q(a, 'interest.customers', dec_from, dec_to)),
  (select to_jsonb(count(distinct coalesce('c:' || c.customer_id, 'p:' || c.channel || ':' || coalesce(c.instagram_participant_id, c.whatsapp_participant_id), 'v:' || c.id)))
   from public.conversations c where c.business_id = ids.a and c.lead_status is not null and (c.lead_at at time zone 'Europe/Tirane')::date between '2026-12-01' and '2026-12-31')) from ids, per;
select pg_temp.check('by what followed: one customer may be in two groups (not additive)', pg_temp.groups(pg_temp.q(a, 'interest.customers', dec_from, dec_to, 'lead_status', '{}', 'value_desc')),
  '[["contacted", 2], ["new", 1], ["won", 1]]') from ids, per;
select pg_temp.check('filter won: interest followed by an order or booking', pg_temp.total(pg_temp.q(a, 'interest.customers', dec_from, dec_to, null, '{"lead_status": "won"}')), '1') from ids, per;
select pg_temp.check('by channel', pg_temp.groups(pg_temp.q(a, 'interest.customers', dec_from, dec_to, 'channel', '{}', 'value_desc')),
  '[["instagram", 1], ["panel", 1], ["whatsapp", 1]]') from ids, per;
select pg_temp.check('interest before the model read it is outside coverage', jsonb_build_array(pg_temp.q(a, 'interest.customers', '2026-11-01T00:00:00+01', '2026-11-22T00:00:00+01')->'totals',
  (pg_temp.q(a, 'interest.customers', '2026-11-01T00:00:00+01', '2026-11-22T00:00:00+01')->>'coveredFrom')::timestamptz >= '2026-11-22T00:00:00+01'), '[[], true]') from ids;
select pg_temp.check('interest coverage', to_jsonb((pg_temp.q(a, 'interest.customers', nov_from, nov_to)->>'coveredFrom')::timestamptz = '2026-11-22T00:00:00+01'), 'true') from ids, per;

-- 4. Interest is not sales: the same period's ordering customers are a different number from a different record.
select pg_temp.check('customers.ordering december: only Ana', pg_temp.total(pg_temp.q(a, 'customers.ordering', dec_from, dec_to)), '1') from ids, per;
select pg_temp.check('orders.count december: one order, whatever the interest', pg_temp.total(pg_temp.q(a, 'orders.count', dec_from, dec_to)), '1') from ids, per;

-- 5. Tenant isolation: B's question and interest never reach A, nor A's reach B (B's customer shares Ana's Instagram id).
select pg_temp.check('B: its own question only', pg_temp.groups(pg_temp.q(b, 'questions.customers', dec_from, dec_to, 'question', '{}', 'value_desc')), '[["Pyetje e B", 1]]') from ids, per;
select pg_temp.check('B: its own interest only', pg_temp.total(pg_temp.q(b, 'interest.customers', dec_from, dec_to)), '1') from ids, per;

-- 6. Coverage of a business that began in the period: days before it are unknown, its first day partial, then known zeros.
select pg_temp.check('N: coveredFrom is its creation', to_jsonb((pg_temp.q(n, 'orders.count', dec_from, dec_to)->>'coveredFrom')::timestamptz = '2026-12-05T10:00:00Z'), 'true') from ids, per;
select pg_temp.check('N by day: 1-4 Dec null, 5 Dec partial zero, 6 Dec one order, 7 Dec a known zero',
  (select jsonb_agg(jsonb_build_array(g->>'key', g->'value', (g->>'partial')::boolean) order by g->>'key') from jsonb_array_elements(pg_temp.q(n, 'orders.count', dec_from, '2026-12-08T00:00:00+01', 'day')->'groups') g),
  '[["2026-12-01", null, false], ["2026-12-02", null, false], ["2026-12-03", null, false], ["2026-12-04", null, false], ["2026-12-05", 0, true], ["2026-12-06", 1, false], ["2026-12-07", 0, false]]') from ids, per;
select pg_temp.check('N in November: nothing known (coverage after the period)', jsonb_build_array(pg_temp.q(n, 'orders.count', nov_from, nov_to)->'totals',
  (pg_temp.q(n, 'orders.count', nov_from, nov_to)->>'coveredFrom')::timestamptz >= nov_to), '[[], true]') from ids, per;
select pg_temp.check('A: a past period fully covered with nothing is a known zero (empty total, coverage before it)', jsonb_build_array(pg_temp.q(a, 'messages.inbound', nov_from, nov_to)->'totals',
  (pg_temp.q(a, 'messages.inbound', nov_from, nov_to)->>'coveredFrom')::timestamptz <= nov_from), '[[], true]') from ids, per;

-- 7. Arguments the function refuses.
select pg_temp.fails('unknown lead status', format('select pg_temp.q(%L, %L, now() - interval ''1 day'', now(), null, %L)', (select a from ids), 'interest.customers', '{"lead_status": "maybe"}'), 'analytics_invalid_filter');
select pg_temp.fails('unknown group', format('select pg_temp.q(%L, %L, now() - interval ''1 day'', now(), %L)', (select a from ids), 'interest.customers', 'product_interest'), 'analytics_invalid_group');
select pg_temp.check('service_role only', to_jsonb(has_function_privilege('authenticated', 'public.assistant_analytics(uuid,text,timestamptz,timestamptz,text,text,jsonb,text,integer)', 'execute')), 'false');

do $$ declare total int; bad int; r record;
begin
  select count(*), count(*) filter (where not ok) into total, bad from results;
  for r in select name, detail from results where not ok order by name loop raise notice 'FAIL %: %', r.name, r.detail; end loop;
  raise notice 'assistant interest analytics: % of % checks passed', total - bad, total;
end $$;
rollback;
