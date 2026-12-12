-- Step 2 of removing leads: the lead status, interest note and dates of every conversation, the triggers and functions
-- that kept them, the campaign filter by lead status, the module and the detector. IRREVERSIBLE: the statuses are
-- deleted. Apply AFTER 20261221120000_attention_without_leads.sql and AFTER the code without leads is live (the previous
-- code reads these columns).
--
-- Functions are the production definitions of 2026-12-12 without their lead parts; signatures and grants stay, except
-- inbox_row_signals (no lead_status column) and marketing_eligible (no p_lead), which are re-created with the same
-- grants. The purchases signal of a conversation (orders, bookings) is untouched.
-- capability_events keeps its history of work done (codes only, no customer data).
--
-- Rollback: none for the data. The definitions are in the migrations up to 20261220130000.
begin;
set local lock_timeout = '5s';

do $$ begin
  if exists (select 1 from public.businesses where 'waiting_lead' = any (attention_detectors || attention_auto_reading))
  then raise exception 'apply 20261221120000_attention_without_leads first'; end if;
end $$;

-- 1. What wrote the status.
drop trigger if exists lead_contacted_on_staff_reply on public.messages;
drop trigger if exists win_lead_on_booking on public.bookings;
drop trigger if exists win_lead_on_order on public.orders;
drop function if exists public.lead_contacted_on_staff_reply();
drop function if exists public.win_lead_on_purchase();
drop function if exists public.set_conversation_lead(uuid, uuid, uuid, text);
drop function if exists public.note_conversation_interest(uuid, uuid, text);

-- 2. Functions that read it or name the module or the detector.
CREATE OR REPLACE FUNCTION public.set_attention_detectors(p_business uuid, p_user uuid, p_detectors text[], p_expected bigint)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare current_row public.businesses; selected text[]; changed text;
begin
 perform 1 from public.platform_admins where user_id=p_user for key share;
 if not found then raise exception 'unauthorized'; end if;
 if p_detectors is null or array_position(p_detectors,null) is not null or not p_detectors <@ array['unanswered_customer','stalled_order']
 then raise exception 'invalid_detectors'; end if;
 select array(select distinct d from unnest(p_detectors) d order by d) into selected;
 select * into strict current_row from public.businesses where id=p_business for update;
 if current_row.attention_detector_revision is distinct from p_expected then raise exception 'stale_configuration'; end if;
 if current_row.attention_detectors=selected then return p_expected; end if;
 update public.businesses set attention_detectors=selected, attention_detector_revision=p_expected+1 where id=p_business;
 for changed in select d from unnest(array['unanswered_customer','stalled_order']) d
   where (d=any(selected)) <> (d=any(current_row.attention_detectors)) loop
   insert into public.capability_events(business_id,agent,capability,point,outcome,reason,ref,mode)
    values(p_business,'system','system.attention_pilot',case when changed=any(selected) then 'enabled' else 'disabled' end,'success',changed,p_user::text,'live');
   if not changed=any(selected) then
    update public.business_attention_episodes set stopped_at=clock_timestamp() where business_id=p_business and kind=changed and resolved_at is null and stopped_at is null;
    update public.business_attention_preferences set last_items=coalesce((select jsonb_agg(x) from jsonb_array_elements(last_items) x where x->>'kind'<>changed),'[]')
     where business_id=p_business and last_items @> jsonb_build_array(jsonb_build_object('kind',changed));
   end if;
 end loop;
 return p_expected+1;
end $function$;

CREATE OR REPLACE FUNCTION public.set_attention_auto_reading(p_business uuid, p_user uuid, p_kinds text[])
 RETURNS text[]
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare selected text[]; previous text[];
begin
  perform 1 from public.platform_admins where user_id = p_user for key share;
  if not found then raise exception 'unauthorized'; end if;
  if p_kinds is null or array_position(p_kinds, null) is not null or not p_kinds <@ array['unanswered_customer','stalled_order']
  then raise exception 'invalid_kinds'; end if;
  select array(select distinct k from unnest(p_kinds) k order by k) into selected;
  select attention_auto_reading into previous from public.businesses where id = p_business for update;
  if not found then raise exception 'unknown_business'; end if;
  if previous is distinct from selected then
    update public.businesses set attention_auto_reading = selected where id = p_business;
    insert into public.capability_events(business_id, agent, capability, point, outcome, reason, ref, mode)
      values (p_business, 'system', 'system.attention_auto_reading', 'configured', 'success', coalesce(nullif(array_to_string(selected, ':'), ''), 'none'), p_user::text, 'live');
  end if;
  return selected;
