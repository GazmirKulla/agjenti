-- Phase 2B measurement: what a reading (owner's or automatic) was worth to the owner, by detector kind.
-- Four stages are kept apart and never inferred from one another:
--   acknowledged: a member saw the item after the reading (impressions are per day, so this is a day, not a time);
--   accepted:     a member followed the recommended step (opened its link) or marked the reading useful;
--   executed:     the monitor saw the step done (the episode's resolved_at: a reply sent, a lead contacted, an order changed);
--   resolved:     the operational outcome, only where the data shows one: a shipment created for a stalled order, a lead
--                 won or lost. An unanswered customer has no outcome beyond the reply, so it stays null (not measured).
-- A dismissal or an item that disappeared (stopped_at) is never counted as executed or resolved.
-- Observational: the owner arm and the automatic arm are not comparable groups. The randomized comparison is the
-- holdout (attention_holdout_arm): with automatic reading on for a kind, control items are never read automatically.
-- Depends on 20261209120000_attention_auto_reading.sql (origin column). Not applied to production without approval.
-- Rollback: drop function attention_reading_value, record_reading_feedback, attention_holdout_arm; drop table
-- business_attention_reading_feedback. Code reads none of them unless they exist (42P01/PGRST202 are "not available").
begin;

-- Half of the items, fixed by their id: the planner skips "control" items (attention-auto-reading.ts holdoutArm).
create or replace function public.attention_holdout_arm(p_source text) returns text language sql immutable strict
set search_path = pg_catalog, pg_temp as $$
  select case when get_byte(decode(md5(p_source), 'hex'), 0) < 128 then 'control' else 'treatment' end
$$;

create table if not exists public.business_attention_reading_feedback (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  reading_id uuid not null references public.business_attention_understandings(id) on delete cascade,
  choice text not null check (choice in ('followed', 'useful', 'not_useful', 'incorrect')),
  created_at timestamptz not null default clock_timestamp()
);
-- Following a step is counted once per person; a rating can change (the latest counts).
create unique index if not exists attention_reading_followed_once on public.business_attention_reading_feedback(reading_id, user_id)
  where choice = 'followed';
create index if not exists attention_reading_feedback_business on public.business_attention_reading_feedback(business_id, created_at);
alter table public.business_attention_reading_feedback enable row level security;
revoke all on public.business_attention_reading_feedback from public, anon, authenticated;
grant all on public.business_attention_reading_feedback to service_role;

-- Only a member, only for a reading of this business and item that this person could see (their own or the automatic
-- one), only in a module they may open; "followed" only for a recommended step.
create or replace function public.record_reading_feedback(p_business uuid, p_user uuid, p_reading uuid, p_source text, p_choice text)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare found_outcome text;
begin
  if p_choice is null or p_choice not in ('followed', 'useful', 'not_useful', 'incorrect') then raise exception 'invalid_choice'; end if;
  select outcome into found_outcome from public.business_attention_understandings
   where id = p_reading and business_id = p_business and source_id = p_source and outcome <> 'failed'
     and (user_id is null or user_id = p_user);
  if not found then return false; end if;
  if p_choice = 'followed' and found_outcome <> 'action_recommended' then return false; end if;
  perform 1 from public.business_users where business_id = p_business and user_id = p_user for key share;
  if not found then return false; end if;
  if not public.business_module_allowed(p_business, case split_part(p_source, ':', 1) when 'lead' then 'leads' when 'order' then 'orders' else 'inbox' end)
  then return false; end if;
  insert into public.business_attention_reading_feedback(business_id, user_id, reading_id, choice)
  values (p_business, p_user, p_reading, p_choice) on conflict do nothing;
  return true;
end $$;
revoke all on function public.record_reading_feedback(uuid, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.record_reading_feedback(uuid, uuid, uuid, text, text) to service_role;

create or replace function public.attention_reading_value(p_since timestamptz, p_business uuid) returns jsonb
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
 with readings as (
  select r.id, r.business_id, r.source_id, r.origin, r.outcome, r.created_at,
   case split_part(r.source_id, ':', 1) when 'lead' then 'waiting_lead' when 'order' then 'stalled_order' else 'unanswered_customer' end as kind,
   public.attention_holdout_arm(r.source_id) as arm, split_part(r.source_id, ':', 2)::uuid as object_id
  from public.business_attention_understandings r
  where r.outcome <> 'failed' and r.created_at >= p_since and (p_business is null or r.business_id = p_business)
 ), member_choices as (
  select f.* from public.business_attention_reading_feedback f
  where exists (select 1 from public.business_users bu where bu.business_id = f.business_id and bu.user_id = f.user_id)
 ), facts as (
  select r.*,
   -- Detection: the first episode of this item open when the reading was made (episodes are per member).
   (select min(e.observed_at) from public.business_attention_episodes e where e.business_id = r.business_id and e.source_id = r.source_id
     and e.observed_at <= r.created_at and coalesce(e.resolved_at, e.stopped_at, 'infinity') >= r.created_at) as detected_at,
   (select min(e.resolved_at) from public.business_attention_episodes e where e.business_id = r.business_id and e.source_id = r.source_id
     and e.resolved_at >= r.created_at) as executed_at,
   exists (select 1 from public.business_attention_episodes e where e.business_id = r.business_id and e.source_id = r.source_id
     and e.stopped_at >= r.created_at) as stopped,
   exists (select 1 from public.business_attention_impressions i where i.business_id = r.business_id and i.source_id = r.source_id
     and i.day >= (r.created_at at time zone 'UTC')::date
     and exists (select 1 from public.business_users bu where bu.business_id = i.business_id and bu.user_id = i.user_id)) as acknowledged,
   (select min(c.created_at) from member_choices c where c.reading_id = r.id and c.choice = 'followed') as followed_at,
   (select c.choice from member_choices c where c.reading_id = r.id and c.choice <> 'followed' order by c.created_at desc, c.id desc limit 1) as rating,
   case r.kind
     when 'stalled_order' then (select min(s.created_at) from public.order_shipments s where s.order_id = r.object_id
       and s.business_id = r.business_id and s.state = 'created' and s.created_at >= r.created_at)
     when 'waiting_lead' then (select min(c.lead_status_changed_at) from public.conversations c where c.id = r.object_id
       and c.business_id = r.business_id and c.lead_status in ('won', 'lost') and c.lead_status_changed_at >= r.created_at)
   end as resolved_at
  from readings r
 ), groups as (
  select kind, origin, arm, count(*) as readings,
   jsonb_build_object('action_recommended', count(*) filter (where outcome = 'action_recommended'),
     'no_action_needed', count(*) filter (where outcome = 'no_action_needed'),
     'insufficient_evidence', count(*) filter (where outcome = 'insufficient_evidence'),
     'unsupported_action', count(*) filter (where outcome = 'unsupported_action')) as outcomes,
   count(*) filter (where acknowledged) as acknowledged,
   count(followed_at) as followed,
   count(*) filter (where rating = 'useful') as useful,
   count(*) filter (where rating = 'not_useful') as not_useful,
   count(*) filter (where rating = 'incorrect') as incorrect,
   count(rating) as rated,
   count(*) filter (where followed_at is not null or rating = 'useful') as accepted,
   count(executed_at) as executed,
   count(resolved_at) as resolved,
   count(*) filter (where kind = 'unanswered_customer') as resolution_not_measured,
   count(*) filter (where stopped and executed_at is null) as disappeared,
   percentile_cont(0.5) within group (order by extract(epoch from least(followed_at, executed_at) - detected_at) / 3600)
     filter (where detected_at is not null and least(followed_at, executed_at) is not null) as median_hours_detection_to_action,
   percentile_cont(0.5) within group (order by extract(epoch from followed_at - created_at) / 3600)
     filter (where followed_at is not null) as median_hours_reading_to_followed,
   percentile_cont(0.5) within group (order by extract(epoch from executed_at - created_at) / 3600)
     filter (where executed_at is not null) as median_hours_reading_to_execution
  from facts group by kind, origin, arm
 ), cost as (
  -- What the readings cost: settled at the measured price, expired at the estimate (it may have been billed).
  select case scope when 'attention.auto' then 'automatic' else 'owner' end as origin,
   sum(case status when 'settled' then actual_microusd when 'expired' then estimate_microusd else 0 end) as microusd
  from public.ai_budget_reservations where scope in ('attention.auto', 'attention.understand') and created_at >= p_since
   and (p_business is null or business_id = p_business) group by 1
 ), origins as (
  select o.origin, coalesce(c.microusd, 0) as cost_microusd, sum(g.readings) as readings, sum(g.useful) as useful, sum(g.accepted) as accepted
  from (select distinct origin from groups union select origin from cost) o left join cost c using (origin) left join groups g using (origin)
  group by o.origin, c.microusd
 ), holdout as (
  -- Randomized: items of kinds now read automatically for their business, split by the fixed arm. The comparison is
  -- valid only for items detected while the kind was on; the switch's history is not kept, so a kind switched on
  -- mid-window dilutes the difference.
  select e.kind, public.attention_holdout_arm(e.source_id) as arm, count(distinct (e.business_id, e.source_id)) as items,
   count(distinct (e.business_id, e.source_id)) filter (where e.resolved_at is not null) as executed,
   count(distinct (e.business_id, e.source_id)) filter (where e.stopped_at is not null) as disappeared,
   percentile_cont(0.5) within group (order by extract(epoch from e.resolved_at - e.observed_at) / 3600)
     filter (where e.resolved_at is not null) as median_hours_to_execution
  from public.business_attention_episodes e join public.businesses b on b.id = e.business_id and e.kind = any (b.attention_auto_reading)
  where e.observed_at >= p_since and (p_business is null or e.business_id = p_business)
  group by 1, 2
 )
 select jsonb_build_object(
  'groups', coalesce((select jsonb_agg(groups order by kind, origin, arm) from groups), '[]'),
  'origins', coalesce((select jsonb_agg(jsonb_build_object('origin', origin, 'cost_microusd', cost_microusd, 'readings', coalesce(readings, 0),
     'useful', coalesce(useful, 0), 'accepted', coalesce(accepted, 0),
     'cost_per_useful_microusd', case when coalesce(useful, 0) > 0 then round(cost_microusd::numeric / useful) end) order by origin) from origins), '[]'),
  'holdout', coalesce((select jsonb_agg(holdout order by kind, arm) from holdout), '[]'))
$$;
revoke all on function public.attention_reading_value(timestamptz, uuid) from public, anon, authenticated;
grant execute on function public.attention_reading_value(timestamptz, uuid) to service_role;
commit;
notify pgrst, 'reload schema';
