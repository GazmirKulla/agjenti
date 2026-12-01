-- Live sources, step 1: a knowledge entry can name a public page the Agent reads its current value from.
--
-- * knowledge_entries.live_source = {url, purpose, maxAgeMinutes, publisher}: what is read (the owner's words), the
--   public page the platform's web search chose for it and who publishes it, and how old a read may be. The owner
--   never types the address: the server only accepts one its own search found and verified. Part of the knowledge: saved by knowledge.save (an edit that does
--   not name it keeps it), in the configuration version and restored with it.
-- * knowledge_live_reads: the latest read of each source (normalized page text, when, ok/failed with a code). A cache,
--   not configuration: it is never versioned. Claimed with a lease by claim_live_source_reads, written back by
--   record_live_source_read; failures back off. Nothing here is sent to customers yet (step 2).
--
-- Deploy: apply before the release that reads live sources. Rollback: recreate apply_agent_configuration_change from
-- 20261201150000, agent_configuration_snapshot and revert_agent_configuration from 20261130200000, drop the two
-- functions, the table and the column.
begin;

create function public.valid_live_source(p jsonb) returns boolean
language sql immutable set search_path=pg_catalog as $$
 select coalesce(jsonb_typeof(p)='object'
  and (p - array['url','purpose','maxAgeMinutes','publisher'])='{}'::jsonb
  and (not p ? 'publisher' or jsonb_typeof(p->'publisher')='string' and length(btrim(p->>'publisher')) between 1 and 120)
  and jsonb_typeof(p->'url')='string' and length(p->>'url') between 10 and 2000 and (p->>'url') ~* '^https?://[^\s/@]+(/\S*)?$'
  and jsonb_typeof(p->'purpose')='string' and length(btrim(p->>'purpose')) between 3 and 300
  and jsonb_typeof(p->'maxAgeMinutes')='number' and (p->>'maxAgeMinutes')::numeric in (60,360,1440,10080), false)
$$;

alter table public.knowledge_entries add column live_source jsonb check (live_source is null or public.valid_live_source(live_source));

create table public.knowledge_live_reads (
 knowledge_entry_id uuid primary key references public.knowledge_entries(id) on delete cascade,
 business_id uuid not null references public.businesses(id) on delete cascade,
 url text not null,
 status text not null default 'pending' check (status in ('pending','ok','failed')),
 error_code text check (error_code is null or length(error_code)<=80),
 content text check (content is null or length(content)<=200000),
 content_digest text,
 read_at timestamptz,
 attempted_at timestamptz,
 failures integer not null default 0,
 lease_token uuid,
 leased_until timestamptz
);
create index knowledge_live_reads_business on public.knowledge_live_reads(business_id);
alter table public.knowledge_live_reads enable row level security;
revoke all on public.knowledge_live_reads from public,anon,authenticated;
grant select on public.knowledge_live_reads to authenticated;
grant all on public.knowledge_live_reads to service_role;
create policy "tenant select knowledge live reads" on public.knowledge_live_reads for select to authenticated using (public.is_business_member(business_id));

-- Sources whose read is missing, for another address, or older than allowed; failures wait longer each time (max 6 h).
create function public.claim_live_source_reads(p_limit integer, p_entry uuid default null)
returns table(knowledge_entry_id uuid, business_id uuid, url text, purpose text, lease_token uuid)
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
#variable_conflict use_column
declare e record; v_token uuid;
begin
 for e in select k.id, k.business_id, k.live_source->>'url' as url, k.live_source->>'purpose' as purpose
  from public.knowledge_entries k left join public.knowledge_live_reads r on r.knowledge_entry_id=k.id
  where k.live_source is not null and k.is_active and (p_entry is null or k.id=p_entry)
   and (r.knowledge_entry_id is null or r.url is distinct from k.live_source->>'url'
    or (r.leased_until is null or r.leased_until<clock_timestamp())
     and (r.status='ok' and r.read_at<clock_timestamp()-make_interval(mins=>(k.live_source->>'maxAgeMinutes')::integer)
      or r.status<>'ok' and coalesce(r.attempted_at,'-infinity')<clock_timestamp()-least(interval '6 hours',interval '5 minutes'*power(2,least(r.failures,8)))))
  order by r.read_at nulls first limit greatest(1,least(coalesce(p_limit,10),50))
  for update of k skip locked
 loop
  v_token:=gen_random_uuid();
  insert into public.knowledge_live_reads(knowledge_entry_id,business_id,url,status,lease_token,leased_until,attempted_at)
  values(e.id,e.business_id,e.url,'pending',v_token,clock_timestamp()+interval '2 minutes',clock_timestamp())
  on conflict (knowledge_entry_id) do update set url=excluded.url,lease_token=v_token,leased_until=excluded.leased_until,attempted_at=excluded.attempted_at,
   status=case when public.knowledge_live_reads.url is distinct from excluded.url then 'pending' else public.knowledge_live_reads.status end,
   content=case when public.knowledge_live_reads.url is distinct from excluded.url then null else public.knowledge_live_reads.content end,
   failures=case when public.knowledge_live_reads.url is distinct from excluded.url then 0 else public.knowledge_live_reads.failures end;
  knowledge_entry_id:=e.id; business_id:=e.business_id; url:=e.url; purpose:=e.purpose; lease_token:=v_token;
  return next;
 end loop;
end $$;
revoke all on function public.claim_live_source_reads(integer,uuid) from public,anon,authenticated;
grant execute on function public.claim_live_source_reads(integer,uuid) to service_role;

-- The read, only by the lease holder and only for the address it was claimed for. A failed read keeps the last good text.
create function public.record_live_source_read(p_entry uuid, p_token uuid, p_url text, p_ok boolean, p_content text, p_error text)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 if p_ok and (p_content is null or length(p_content) not between 1 and 200000) then raise exception 'invalid_live_read'; end if;
 update public.knowledge_live_reads set
  status=case when p_ok then 'ok' else 'failed' end,
  content=case when p_ok then p_content else content end,
  content_digest=case when p_ok then md5(p_content) else content_digest end,
  read_at=case when p_ok then clock_timestamp() else read_at end,
  error_code=case when p_ok then null else left(coalesce(p_error,'unknown'),80) end,
  failures=case when p_ok then 0 else failures+1 end,
  lease_token=null, leased_until=null
 where knowledge_entry_id=p_entry and lease_token=p_token and url=p_url;
 if not found then raise exception 'live_read_lease_lost'; end if;
end $$;
revoke all on function public.record_live_source_read(uuid,uuid,text,boolean,text,text) from public,anon,authenticated;
grant execute on function public.record_live_source_read(uuid,uuid,text,boolean,text,text) to service_role;

CREATE OR REPLACE FUNCTION public.apply_agent_configuration_change(p_business uuid, p_user uuid, c jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare v_id uuid; k public.knowledge_entries; a public.ai_agents; t public.agent_training_memories; s public.booking_services; kr public.knowledge_requests;
 v_text text; v_body text; v_comm jsonb; v_active boolean; v_ids jsonb; n integer;
begin
 if jsonb_typeof(c) is distinct from 'object' or jsonb_typeof(c->'type') is distinct from 'string' then raise exception 'invalid_configuration_change'; end if;
 if c->>'type' not in ('calendar.agent_booking','behavior.set','profile.set') then
  begin v_id:=(c->>'id')::uuid; exception when others then raise exception 'invalid_configuration_change'; end;
  if v_id is null then raise exception 'invalid_configuration_change'; end if;
 end if;
 case c->>'type'
 when 'knowledge.save' then
  v_text:=btrim(coalesce(c->>'title','')); v_body:=btrim(coalesce(c->>'body',''));
  if length(v_text) not between 1 and 8000 or length(v_body) not between 1 and 8000 or c->>'intent_key'='service'
   or (c ? 'is_active' and jsonb_typeof(c->'is_active')<>'boolean') then raise exception 'invalid_configuration_change'; end if;
  select * into k from public.knowledge_entries where id=v_id for update;
  if found then
   if k.business_id<>p_business or k.intent_key='service' then raise exception 'configuration_target_missing'; end if;
   if c ? 'expected' and k.updated_at is distinct from (c->>'expected')::timestamptz then raise exception 'stale_configuration_target'; end if;
   -- A live source changes only when the change names it (null removes it); an edit of the text keeps it.
   update public.knowledge_entries set title=v_text, body=v_body, format='markdown', is_active=coalesce((c->>'is_active')::boolean,k.is_active),
    live_source=case when c ? 'live_source' then nullif(c->'live_source','null'::jsonb) else k.live_source end,
    owner_edited_at=case when coalesce((c->>'owner')::boolean,false) then clock_timestamp() else owner_edited_at end,
    updated_at=greatest(clock_timestamp(),k.updated_at+interval '1 microsecond') where id=v_id;
  else
   if c->>'expected' is not null then raise exception 'stale_configuration_target'; end if;
   insert into public.knowledge_entries(id,business_id,title,body,intent_key,is_active,format,source,live_source)
    values(v_id,p_business,v_text,v_body,nullif(c->>'intent_key',''),coalesce((c->>'is_active')::boolean,true),'markdown',
     coalesce(c->'source',jsonb_build_object('kind','owner','capturedAt',clock_timestamp())),nullif(c->'live_source','null'::jsonb));
  end if;
 when 'knowledge.active' then
  if jsonb_typeof(c->'is_active')<>'boolean' then raise exception 'invalid_configuration_change'; end if;
  select * into k from public.knowledge_entries where id=v_id and business_id=p_business and intent_key is distinct from 'service' for update;
  if not found then raise exception 'configuration_target_missing'; end if;
  if c ? 'expected' and k.updated_at is distinct from (c->>'expected')::timestamptz then raise exception 'stale_configuration_target'; end if;
  update public.knowledge_entries set is_active=(c->>'is_active')::boolean, updated_at=greatest(clock_timestamp(),k.updated_at+interval '1 microsecond') where id=v_id;
 when 'knowledge.delete' then
  select * into k from public.knowledge_entries where id=v_id and business_id=p_business and intent_key is distinct from 'service' for update;
  if not found then raise exception 'configuration_target_missing'; end if;
  if c ? 'expected' and k.updated_at is distinct from (c->>'expected')::timestamptz then raise exception 'stale_configuration_target'; end if;
  delete from public.knowledge_entries where id=v_id;
 when 'agent.update' then
  select * into a from public.ai_agents where id=v_id and business_id=p_business for update;
  if not found then raise exception 'configuration_target_missing'; end if;
  if c ? 'expected' and a.updated_at is distinct from (c->>'expected')::timestamptz then raise exception 'stale_configuration_target'; end if;
  v_text:=btrim(coalesce(c->>'instructions',a.instructions)); v_comm:=coalesce(c->'communication',a.communication);
  if length(v_text) not between 1 and 8000 or not public.valid_agent_communication(v_comm) then raise exception 'invalid_configuration_change'; end if;
  update public.ai_agents set instructions=v_text, communication=v_comm, updated_at=greatest(clock_timestamp(),a.updated_at+interval '1 microsecond') where id=v_id;
 when 'agent.draft' then
  select * into a from public.ai_agents where id=v_id and business_id=p_business for update;
  if not found then raise exception 'configuration_target_missing'; end if;
  if c ? 'expected' and a.updated_at is distinct from (c->>'expected')::timestamptz then raise exception 'stale_configuration_target'; end if;
  if a.configuration_draft is null then raise exception 'stale_configuration_target'; end if;
  if c->>'action'='apply' then
   if (a.configuration_draft->>'baseRevision')::bigint<>a.configuration_revision then raise exception 'stale_agent_draft'; end if;
   update public.ai_agents set instructions=configuration_draft->>'instructions', communication=configuration_draft->'communication', configuration_draft=null,
    updated_at=greatest(clock_timestamp(),a.updated_at+interval '1 microsecond') where id=v_id;
  elsif c->>'action'='discard' then
   update public.ai_agents set configuration_draft=null, updated_at=greatest(clock_timestamp(),a.updated_at+interval '1 microsecond') where id=v_id;
  else raise exception 'invalid_configuration_change'; end if;
 when 'behavior.set' then
  if (c ? 'voice' and jsonb_typeof(c->'voice')<>'boolean') or (c ? 'escalation' and coalesce(c->>'escalation','') not in ('handoff','notify','off'))
   or (c ? 'missingKnowledge' and coalesce(c->>'missingKnowledge','') not in ('wait','acknowledge','handoff'))
   or (c-'type'-'voice'-'escalation'-'missingKnowledge')<>'{}'::jsonb then raise exception 'invalid_configuration_change'; end if;
  update public.businesses set agent_behavior=coalesce(agent_behavior,'{}'::jsonb)||(c-'type'), updated_at=clock_timestamp() where id=p_business;
 when 'knowledge_request.answer' then
  -- The owner's answer to a question customers asked: as business knowledge (saved by a knowledge.save earlier in this
  -- same change), only for the customers who wait on it, or dismissed. Answered requests resume the waiting chats.
  if coalesce(c->>'scope','') not in ('business','customer','dismiss') or (c-'type'-'id'-'scope'-'answer'-'knowledge')<>'{}'::jsonb
   then raise exception 'invalid_configuration_change'; end if;
  select * into kr from public.knowledge_requests where id=v_id and business_id=p_business for update;
  if not found then raise exception 'configuration_target_missing'; end if;
  if kr.status<>'open' then raise exception 'stale_configuration_target'; end if;
  if c->>'scope'='dismiss' then
   if c ? 'answer' or c ? 'knowledge' then raise exception 'invalid_configuration_change'; end if;
   update public.knowledge_requests set status='dismissed',answered_by=p_user,resolved_at=clock_timestamp(),updated_at=clock_timestamp() where id=v_id;
   update public.knowledge_request_conversations set status='cancelled',updated_at=clock_timestamp() where request_id=v_id and status='waiting';
  else
   v_body:=btrim(coalesce(c->>'answer',''));
   if length(v_body) not between 1 and 8000 then raise exception 'invalid_configuration_change'; end if;
   if c->>'scope'='business' then
    if not exists(select 1 from public.knowledge_entries where id=(c->>'knowledge')::uuid and business_id=p_business and is_active)
     then raise exception 'invalid_configuration_change'; end if;
   elsif c ? 'knowledge' then raise exception 'invalid_configuration_change'; end if;
   update public.knowledge_requests set status='answered',answer=v_body,scope=c->>'scope',
    knowledge_entry_id=case when c->>'scope'='business' then (c->>'knowledge')::uuid end,
    answered_by=p_user,resolved_at=clock_timestamp(),updated_at=clock_timestamp() where id=v_id;
   perform public.enqueue_knowledge_resumes(p_business,v_id);
  end if;
 when 'profile.set' then
  -- The whole public profile as the owner saw it change; the stamp guards a parallel edit.
  if not public.valid_business_profile(c->'profile') then raise exception 'invalid_configuration_change'; end if;
  if c ? 'expected' and (select public_profile_updated_at from public.businesses where id=p_business) is distinct from (c->>'expected')::timestamptz then raise exception 'stale_configuration_target'; end if;
  update public.businesses set public_profile=c->'profile', public_profile_updated_at=greatest(clock_timestamp(),public_profile_updated_at+interval '1 microsecond'), updated_at=clock_timestamp()
   where id=p_business and public_profile is distinct from c->'profile';
 when 'service.booking' then
  if jsonb_typeof(c->'booking_enabled')<>'boolean' then raise exception 'invalid_configuration_change'; end if;
  select * into s from public.booking_services where id=v_id and business_id=p_business for update;
  if not found then raise exception 'configuration_target_missing'; end if;
  if c ? 'expected' and s.updated_at is distinct from (c->>'expected')::timestamptz then raise exception 'stale_configuration_target'; end if;
  update public.booking_services set booking_enabled=(c->>'booking_enabled')::boolean, updated_at=greatest(clock_timestamp(),s.updated_at+interval '1 microsecond') where id=v_id;
 when 'calendar.agent_booking' then
  if jsonb_typeof(c->'enabled')<>'boolean' then raise exception 'invalid_configuration_change'; end if;
  update public.business_calendar_settings set agent_booking_enabled=(c->>'enabled')::boolean, updated_at=clock_timestamp() where business_id=p_business;
  get diagnostics n=row_count;
  if n=0 then raise exception 'calendar_missing'; end if;
 when 'training.save' then
  if coalesce(c->>'kind','') not in ('style','example','workflow') or length(btrim(coalesce(c->>'instruction',''))) not between 1 and 1500 then raise exception 'invalid_configuration_change'; end if;
  -- A lesson tied to a linear workflow or its step is refused, as before the columns were dropped.
  if c->>'workflow_id' is not null then raise exception 'training_workflow_tenant'; end if;
  if c->>'step_key' is not null then raise exception 'training_step_missing'; end if;
  select * into t from public.agent_training_memories where id=v_id for update;
  if found then
   if t.business_id<>p_business then raise exception 'configuration_target_missing'; end if;
   if c ? 'expected_revision' and t.revision<>(c->>'expected_revision')::integer then raise exception 'stale_configuration_target'; end if;
   update public.agent_training_memories set kind=c->>'kind', instruction=btrim(c->>'instruction'), customer_message=coalesce(c->>'customer_message',''),
    desired_response=coalesce(c->>'desired_response',''),
    visual_flow_id=c->>'visual_flow_id', visual_node_id=c->>'visual_node_id', is_active=coalesce((c->>'is_active')::boolean,t.is_active), updated_by=p_user where id=v_id;
  else
   if c->>'expected_revision' is not null then raise exception 'stale_configuration_target'; end if;
   insert into public.agent_training_memories(id,business_id,kind,instruction,customer_message,desired_response,visual_flow_id,visual_node_id,is_active,source,created_by,updated_by)
    values(v_id,p_business,c->>'kind',btrim(c->>'instruction'),coalesce(c->>'customer_message',''),coalesce(c->>'desired_response',''),
     c->>'visual_flow_id',c->>'visual_node_id',coalesce((c->>'is_active')::boolean,true),coalesce(c->>'source','manual'),p_user,p_user);
  end if;
 when 'training.active' then
  if jsonb_typeof(c->'is_active')<>'boolean' then raise exception 'invalid_configuration_change'; end if;
  select * into t from public.agent_training_memories where id=v_id and business_id=p_business for update;
  if not found then raise exception 'configuration_target_missing'; end if;
  if c ? 'expected_revision' and t.revision<>(c->>'expected_revision')::integer then raise exception 'stale_configuration_target'; end if;
  update public.agent_training_memories set is_active=(c->>'is_active')::boolean, updated_by=p_user where id=v_id;
 when 'training.delete' then
  select * into t from public.agent_training_memories where id=v_id and business_id=p_business for update;
  if not found then raise exception 'configuration_target_missing'; end if;
  if c ? 'expected_revision' and t.revision<>(c->>'expected_revision')::integer then raise exception 'stale_configuration_target'; end if;
  delete from public.agent_training_memories where id=v_id;
 when 'proposal.decide' then
  -- A source proposal: decided once, against the content the owner reviewed; the decision is kept on the proposal.
  if coalesce(c->>'decision','') not in ('accept','reject') or c->>'expected' is null then raise exception 'invalid_configuration_change'; end if;
  perform 1 from public.business_discovery_jobs where business_id=p_business and status='completed'
   and checkpoint->'review'->>'status'='pending' and checkpoint->'review'->'knowledgeIds' ? v_id::text for update;
  if not found then raise exception 'proposal_not_pending'; end if;
  select * into k from public.knowledge_entries where id=v_id and business_id=p_business and not is_active for update;
  if not found or k.updated_at is distinct from (c->>'expected')::timestamptz then raise exception 'stale_configuration_target'; end if;
  if c->>'decision'='accept' then
   v_text:=btrim(coalesce(c->>'title',k.title)); v_body:=btrim(coalesce(c->>'body',k.body));
   if length(v_text) not between 2 and 500 or length(v_body) not between 2 and 8000 then raise exception 'invalid_configuration_change'; end if;
   update public.knowledge_entries set is_active=true, title=v_text, body=v_body,
    owner_edited_at=case when v_text<>k.title or v_body<>k.body then clock_timestamp() else owner_edited_at end,
    updated_at=greatest(clock_timestamp(),k.updated_at+interval '1 microsecond') where id=v_id;
  else
   delete from public.knowledge_entries where id=v_id;
  end if;
  update public.business_discovery_jobs set checkpoint=jsonb_set(jsonb_set(checkpoint,'{review,knowledgeIds}',
    coalesce((select jsonb_agg(x) from jsonb_array_elements(checkpoint->'review'->'knowledgeIds') x where x<>to_jsonb(v_id::text)),'[]'::jsonb)),
    '{review,decisions}', coalesce(checkpoint->'review'->'decisions','{}'::jsonb)||jsonb_build_object(v_id::text,jsonb_build_object('decision',c->>'decision','at',clock_timestamp(),'by',p_user))),
    updated_at=clock_timestamp()
   where business_id=p_business and status='completed' and checkpoint->'review'->>'status'='pending' and checkpoint->'review'->'knowledgeIds' ? v_id::text;
 else raise exception 'invalid_configuration_change';
 end case;
end $function$;



CREATE OR REPLACE FUNCTION public.agent_configuration_snapshot(p_business uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 with pending as (
  select jsonb_array_elements_text(j.checkpoint->'review'->'knowledgeIds') as id
  from public.business_discovery_jobs j
  where j.business_id=p_business and j.status='completed' and j.checkpoint->'review'->>'status'='pending'
 )
 select jsonb_build_object(
  'knowledge', coalesce((select jsonb_agg(jsonb_build_object('id',k.id,'title',k.title,'body',k.body,'intent_key',k.intent_key,
     'is_active',k.is_active,'format',k.format,'sort_order',k.sort_order)
     -- Only when set, so versions saved before live sources keep comparing equal.
     || case when k.live_source is not null then jsonb_build_object('live_source',k.live_source) else '{}'::jsonb end order by k.id)
    from public.knowledge_entries k where k.business_id=p_business and k.intent_key is distinct from 'service'
    and (k.is_active or k.id::text not in (select id from pending where id is not null))), '[]'::jsonb),
  'agents', coalesce((select jsonb_agg(jsonb_build_object('id',a.id,'instructions',a.instructions,'communication',a.communication) order by a.id)
    from public.ai_agents a where a.business_id=p_business), '[]'::jsonb),
  'behavior', (select coalesce(b.agent_behavior,'{}'::jsonb) from public.businesses b where b.id=p_business),
  'profile', (select b.public_profile from public.businesses b where b.id=p_business),
  'services', coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'booking_enabled',s.booking_enabled) order by s.id)
    from public.booking_services s where s.business_id=p_business), '[]'::jsonb),
  'calendar', (select jsonb_build_object('agent_booking_enabled',c.agent_booking_enabled) from public.business_calendar_settings c where c.business_id=p_business),
  'training', coalesce((select jsonb_agg(jsonb_build_object('id',t.id,'kind',t.kind,'instruction',t.instruction,'customer_message',t.customer_message,
     'desired_response',t.desired_response,'workflow_id',null::uuid,'step_key',null::text,'visual_flow_id',t.visual_flow_id,
     'visual_node_id',t.visual_node_id,'is_active',t.is_active) order by t.id)
    from public.agent_training_memories t where t.business_id=p_business), '[]'::jsonb))
