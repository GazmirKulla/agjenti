-- The pilot metrics count only choices made by a member of the business. A platform admin can open any business and,
-- for the kinds written outside record_detector_feedback, could record a choice there; on 5 Dec one such dismissal
-- (a non-member admin, operation_plan) was counted. The app now refuses those writes; this keeps any earlier row out.
-- Impressions, episodes and notices are written only for members (record_attention_impressions, record_attention_check).
-- Rollback: re-run the attention_pilot_metrics definition from 20261205190000_proactive_attention.sql.
begin;
create or replace function public.attention_pilot_metrics(p_since timestamptz,p_business uuid) returns jsonb
language sql stable security invoker set search_path=pg_catalog,pg_temp as $$
 with member_feedback as (
  select f.* from public.business_attention_feedback f
  where exists(select 1 from public.business_users bu where bu.business_id=f.business_id and bu.user_id=f.user_id)
 ), feedback as (
  select kind,state,reason,count(*) as total from member_feedback
  where created_at>=p_since and (p_business is null or business_id=p_business) group by kind,state,reason
 ), episodes as (
  select kind,count(*) filter(where stopped_at is null) as observed,count(resolved_at) as resolved,
   percentile_cont(0.5) within group(order by extract(epoch from resolved_at-observed_at)/3600) as median_hours
  from public.business_attention_episodes where observed_at>=p_since and (p_business is null or business_id=p_business) group by kind
 ), impressions as (
  select i.kind,count(*) as shown,count(*) filter(where exists(
    select 1 from member_feedback f where f.business_id=i.business_id and f.user_id=i.user_id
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
commit;
notify pgrst,'reload schema';
