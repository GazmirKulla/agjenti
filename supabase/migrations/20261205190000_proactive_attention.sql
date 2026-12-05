-- Local Phase 1. Existing businesses start with no detectors; enabling one requires an audited admin decision.
begin;
set local lock_timeout='5s';
alter table public.businesses add column attention_detectors text[] not null default '{}',
  add column attention_detector_revision bigint not null default 0,
  add constraint attention_detector_ids check (array_position(attention_detectors,null) is null
    and attention_detectors <@ array['waiting_lead','unanswered_customer','stalled_order'] and cardinality(attention_detectors)<=3);
alter table public.benchmark_failure_cases drop constraint benchmark_failure_cases_subsystem_check,
  add constraint benchmark_failure_cases_subsystem_check check (subsystem in ('customer','assistant','knowledge','discovery','workflow','learning','catalog','attention'));

create view public.latest_attention_feedback with (security_invoker=true) as
 select distinct on (business_id,user_id,source_id) * from public.business_attention_feedback
 order by business_id,user_id,source_id,created_at desc,id desc;
revoke all on public.latest_attention_feedback from public,anon,authenticated;
grant select on public.latest_attention_feedback to service_role;

alter table public.business_attention_preferences add column preference_revision bigint not null default 0;
alter table public.business_attention_events add column monitor_kind text;
create index attention_monitor_owner_day on public.business_attention_events(user_id,created_at) where monitor_kind is not null;

create table public.business_attention_impressions (
 business_id uuid not null references public.businesses on delete cascade, user_id uuid not null references auth.users on delete cascade,
 source_id text not null, kind text not null, day date not null default ((now() at time zone 'UTC')::date),
 primary key(business_id,user_id,source_id,day)
);
create table public.business_attention_episodes (
 id bigint generated always as identity primary key,
 business_id uuid not null references public.businesses on delete cascade, user_id uuid not null references auth.users on delete cascade,
 source_id text not null, kind text not null, observed_at timestamptz not null default clock_timestamp(),
 resolved_at timestamptz, stopped_at timestamptz, check (resolved_at is null or stopped_at is null)
);
create unique index attention_episode_open on public.business_attention_episodes(business_id,user_id,source_id)
 where resolved_at is null and stopped_at is null;
alter table public.business_attention_impressions enable row level security;
alter table public.business_attention_episodes enable row level security;
revoke all on public.business_attention_impressions,public.business_attention_episodes from public,anon,authenticated;
grant all on public.business_attention_impressions,public.business_attention_episodes to service_role;

-- Even an authenticated platform administrator must use the server mutation so the audit is atomic.
create function public.guard_attention_detectors() returns trigger language plpgsql set search_path=pg_catalog,pg_temp as $$
begin
 if current_user in ('authenticated','anon','service_role') and
   (case when tg_op='INSERT' then cardinality(new.attention_detectors)>0 or new.attention_detector_revision<>0
    else new.attention_detectors is distinct from old.attention_detectors or new.attention_detector_revision<>old.attention_detector_revision end)
 then raise exception 'attention_configuration_requires_admin_rpc'; end if;
 return new;
end $$;
create trigger attention_configuration_guard before insert or update of attention_detectors,attention_detector_revision on public.businesses
 for each row execute function public.guard_attention_detectors();

create function public.set_attention_detectors(p_business uuid,p_user uuid,p_detectors text[],p_expected bigint)
returns bigint language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare current_row public.businesses; selected text[]; changed text;
begin
 perform 1 from public.platform_admins where user_id=p_user for key share;
 if not found then raise exception 'unauthorized'; end if;
 if p_detectors is null or array_position(p_detectors,null) is not null or not p_detectors <@ array['waiting_lead','unanswered_customer','stalled_order']
 then raise exception 'invalid_detectors'; end if;
 select array(select distinct d from unnest(p_detectors) d order by d) into selected;
 select * into strict current_row from public.businesses where id=p_business for update;
 if current_row.attention_detector_revision is distinct from p_expected then raise exception 'stale_configuration'; end if;
 if current_row.attention_detectors=selected then return p_expected; end if;
 update public.businesses set attention_detectors=selected, attention_detector_revision=p_expected+1 where id=p_business;
 for changed in select d from unnest(array['waiting_lead','unanswered_customer','stalled_order']) d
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
end $$;

create or replace function public.configure_attention(p_business uuid,p_user uuid,p_enabled boolean,p_expected boolean) returns void
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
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
     where x->>'kind' not in ('waiting_lead','unanswered_customer','stalled_order')),'[]') end
  where business_id=p_business and user_id=p_user;
 if not p_enabled then
  update public.business_attention_episodes set stopped_at=clock_timestamp()
   where business_id=p_business and user_id=p_user and resolved_at is null and stopped_at is null;
 end if;
end $$;

-- A pilot owner's choice must still belong to the same enrollment when it is saved.
create function public.record_detector_feedback(p_business uuid,p_user uuid,p_revision bigint,p_choice jsonb) returns boolean
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 perform 1 from public.businesses where id=p_business and attention_detector_revision=p_revision
   and (p_choice->>'kind')=any(attention_detectors) for share;
 if not found then return false; end if;
 perform 1 from public.business_users where business_id=p_business and user_id=p_user for key share;
 if not found then return false; end if;
 if not public.business_module_allowed(p_business,case p_choice->>'kind' when 'waiting_lead' then 'leads' when 'stalled_order' then 'orders' else 'inbox' end)
 then return false; end if;
 -- A verified action also establishes a Home impression if the render beacon arrives afterwards.
 insert into public.business_attention_impressions(business_id,user_id,source_id,kind)
 values(p_business,p_user,p_choice->>'source_id',p_choice->>'kind') on conflict do nothing;
 insert into public.business_attention_feedback(business_id,user_id,source_id,kind,state,reason,fingerprint,snoozed_until)
 values(p_business,p_user,p_choice->>'source_id',p_choice->>'kind',p_choice->>'state',p_choice->>'reason',p_choice->>'fingerprint',
   (p_choice->>'snoozed_until')::timestamptz);
 return true;