$function$;


CREATE OR REPLACE FUNCTION public.revert_agent_configuration(p_business uuid, p_user uuid, p_request uuid, p_base bigint, p_revision bigint)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare v_fingerprint text; prior public.agent_configuration_requests; v_current bigint; s jsonb; x jsonb; v_result jsonb; n integer;
begin
 perform public.assert_business_operator(p_business,p_user);
 if p_request is null or p_revision is null then raise exception 'invalid_configuration_change'; end if;
 perform pg_advisory_xact_lock(hashtextextended('agent_configuration:'||p_business::text, 0));
 v_fingerprint:=md5('revert|'||p_revision::text||'|'||coalesce(p_base::text,''));
 select * into prior from public.agent_configuration_requests where business_id=p_business and request_id=p_request;
 if found then
  if prior.fingerprint<>v_fingerprint then raise exception 'configuration_request_conflict'; end if;
  return prior.result||jsonb_build_object('replayed',true);
 end if;
 select coalesce(max(revision),0) into v_current from public.agent_configuration_snapshots where business_id=p_business;
 if p_base is not null and p_base<>v_current then raise exception 'stale_configuration'; end if;
 if p_revision>=v_current then raise exception 'configuration_version_current'; end if;
 select snapshot into s from public.agent_configuration_snapshots where business_id=p_business and revision=p_revision;
 if not found then raise exception 'configuration_version_missing'; end if;
 -- Everything the version names must still be here, or no part is restored.
 if exists(select 1 from jsonb_array_elements(s->'agents') a where not exists(select 1 from public.ai_agents where id=(a->>'id')::uuid and business_id=p_business))
  or exists(select 1 from jsonb_array_elements(s->'services') v where not exists(select 1 from public.booking_services where id=(v->>'id')::uuid and business_id=p_business))
  or exists(select 1 from jsonb_array_elements(s->'knowledge') v join public.knowledge_entries k on k.id=(v->>'id')::uuid where k.business_id<>p_business or k.intent_key='service')
  or exists(select 1 from jsonb_array_elements(s->'training') v join public.agent_training_memories t on t.id=(v->>'id')::uuid where t.business_id<>p_business)
  or (jsonb_typeof(s->'calendar')='object' and not exists(select 1 from public.business_calendar_settings where business_id=p_business))
 then raise exception 'configuration_target_missing'; end if;
 for x in select value from jsonb_array_elements(s->'knowledge') loop
  -- A version without live_source had none: restoring it removes a source added later.
  insert into public.knowledge_entries(id,business_id,title,body,intent_key,is_active,format,source,sort_order,live_source)
   values((x->>'id')::uuid,p_business,x->>'title',x->>'body',x->>'intent_key',(x->>'is_active')::boolean,coalesce(x->>'format','markdown'),coalesce(x->'source','{"kind":"owner"}'::jsonb),coalesce((x->>'sort_order')::integer,0),nullif(x->'live_source','null'::jsonb))
  on conflict (id) do update set title=excluded.title, body=excluded.body, is_active=excluded.is_active, format=excluded.format, live_source=excluded.live_source,
   updated_at=greatest(clock_timestamp(),public.knowledge_entries.updated_at+interval '1 microsecond')
  where public.knowledge_entries.business_id=p_business;
 end loop;
 update public.knowledge_entries set is_active=false, updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
  where business_id=p_business and is_active and intent_key is distinct from 'service'
  and id::text not in (select v->>'id' from jsonb_array_elements(s->'knowledge') v);
 for x in select value from jsonb_array_elements(s->'agents') loop
  update public.ai_agents set instructions=x->>'instructions', communication=x->'communication', updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
   where id=(x->>'id')::uuid and business_id=p_business and (instructions is distinct from x->>'instructions' or communication is distinct from x->'communication');
 end loop;
 update public.businesses set agent_behavior=s->'behavior', updated_at=clock_timestamp() where id=p_business and agent_behavior is distinct from s->'behavior' and s->'behavior' is not null;
 if jsonb_typeof(s->'profile')='object' then
  update public.businesses set public_profile=s->'profile', public_profile_updated_at=greatest(clock_timestamp(),public_profile_updated_at+interval '1 microsecond'), updated_at=clock_timestamp()
   where id=p_business and public_profile is distinct from s->'profile';
 end if;
 for x in select value from jsonb_array_elements(s->'services') loop
  update public.booking_services set booking_enabled=(x->>'booking_enabled')::boolean, updated_at=greatest(clock_timestamp(),updated_at+interval '1 microsecond')
   where id=(x->>'id')::uuid and business_id=p_business and booking_enabled is distinct from (x->>'booking_enabled')::boolean;
 end loop;
 if jsonb_typeof(s->'calendar')='object' then
  update public.business_calendar_settings set agent_booking_enabled=(s->'calendar'->>'agent_booking_enabled')::boolean, updated_at=clock_timestamp()
   where business_id=p_business and agent_booking_enabled is distinct from (s->'calendar'->>'agent_booking_enabled')::boolean;
 end if;
 for x in select value from jsonb_array_elements(s->'training') loop
  insert into public.agent_training_memories(id,business_id,kind,instruction,customer_message,desired_response,visual_flow_id,visual_node_id,is_active,source,created_by,updated_by)
   values((x->>'id')::uuid,p_business,x->>'kind',x->>'instruction',coalesce(x->>'customer_message',''),coalesce(x->>'desired_response',''),
    x->>'visual_flow_id',x->>'visual_node_id',(x->>'is_active')::boolean,'manual',p_user,p_user)
  on conflict (id) do update set kind=excluded.kind, instruction=excluded.instruction, customer_message=excluded.customer_message, desired_response=excluded.desired_response,
   visual_flow_id=excluded.visual_flow_id, visual_node_id=excluded.visual_node_id, is_active=excluded.is_active, updated_by=p_user
  where public.agent_training_memories.business_id=p_business;
 end loop;
 update public.agent_training_memories set is_active=false, updated_by=p_user
  where business_id=p_business and is_active and id::text not in (select v->>'id' from jsonb_array_elements(s->'training') v);
 v_result:=public.record_agent_configuration_version(p_business,p_user,'revert','U rikthye versioni '||p_revision::text,'[]'::jsonb);
 insert into public.agent_configuration_requests(business_id,request_id,fingerprint,result) values(p_business,p_request,v_fingerprint,v_result);
 return v_result||jsonb_build_object('restored',p_revision);
end $function$;


notify pgrst, 'reload schema';
commit;