end $function$;

CREATE OR REPLACE FUNCTION public.record_attention_check(p_business uuid, p_user uuid, p_items jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
 pref public.business_attention_preferences; business public.businesses;
 detector_kinds constant text[] := array['unanswered_customer','stalled_order'];
 legacy boolean := jsonb_typeof(p_items)='array';
 items jsonb; candidates jsonb; retained jsonb := '[]'; item jsonb; previous jsonb;
 latest public.business_attention_feedback; fp text; remaining integer; n integer:=0;
 today timestamptz; checked timestamptz;
begin
 select * into business from public.businesses where id=p_business for share;
 perform 1 from public.business_users where business_id=p_business and user_id=p_user for key share;
 if not found then
   if legacy then return 0; end if;
   raise exception 'stale_attention_check';
 end if;
 perform pg_advisory_xact_lock(hashtextextended('attention-owner:'||p_user::text,0));
 select * into pref from public.business_attention_preferences where business_id=p_business and user_id=p_user and enabled for update;
 if not found then
   if legacy then return 0; end if;
   raise exception 'stale_attention_check';
 end if;
 checked:=clock_timestamp();
 today:=date_trunc('day',checked at time zone 'UTC') at time zone 'UTC';
 if legacy then
   items:=p_items;
   select coalesce(jsonb_agg(x->>'id'),'[]') into candidates from jsonb_array_elements(items) x;
 else
   if jsonb_typeof(p_items) is distinct from 'object' or jsonb_typeof(p_items->'retain') is distinct from 'array'
     or jsonb_typeof(p_items->'resolved') is distinct from 'array' or jsonb_typeof(p_items->'counts') is distinct from 'object' or jsonb_typeof(p_items->'candidates') is distinct from 'array'
     or not p_items ? 'expected' then raise exception 'invalid_attention'; end if;
   if (p_items->>'revision')::bigint is distinct from business.attention_detector_revision
     or (p_items->>'preferenceRevision')::bigint is distinct from pref.preference_revision
     or (p_items->>'expected')::timestamptz is distinct from pref.checked_at then raise exception 'stale_attention_check'; end if;
   -- Missing coverage could be a failed read, even when it returns no items.
   if exists(select 1 from unnest(business.attention_detectors) d where
       public.business_module_allowed(p_business,case d when 'stalled_order' then 'orders' else 'inbox' end)
       is distinct from (jsonb_typeof(p_items->'counts'->d) is not distinct from 'number'))
   then raise exception 'incomplete_detector_coverage'; end if;
   items:=p_items->'items'; candidates:=p_items->'candidates';
 end if;
 if jsonb_typeof(items) is distinct from 'array' or jsonb_array_length(items)>100 then raise exception 'invalid_attention'; end if;
 select 5-count(*) into remaining from public.business_attention_events where user_id=p_user and monitor_kind is not null and created_at>=today;
 for item in select x from jsonb_array_elements(items) with ordinality as a(x,idx)
     order by (x->>'severity'='urgent') desc nulls last,idx loop
   if item->>'kind'=any(detector_kinds) then
     if legacy or not ((item->>'kind')=any(business.attention_detectors) and (p_items->'counts') ? (item->>'kind'))
       or not public.business_module_allowed(p_business,case item->>'kind' when 'stalled_order' then 'orders' else 'inbox' end)
     then raise exception 'invalid_detector_scope'; end if;
     insert into public.business_attention_episodes(business_id,user_id,source_id,kind,observed_at)
       values(p_business,p_user,item->>'id',item->>'kind',checked) on conflict do nothing;
   end if;
   if n>=remaining or not candidates ? (item->>'id') then continue; end if;
   fp:=public.attention_item_fingerprint(item);
   if exists(select 1 from jsonb_array_elements(pref.last_items) prior where prior->>'id'=item->>'id'
       and public.attention_item_fingerprint(prior)=fp) then continue; end if;
   select * into latest from public.latest_attention_feedback where business_id=p_business and user_id=p_user and source_id=item->>'id';
   if found and ((latest.state='dismissed' and latest.fingerprint=fp) or (latest.state='snoozed' and latest.snoozed_until>checked)) then continue; end if;
   insert into public.business_attention_events(business_id,user_id,source_id,title,detail,href,monitor_kind,created_at)
    values(p_business,p_user,item->>'id',item->>'title',item->>'detail',item->>'href',coalesce(item->>'kind','unknown'),checked);
   n:=n+1;
 end loop;
 for previous in select x from jsonb_array_elements(pref.last_items) x where not exists
   (select 1 from jsonb_array_elements(items) current where current->>'id'=x->>'id') loop
   if (legacy and previous->>'kind'=any(detector_kinds)) or (p_items->'retain') ? (previous->>'id') then
     retained:=retained||jsonb_build_array(previous); continue;
   end if;
   if previous->>'kind'=any(detector_kinds) and (not (p_items->'counts') ? (previous->>'kind')
      or not (p_items->'resolved') ? (previous->>'id')) then
     update public.business_attention_episodes set stopped_at=checked where business_id=p_business and user_id=p_user
       and source_id=previous->>'id' and stopped_at is null and resolved_at is null;
     continue;
   end if;
   insert into public.business_attention_feedback(business_id,user_id,source_id,kind,state,fingerprint,origin)
    values(p_business,p_user,previous->>'id',coalesce(previous->>'kind','unknown'),'resolved',
      public.attention_item_fingerprint(previous),'evidence');
   update public.business_attention_episodes set resolved_at=checked where business_id=p_business and user_id=p_user
      and source_id=previous->>'id' and stopped_at is null and resolved_at is null;
 end loop;
 update public.business_attention_preferences set checked_at=checked,last_items=items||retained where business_id=p_business and user_id=p_user;
 return n;
end $function$;

CREATE OR REPLACE FUNCTION public.configure_attention(p_business uuid, p_user uuid, p_enabled boolean, p_expected boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare current_enabled boolean;
begin
 perform 1 from public.business_users where business_id=p_business and user_id=p_user for key share;
 if not found then raise exception 'unauthorized'; end if;
 if p_enabled is null or p_expected is null then raise exception 'invalid_preference'; end if;
 insert into public.business_attention_preferences(business_id,user_id) values(p_business,p_user) on conflict do nothing;
 select enabled into current_enabled from public.business_attention_preferences where business_id=p_business and user_id=p_user for update;
 if current_enabled is distinct from p_expected then raise exception 'stale_preference'; end if;
 update public.business_attention_preferences set enabled=p_enabled,
   preference_revision=preference_revision+case when current_enabled<>p_enabled then 1 else 0 end,
   last_items=case when p_enabled then last_items else coalesce((select jsonb_agg(x) from jsonb_array_elements(last_items) x
     where x->>'kind' not in ('unanswered_customer','stalled_order')),'[]') end
  where business_id=p_business and user_id=p_user;
 if not p_enabled then
  update public.business_attention_episodes set stopped_at=clock_timestamp()
   where business_id=p_business and user_id=p_user and resolved_at is null and stopped_at is null;
 end if;
end $function$;

CREATE OR REPLACE FUNCTION public.attention_item_fingerprint(item jsonb)
 RETURNS text
 LANGUAGE sql
 IMMUTABLE STRICT
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 select case when item->>'kind' in ('unanswered_customer','stalled_order') then md5(item->>'id')
   else md5(coalesce(item->>'title', '') || E'\n' || coalesce(item->>'detail', '')) end
$function$;

CREATE OR REPLACE FUNCTION public.record_attention_impressions(p_business uuid, p_user uuid, p_items jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare enabled text[];
begin
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>15 then raise exception 'invalid_impressions'; end if;
 select attention_detectors into enabled from public.businesses where id=p_business for share;
 perform 1 from public.business_users where business_id=p_business and user_id=p_user for key share;
 if not found then return; end if;
 insert into public.business_attention_impressions(business_id,user_id,source_id,kind)
 select p_business,p_user,i->>'id',i->>'kind' from jsonb_array_elements(p_items) i where (i->>'kind')=any(enabled)
   and public.business_module_allowed(p_business,case i->>'kind' when 'stalled_order' then 'orders' else 'inbox' end)
 on conflict do nothing;
end $function$;

CREATE OR REPLACE FUNCTION public.record_detector_feedback(p_business uuid, p_user uuid, p_revision bigint, p_choice jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
begin
 perform 1 from public.businesses where id=p_business and attention_detector_revision=p_revision
   and (p_choice->>'kind')=any(attention_detectors) for share;
 if not found then return false; end if;
 perform 1 from public.business_users where business_id=p_business and user_id=p_user for key share;
 if not found then return false; end if;
 if not public.business_module_allowed(p_business,case p_choice->>'kind' when 'stalled_order' then 'orders' else 'inbox' end)
 then return false; end if;
 -- A verified action also establishes a Home impression if the render beacon arrives afterwards.
 insert into public.business_attention_impressions(business_id,user_id,source_id,kind)
 values(p_business,p_user,p_choice->>'source_id',p_choice->>'kind') on conflict do nothing;
 insert into public.business_attention_feedback(business_id,user_id,source_id,kind,state,reason,fingerprint,snoozed_until)
 values(p_business,p_user,p_choice->>'source_id',p_choice->>'kind',p_choice->>'state',p_choice->>'reason',p_choice->>'fingerprint',
   (p_choice->>'snoozed_until')::timestamptz);
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.record_reading_feedback(p_business uuid, p_user uuid, p_reading uuid, p_source text, p_choice text)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  if not public.business_module_allowed(p_business, case split_part(p_source, ':', 1) when 'order' then 'orders' else 'inbox' end)
  then return false; end if;
  insert into public.business_attention_reading_feedback(business_id, user_id, reading_id, choice)
  values (p_business, p_user, p_reading, p_choice) on conflict do nothing;
  return true;
end $function$;

CREATE OR REPLACE FUNCTION public.attention_reading_value(p_since timestamp with time zone, p_business uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 with readings as (
  select r.id, r.business_id, r.source_id, r.origin, r.outcome, r.created_at,
   case split_part(r.source_id, ':', 1) when 'order' then 'stalled_order' else 'unanswered_customer' end as kind,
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
$function$;

CREATE OR REPLACE FUNCTION public.allowed_business_modules(p_business uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select coalesce(array_agg(m),array[]::text[]) from unnest(array['dashboard','inbox','activity','reports','products','services','orders','bookings','calendar','catalogs','customers','agents','knowledge','workflows','sources','channels','instagram','whatsapp','settings']) m
 where business_module_allowed(p_business,m)
$function$;

CREATE OR REPLACE FUNCTION public.business_module_allowed(p_business uuid, p_module text)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select exists(select 1 from businesses where id=p_business)
 and p_module=any(array['dashboard','inbox','activity','reports','products','services','orders','bookings','calendar','catalogs','customers','agents','knowledge','workflows','sources','channels','instagram','whatsapp','settings'])
$function$;

CREATE OR REPLACE FUNCTION public.assistant_analytics(p_business uuid, p_metric text, p_from timestamp with time zone, p_to timestamp with time zone, p_timezone text, p_group text, p_filters jsonb, p_sort text, p_limit integer)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  v_tz text; v_since timestamptz; v_until timestamptz; v_result jsonb;
  v_status text := p_filters->>'status'; v_channel text := p_filters->>'channel'; v_currency text := p_filters->>'currency';
  v_qstatus text := p_filters->>'question_status'; v_bstatus text := p_filters->>'booking_status';
  v_cover timestamptz;
  -- Distinct customers per group (a customer asking twice counts once).
  v_distinct boolean := p_metric in ('questions.customers', 'products.presented', 'products.referenced', 'products.requested');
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
      'customers.ordering', 'messages.inbound', 'questions.asked', 'questions.customers', 'products.presented', 'products.referenced', 'products.requested',
      'bookings.created', 'bookings.scheduled')
    then raise exception 'analytics_unknown_metric'; end if;
  if p_group is not null and p_group not in ('day', 'week', 'month', 'status', 'product', 'customer', 'channel', 'currency', 'customer_kind',
      'question_status', 'booking_status', 'question') then raise exception 'analytics_invalid_group'; end if;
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
  -- Platform history, verified in production on 2026-12-11, from the start of the day (Europe/Tirane) it began:
  -- customer questions are recorded since knowledge requests exist (20261201120000; first row 2026-12-01 10:12 UTC).
  v_cover := greatest(v_since, case when p_metric in ('questions.asked', 'questions.customers') then '2026-12-01T00:00:00+01'::timestamptz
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
        when 'status' then f.k_status when 'question_status' then f.k_status when 'booking_status' then f.k_status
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
end $function$;

drop function public.inbox_row_signals(uuid, uuid[]);
CREATE OR REPLACE FUNCTION public.inbox_row_signals(p_business uuid, p_conversations uuid[])
 RETURNS TABLE(conversation_id uuid, last_customer_at timestamp with time zone, last_reply_at timestamp with time zone, has_phone boolean, has_email boolean, order_count integer, customer_linked boolean)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
  select
    c.id,
    inbound.at,
    reply.at,
    coalesce(nullif(btrim(cu.phone), '') is not null, false)
      or coalesce(p.profile -> 'phone' ->> 'validated' = 'true', false)
      or exists (
        select 1 from messages m
        cross join lateral regexp_matches(coalesce(m.body, ''), '\+?\d[\d\s().-]{7,}\d', 'g') as found(parts)
        where m.conversation_id = c.id and m.business_id = p_business
          and m.direction = 'inbound' and m.source = 'customer'
          and length(regexp_replace(found.parts[1], '\D', '', 'g')) >= 9),
    coalesce(p.profile -> 'email' ->> 'validated' = 'true', false)
      or exists (
        select 1 from messages m
        where m.conversation_id = c.id and m.business_id = p_business
          and m.direction = 'inbound' and m.source = 'customer'
          and m.body ~ '[[:alnum:]_.+-]+@[[:alnum:]_-]+(\.[[:alnum:]_-]+)+'),
    (select count(*)::integer from orders o
      where o.business_id = p_business and o.status not in ('draft', 'failed')
        and (o.conversation_id = c.id or (cu.id is not null and o.customer_id = cu.id))),
    cu.id is not null and cu.archived_at is null
  from conversations c
  left join customers cu on cu.id = c.customer_id and cu.business_id = p_business
  left join conversation_profiles p
    on p.business_id = p_business and p.channel = c.channel
   and p.participant_id = case c.channel when 'whatsapp' then c.whatsapp_participant_id else c.instagram_participant_id end
  left join lateral (
    select m.created_at as at from messages m
    where m.conversation_id = c.id and m.business_id = p_business
      and m.direction = 'inbound' and m.source = 'customer'
    order by m.created_at desc limit 1
  ) inbound on true
  left join lateral (
    select m.created_at as at from messages m
    where m.conversation_id = c.id and m.business_id = p_business
      and m.direction = 'outbound' and m.source in ('agent', 'staff')
      and (m.delivery_status is null or m.delivery_status in ('sent', 'delivered', 'read', 'uncertain'))
    order by m.created_at desc limit 1
  ) reply on true
  where c.business_id = p_business and c.id = any(p_conversations)
$function$;
revoke all on function public.inbox_row_signals(uuid, uuid[]) from public, anon, authenticated;
grant execute on function public.inbox_row_signals(uuid, uuid[]) to service_role;

drop function public.marketing_eligible(uuid, uuid, integer, text, text);
CREATE OR REPLACE FUNCTION public.marketing_eligible(p_business uuid, p_conversation uuid, p_hours integer, p_orders text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare c conversations; pref marketing_preferences; conn uuid; participant text; identity text; days integer;
begin
 select * into c from conversations where id=p_conversation and business_id=p_business;
 if not found then return 'missing'; end if;
 conn:=coalesce(c.whatsapp_connection_id,c.instagram_connection_id);
 participant:=case when c.channel='whatsapp' then c.whatsapp_participant_id else c.instagram_participant_id end;
 if conn is null or participant is null or not (exists(select 1 from instagram_connections where id=conn and business_id=p_business and status='connected') or exists(select 1 from whatsapp_connections where id=conn and business_id=p_business and status='connected')) then return 'disconnected'; end if;
 if c.last_inbound_at is null or c.last_inbound_at<clock_timestamp()-make_interval(hours=>least(p_hours,23)) or c.last_inbound_at>clock_timestamp() then return 'window_closed'; end if;
 if not exists(select 1 from messages where conversation_id=c.id and business_id=p_business and direction='inbound' and source='customer' and external_message_id is not null and marketing_inbound_at>=clock_timestamp()-make_interval(hours=>least(p_hours,23)) and marketing_inbound_at<=clock_timestamp()) then return 'no_inbound'; end if;
 if c.customer_id is not null and exists(select 1 from customers where id=c.customer_id and (business_id<>p_business or archived_at is not null)) then return 'archived'; end if;
 select * into pref from marketing_preferences where business_id=p_business and connection_id=conn and participant_id=participant;
 if not found then return 'no_consent'; end if;
 if pref.status='unsubscribed' then return 'unsubscribed'; end if;
 if pref.review_pending then return 'review_pending'; end if;
 if pref.status<>'subscribed' then return 'no_consent'; end if;
 identity:=coalesce(c.customer_id::text,conn::text||':'||participant);
 select frequency_days into days from marketing_settings where business_id=p_business;
 if exists(select 1 from marketing_campaign_recipients r where r.business_id=p_business
 and (r.identity_key=identity or r.connection_id=conn and r.participant_id=participant)
 and r.status in ('sending','sent','uncertain') and r.started_at>now()-make_interval(days=>coalesce(days,7))) then return 'frequency'; end if;
 if p_orders='with' and not exists(select 1 from orders o where o.business_id=p_business and (o.conversation_id=c.id or o.customer_id=c.customer_id)) then return 'orders_filter'; end if;
 if p_orders='without' and exists(select 1 from orders o where o.business_id=p_business and (o.conversation_id=c.id or o.customer_id=c.customer_id)) then return 'orders_filter'; end if;
 if p_orders in ('30','90') and not exists(select 1 from orders o where o.business_id=p_business and (o.conversation_id=c.id or o.customer_id=c.customer_id) and o.created_at>now()-make_interval(days=>p_orders::integer)) then return 'orders_filter'; end if;
 return null;
end $function$;
revoke all on function public.marketing_eligible(uuid, uuid, integer, text) from public, anon, authenticated;
grant execute on function public.marketing_eligible(uuid, uuid, integer, text) to service_role;

CREATE OR REPLACE FUNCTION public.begin_marketing_send(p_recipient uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare r marketing_campaign_recipients; c marketing_campaigns; s marketing_settings; a jsonb; skip_reason text; msg uuid; h integer; identity text;
begin
 select * into r from marketing_campaign_recipients where id=p_recipient;
 if not found then return null; end if;
 -- One business-wide rate/frequency boundary, including competing campaigns.
 perform pg_advisory_xact_lock(hashtextextended(r.business_id::text,431));
 select * into c from marketing_campaigns where id=r.campaign_id for update;
 select * into r from marketing_campaign_recipients where id=p_recipient for update;
 if r.status<>'pending' or c.status<>'running' or c.confirmed_by is null then return null; end if;
 if not exists(select 1 from marketing_control where singleton and enabled) then
  update marketing_campaigns set status='paused',reason='globally_disabled' where id=c.id; return null;
 end if;
 select * into s from marketing_settings where business_id=c.business_id;
 if not found or not s.enabled or not exists(select 1 from business_users where business_id=c.business_id and user_id=c.confirmed_by and role='owner') then
  update marketing_campaigns set status='paused',reason='authorization_changed' where id=c.id; return null;
 end if;
 if exists(select 1 from marketing_campaigns where business_id=c.business_id and next_send_at>clock_timestamp()) then return null; end if;
 h:=extract(hour from clock_timestamp() at time zone s.timezone);
 if c.expires_at<=now() then skip_reason:='campaign_expired';
 elsif c.offer_expires_at<=now() then skip_reason:='offer_expired';
 elsif h<s.start_hour or h>=s.end_hour then skip_reason:='quiet_hours';
 else
  perform 1 from marketing_preferences where connection_id=r.connection_id and participant_id=r.participant_id for update;
  skip_reason:=marketing_eligible(c.business_id,r.conversation_id,c.hours,c.orders_filter);
 end if;
 if skip_reason is not null then
  update marketing_campaign_recipients set status='skipped',reason=skip_reason,finished_at=now() where id=r.id; return null;
 end if;
 -- Protect the frozen recipient against a conversation relink or identity change.
 if not exists(select 1 from conversations where id=r.conversation_id and business_id=r.business_id and channel=c.channel
  and coalesce(whatsapp_connection_id,instagram_connection_id)=r.connection_id and coalesce(whatsapp_participant_id,instagram_participant_id)=r.participant_id
  and customer_id is not distinct from r.customer_id) then
  update marketing_campaign_recipients set status='skipped',reason='identity_changed',finished_at=now() where id=r.id; return null;
 end if;
 -- Normal inbound replies take precedence.
 if exists(select 1 from workflow_inbound_queue where business_id=c.business_id and status in ('queued','processing','prepared','sending')) then return null; end if;
 a:=business_allowance(c.business_id);
 if (a->>'available')::bigint<=0 then update marketing_campaigns set status='paused',reason='quota' where id=c.id; return null; end if;
 insert into message_allowance_reservations(campaign_recipient_id,business_id,period_start,bucket)
 values(r.id,c.business_id,(a->>'periodStart')::timestamptz,case when (a->>'used')::bigint+(a->>'reserved')::bigint<(a->>'limit')::bigint then 'monthly' else 'extra' end);
 insert into messages(business_id,conversation_id,direction,source,body,delivery_status,sent_via,campaign_id,campaign_name,instagram_connection_id,whatsapp_connection_id)
 values(r.business_id,r.conversation_id,'outbound','staff',r.body,'sending','campaign',c.id,c.name,
 case when c.channel='instagram' then r.connection_id end,case when c.channel='whatsapp' then r.connection_id end) returning id into msg;
 update marketing_campaigns set next_send_at=clock_timestamp()+interval '1 second' where id=c.id;
 update marketing_campaign_recipients set status='sending',started_at=now(),token=gen_random_uuid(),message_id=msg where id=r.id returning * into r;
 return to_jsonb(r)||jsonb_build_object('channel',c.channel);
end $function$;

CREATE OR REPLACE FUNCTION public.prepare_marketing_campaign(p_business uuid, p_user uuid, p_input jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare campaign marketing_campaigns; c conversations; person text; rendered text; identity text; bizname text; total integer:=0; max_recipients integer; why text; exclusions jsonb:='{}';
begin
 if not exists(select 1 from business_users where business_id=p_business and user_id=p_user) then raise exception 'forbidden'; end if;
 if not exists(select 1 from marketing_settings where business_id=p_business and enabled) then raise exception 'disabled'; end if;
 max_recipients:=(p_input->>'maxRecipients')::integer;
 if p_input->>'testConversationId' is not null then
  if not exists(select 1 from business_users where business_id=p_business and user_id=p_user and role='owner') then raise exception 'owner_required'; end if;
  if not exists(select 1 from conversations where id=(p_input->>'testConversationId')::uuid and business_id=p_business and channel=p_input->>'channel') then raise exception 'invalid_input'; end if;
  max_recipients:=1;
 end if;
 if max_recipients is null or max_recipients not between 1 and 500 then raise exception 'recipient_limit'; end if;
 insert into marketing_campaigns(business_id,created_by,name,channel,body,terms,offer_expires_at,hours,orders_filter,is_test)
 values(p_business,p_user,p_input->>'name',p_input->>'channel',p_input->>'body',coalesce(p_input->>'terms',''),nullif(p_input->>'offerExpiresAt','')::timestamptz,(p_input->>'hours')::integer,p_input->>'orders',p_input->>'testConversationId' is not null) returning * into campaign;
 if campaign.offer_expires_at is not null and campaign.offer_expires_at<=now() then raise exception 'offer_expired'; end if;
 select name into bizname from businesses where id=p_business;
 for c in select * from conversations where business_id=p_business and channel=campaign.channel and (p_input->>'testConversationId' is null or id=(p_input->>'testConversationId')::uuid) and last_inbound_at>=now()-interval '23 hours' order by last_inbound_at desc,id loop
  why:=marketing_eligible(p_business,c.id,campaign.hours,campaign.orders_filter);
  if why is null and total>=max_recipients then why:='recipient_limit'; end if;
  if why is not null then exclusions:=jsonb_set(exclusions,array[why],to_jsonb(coalesce((exclusions->>why)::integer,0)+1)); continue; end if;
  person:=coalesce(nullif(c.participant_display_name,''),nullif(c.participant_username,''),'klient');
  identity:=coalesce(c.customer_id::text,coalesce(c.whatsapp_connection_id,c.instagram_connection_id)::text||':'||coalesce(c.whatsapp_participant_id,c.instagram_participant_id));
  rendered:=replace(replace(campaign.body,'{{emri}}',person),'{{biznesi}}',bizname)
   ||case when campaign.terms<>'' then E'\n\n'||replace(replace(campaign.terms,'{{emri}}',person),'{{biznesi}}',bizname) else '' end||E'\n\nShkruaj STOP që të mos marrësh më oferta.';
  if (campaign.channel='instagram' and octet_length(rendered)>1000) or (campaign.channel='whatsapp' and length(rendered)>4096) then raise exception 'rendered_message_too_long'; end if;
  insert into marketing_campaign_recipients(campaign_id,business_id,conversation_id,connection_id,participant_id,customer_id,identity_key,name,body)
  values(campaign.id,p_business,c.id,coalesce(c.whatsapp_connection_id,c.instagram_connection_id),coalesce(c.whatsapp_participant_id,c.instagram_participant_id),c.customer_id,identity,person,rendered) on conflict do nothing;
  if found then total:=total+1; else exclusions:=jsonb_set(exclusions,array['duplicate'],to_jsonb(coalesce((exclusions->>'duplicate')::integer,0)+1)); end if;
 end loop;
 update marketing_campaigns set excluded=exclusions where id=campaign.id;
 return campaign.id;
end $function$;

-- 3. The detector's own records (readings, choices and notices about a lead item).
delete from public.business_attention_understandings where source_id like 'lead:%';
delete from public.business_attention_reading_claims where source_id like 'lead:%';
delete from public.business_attention_feedback where source_id like 'lead:%';
delete from public.business_attention_impressions where source_id like 'lead:%';
delete from public.business_attention_episodes where source_id like 'lead:%';
delete from public.business_attention_events where source_id like 'lead:%';

alter table public.businesses drop constraint attention_detector_ids, drop constraint attention_auto_reading_kinds,
  add constraint attention_detector_ids check (array_position(attention_detectors, null) is null
    and attention_detectors <@ array['unanswered_customer', 'stalled_order'] and cardinality(attention_detectors) <= 2),
  add constraint attention_auto_reading_kinds check (array_position(attention_auto_reading, null) is null
    and attention_auto_reading <@ array['unanswered_customer', 'stalled_order'] and cardinality(attention_auto_reading) <= 2);
alter table public.business_attention_understandings drop constraint business_attention_understandings_source_id_check,
  add constraint business_attention_understandings_source_id_check check (source_id ~ '^(unanswered|order):[0-9a-f-]{36}$');
alter table public.business_attention_reading_claims drop constraint business_attention_reading_claims_source_id_check,
  add constraint business_attention_reading_claims_source_id_check check (source_id ~ '^(unanswered|order):[0-9a-f-]{36}$');

-- 4. The data (the index and the checks on these columns go with them).
alter table public.conversations drop column lead_status, drop column lead_interest, drop column lead_at, drop column lead_status_changed_at;
alter table public.marketing_campaigns drop column lead_filter;
alter table public.businesses drop column lead_settings;

notify pgrst, 'reload schema';
commit;