end $$;
revoke all on function public.record_detector_feedback(uuid,uuid,bigint,jsonb) from public,anon,authenticated;
grant execute on function public.record_detector_feedback(uuid,uuid,bigint,jsonb) to service_role;

create function public.record_attention_impressions(p_business uuid,p_user uuid,p_items jsonb) returns void
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare enabled text[];
begin
 if jsonb_typeof(p_items) is distinct from 'array' or jsonb_array_length(p_items)>15 then raise exception 'invalid_impressions'; end if;
 select attention_detectors into enabled from public.businesses where id=p_business for share;
 perform 1 from public.business_users where business_id=p_business and user_id=p_user for key share;
 if not found then return; end if;
 insert into public.business_attention_impressions(business_id,user_id,source_id,kind)
 select p_business,p_user,i->>'id',i->>'kind' from jsonb_array_elements(p_items) i where (i->>'kind')=any(enabled)
   and public.business_module_allowed(p_business,case i->>'kind' when 'waiting_lead' then 'leads' when 'stalled_order' then 'orders' else 'inbox' end)
 on conflict do nothing;
end $$;

-- Aggregate Phase 0 signals change when their evidence text changes. Phase 1 identities are per object.
create function public.attention_item_fingerprint(item jsonb) returns text language sql immutable strict
set search_path=pg_catalog,pg_temp as $$
 select case when item->>'kind' in ('waiting_lead','unanswered_customer','stalled_order') then md5(item->>'id')
   else md5(coalesce(item->>'title', '') || E'\n' || coalesce(item->>'detail', '')) end
$$;
revoke all on function public.attention_item_fingerprint(jsonb) from public,anon,authenticated;
grant execute on function public.attention_item_fingerprint(jsonb) to service_role;

-- New readers submit a complete checkpoint and candidate IDs. Legacy callers submit an array and cannot
-- speak for detector observations. The owner lock serializes the UTC daily quota even across businesses.
create or replace function public.record_attention_check(p_business uuid,p_user uuid,p_items jsonb) returns integer
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare
 pref public.business_attention_preferences; business public.businesses;
 detector_kinds constant text[] := array['waiting_lead','unanswered_customer','stalled_order'];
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
       public.business_module_allowed(p_business,case d when 'waiting_lead' then 'leads' when 'stalled_order' then 'orders' else 'inbox' end)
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
       or not public.business_module_allowed(p_business,case item->>'kind' when 'waiting_lead' then 'leads' when 'stalled_order' then 'orders' else 'inbox' end)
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
end $$;

revoke all on function public.set_attention_detectors(uuid,uuid,text[],bigint),public.record_attention_impressions(uuid,uuid,jsonb),
 public.guard_attention_detectors() from public,anon,authenticated;
grant execute on function public.set_attention_detectors(uuid,uuid,text[],bigint), public.record_attention_impressions(uuid,uuid,jsonb) to service_role;
-- Cohort = monitored episodes first observed in this period. Deactivation censors an episode.
create function public.attention_pilot_metrics(p_since timestamptz,p_business uuid) returns jsonb
language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
 with feedback as (
  select kind,state,reason,count(*) as total from public.business_attention_feedback
  where created_at>=p_since and (p_business is null or business_id=p_business) group by kind,state,reason
 ), episodes as (
  select kind,count(*) filter(where stopped_at is null) as observed,count(resolved_at) as resolved,
   percentile_cont(0.5) within group(order by extract(epoch from resolved_at-observed_at)/3600) as median_hours
  from public.business_attention_episodes where observed_at>=p_since and (p_business is null or business_id=p_business) group by kind
 ), impressions as (
  select i.kind,count(*) as shown,count(*) filter(where exists(
    select 1 from public.business_attention_feedback f where f.business_id=i.business_id and f.user_id=i.user_id
      and f.source_id=i.source_id and f.kind=i.kind and f.state='dismissed' and f.reason='incorrect'
      and f.created_at>=i.day::timestamp at time zone 'UTC' and f.created_at<(i.day+1)::timestamp at time zone 'UTC'
   )) as incorrect_shown from public.business_attention_impressions i where i.day>=(p_since at time zone 'UTC')::date
   and (p_business is null or i.business_id=p_business) group by i.kind
 ), detectors as (
  select kind,coalesce(shown,0) as shown,coalesce(incorrect_shown,0) as incorrect_shown,coalesce(observed,0) as observed,coalesce(resolved,0) as resolved,median_hours
  from episodes full join impressions using(kind)
 ), daily as (
  select (created_at at time zone 'UTC')::date as day,user_id,count(*) as notices from public.business_attention_events
  where monitor_kind is not null and created_at>=p_since and (p_business is null or business_id=p_business)
  group by 1,2
 )
 select jsonb_build_object('feedback',coalesce((select jsonb_agg(feedback) from feedback),'[]'),
  'detectors',coalesce((select jsonb_agg(detectors order by kind) from detectors),'[]'),
  'daily',coalesce((select jsonb_agg(daily order by day desc,user_id) from daily),'[]'))
$$;
revoke all on function public.attention_pilot_metrics(timestamptz,uuid) from public,anon,authenticated;
grant execute on function public.attention_pilot_metrics(timestamptz,uuid) to service_role;
notify pgrst,'reload schema';
commit;
