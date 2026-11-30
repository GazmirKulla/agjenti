-- Drop the last columns of the linear workflows: conversation_states.workflow_id,
-- agent_training_memories.workflow_id/step_key and assistant_workflow_changes.workflow_id. All are empty and,
-- since f64224d, read by no code. conversation_states.step_key stays: the runtime still uses it.
-- agent_configuration_snapshot keeps the two keys (always empty) so saved configuration versions keep their shape,
-- and a change that still names a workflow or step is refused with the codes used before.
-- Rollback: add the columns back as nullable (uuid / text); there is no data to restore.

do $$ begin
 if exists(select 1 from public.conversation_states where workflow_id is not null)
  or exists(select 1 from public.agent_training_memories where workflow_id is not null or step_key is not null)
  or exists(select 1 from public.assistant_workflow_changes where workflow_id is not null)
 then raise exception 'workflow_columns_not_empty'; end if;
end $$;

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
     'is_active',k.is_active,'format',k.format,'sort_order',k.sort_order) order by k.id)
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

CREATE OR REPLACE FUNCTION public.apply_agent_configuration_change(p_business uuid, p_user uuid, c jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare v_id uuid; k public.knowledge_entries; a public.ai_agents; t public.agent_training_memories; s public.booking_services;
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
   update public.knowledge_entries set title=v_text, body=v_body, format='markdown', is_active=coalesce((c->>'is_active')::boolean,k.is_active),
    owner_edited_at=case when coalesce((c->>'owner')::boolean,false) then clock_timestamp() else owner_edited_at end,
    updated_at=greatest(clock_timestamp(),k.updated_at+interval '1 microsecond') where id=v_id;
  else
   if c->>'expected' is not null then raise exception 'stale_configuration_target'; end if;
   insert into public.knowledge_entries(id,business_id,title,body,intent_key,is_active,format,source)
    values(v_id,p_business,v_text,v_body,nullif(c->>'intent_key',''),coalesce((c->>'is_active')::boolean,true),'markdown',
     coalesce(c->'source',jsonb_build_object('kind','owner','capturedAt',clock_timestamp())));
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
   or (c-'type'-'voice'-'escalation')<>'{}'::jsonb then raise exception 'invalid_configuration_change'; end if;
  update public.businesses set agent_behavior=coalesce(agent_behavior,'{}'::jsonb)||(c-'type'), updated_at=clock_timestamp() where id=p_business;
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
  insert into public.knowledge_entries(id,business_id,title,body,intent_key,is_active,format,source,sort_order)
   values((x->>'id')::uuid,p_business,x->>'title',x->>'body',x->>'intent_key',(x->>'is_active')::boolean,coalesce(x->>'format','markdown'),coalesce(x->'source','{"kind":"owner"}'::jsonb),coalesce((x->>'sort_order')::integer,0))
  on conflict (id) do update set title=excluded.title, body=excluded.body, is_active=excluded.is_active, format=excluded.format,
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

CREATE OR REPLACE FUNCTION public.prepare_workflow_reply(p_id bigint, p_token uuid, p_conversation uuid, p_revision integer, p_state jsonb, p_workflow uuid, p_reply text, p_response text, p_handoff boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare job workflow_inbound_queue; current_revision integer; c conversations; enabled boolean;
begin
 select * into job from workflow_inbound_queue where id=p_id and lease_token=p_token and status='processing' and leased_until>now() for update;
 if not found then raise exception 'lease_lost'; end if;
 select * into c from conversations where id=p_conversation and business_id=job.business_id and channel=job.channel and coalesce(whatsapp_participant_id,instagram_participant_id)=job.participant_id and coalesce(whatsapp_connection_id,instagram_connection_id)=job.connection_id for update;
 if not found then raise exception 'invalid_conversation'; end if;
 select coalesce(c.auto_reply,auto_reply,false) into enabled from businesses where id=job.business_id for update;
 if c.status<>'active' or not enabled then
  update workflow_inbound_queue set status='ignored',conversation_id=p_conversation,leased_until=null,error='Staff controls this conversation' where id=p_id;
  return;
 end if;
 -- Linear workflows no longer exist: no conversation is pinned to one.
 if p_workflow is not null then raise exception 'invalid_workflow'; end if;
 select revision into current_revision from conversation_states where conversation_id=p_conversation for update;
 if current_revision is distinct from p_revision then raise exception 'stale_state'; end if;
 update conversation_states set collected=p_state,step_key=p_state->>'step_key',status=case when p_state->>'step_key'='order_ready' then 'ready' else 'in_progress' end,revision=revision+1,updated_at=now() where conversation_id=p_conversation and business_id=job.business_id;
 insert into conversation_profiles(business_id,participant_id,connection_id,channel,profile) values(job.business_id,job.participant_id,job.connection_id,job.channel,coalesce(p_state->'context'->'profile','{}'))
 on conflict(business_id,participant_id,channel) do update set profile=conversation_profiles.profile||excluded.profile,connection_id=excluded.connection_id,updated_at=now();
 update workflow_inbound_queue set status='prepared',conversation_id=p_conversation,reply=p_reply,response_id=p_response,handoff_requested=coalesce(p_handoff,false) where id=p_id;
end $function$;

CREATE OR REPLACE FUNCTION public.finish_panel_chat(p_id bigint, p_token uuid, p_revision integer, p_state jsonb, p_workflow uuid, p_reply text, p_response text, p_result text, p_handoff boolean)
 RETURNS void
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
declare job workflow_inbound_queue; c conversations; current_revision integer;
begin
 select * into job from workflow_inbound_queue where id=p_id and lease_token=p_token and operation_kind='panel' and status='processing' and leased_until>now() for update;
 if not found then raise exception 'lease_lost'; end if;
 select * into c from conversations where id=job.conversation_id and workflow_conversation_matches(conversations,job) for update;
 if not found or c.status<>'active' or c.auto_reply is not true then raise exception 'ownership_lost'; end if;
 select revision into current_revision from conversation_states where conversation_id=c.id and business_id=c.business_id for update;
 if current_revision is distinct from p_revision then raise exception 'stale_state'; end if;
 if p_workflow is not null then raise exception 'invalid_workflow'; end if;
 if p_result is null or p_reply is null or jsonb_typeof(p_state) is distinct from 'object' then raise exception 'panel_invalid_result'; end if;
 update conversation_states set collected=p_state,step_key=p_state->>'step_key',status=case when p_state->>'step_key'='order_ready' then 'ready' else 'in_progress' end,revision=revision+1,updated_at=now() where conversation_id=c.id;
 insert into messages(business_id,conversation_id,direction,source,body,delivery_status)
 values(c.business_id,c.id,'inbound','customer',job.payload->>'message',null),(c.business_id,c.id,'outbound','agent',p_reply,'sent');
 update conversations set last_message_at=now(),last_inbound_at=now(),last_message_preview=left(p_reply,180),openai_previous_response_id=p_response,
 status=case when p_handoff then 'paused' else status end,auto_reply=not p_handoff,updated_at=now() where id=c.id;
 update workflow_inbound_queue set status='sent',reply=p_reply,result_ciphertext=p_result,leased_until=null,error=null where id=job.id;
end $function$;

CREATE OR REPLACE FUNCTION public.commit_process_checkpoint(p_business uuid, p_conversation uuid, p_job bigint, p_token uuid, p_event text, p_event_hash text, p_revision integer, p_state jsonb, p_reply text DEFAULT NULL::text, p_targets jsonb DEFAULT '[]'::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare j public.workflow_inbound_queue; c public.conversations; s public.conversation_states;
 prior public.process_event_receipts; target jsonb; matched boolean; enabled boolean;
begin
 select * into j from public.workflow_inbound_queue where id=p_job and business_id=p_business and lease_token=p_token for update;
 if not found or j.leased_until<=clock_timestamp() or j.leased_until is null or j.status not in ('processing','prepared') then raise exception 'lease_lost'; end if;
 select * into c from public.conversations where id=p_conversation and business_id=p_business
  and public.workflow_conversation_matches(conversations,j) for update;
 if not found then raise exception 'invalid_conversation'; end if;
 select coalesce(c.auto_reply,b.auto_reply,false) into enabled from public.businesses b where id=p_business;
 if c.status<>'active' or not enabled then raise exception 'ownership_lost'; end if;
 select * into s from public.conversation_states where conversation_id=p_conversation and business_id=p_business for update;
 if not found then raise exception 'missing_state'; end if;
 select * into prior from public.process_event_receipts where business_id=p_business and conversation_id=p_conversation and event_id=p_event;
 if found then
  if prior.event_hash is distinct from p_event_hash or prior.job_id<>p_job then raise exception 'event_conflict'; end if;
  return jsonb_build_object('replayed',true,'revision',s.revision,'state',s.collected);
 end if;
 if j.status<>'processing' then raise exception 'reply_already_prepared'; end if;
 if s.revision is distinct from p_revision then raise exception 'stale_state'; end if;
 -- Starting a new schema requires an explicit empty/reset state. Never silently reinterpret legacy progress.
 if s.collected<>'{}'::jsonb and s.collected <> '{"product_id":null,"product_type_id":null,"step_key":"choose_product","fields":{},"customer":{"name":null,"phone":null,"city":null,"address":null}}'::jsonb and s.collected->>'schemaVersion' is distinct from '4' then raise exception 'state_reset_required'; end if;
 if jsonb_typeof(p_state) is distinct from 'object' or p_state->>'schemaVersion' is distinct from '4' or p_state->>'mode' is distinct from 'live'
  or p_state->>'businessId' is distinct from p_business::text or p_state->>'conversationId' is distinct from p_conversation::text
  or (p_state->>'revision')::integer is distinct from p_revision+1
  or jsonb_typeof(p_state->'instances') is distinct from 'object' or jsonb_typeof(p_state->'offers') is distinct from 'object'
  or octet_length(p_state::text)>1048576 then raise exception 'invalid_process_state'; end if;
 if jsonb_typeof(p_targets) is distinct from 'array' or jsonb_array_length(p_targets)>32
  or (p_reply is null and p_targets<>'[]'::jsonb) or (p_reply is not null and length(btrim(p_reply)) not between 1 and 20000) then raise exception 'invalid_process_reply'; end if;
 for target in select value from jsonb_array_elements(p_targets) loop
  if jsonb_typeof(target)<>'string' then raise exception 'invalid_prompt_target'; end if;
  select exists(select 1 from jsonb_each(p_state->'offers') o where o.key=target#>>'{}')
   or exists(select 1 from jsonb_each(p_state->'instances') i where i.value->'wait'->>'id'=target#>>'{}' and i.value->'wait'->>'kind' in ('field','approval')) into matched;
  if not matched then raise exception 'invalid_prompt_target'; end if;
 end loop;
 insert into public.process_event_receipts(business_id,conversation_id,event_id,event_hash,job_id,revision)
  values(p_business,p_conversation,p_event,p_event_hash,p_job,p_revision+1);
 update public.conversation_states set collected=p_state,revision=p_revision+1,step_key=null,status='in_progress',updated_at=now()
  where conversation_id=p_conversation and business_id=p_business;
 if p_reply is not null then
  update public.workflow_inbound_queue set status='prepared',conversation_id=p_conversation,reply=p_reply,process_prompt_targets=p_targets,process_presented_at=null where id=p_job;
 end if;
 return jsonb_build_object('replayed',false,'revision',p_revision+1,'state',p_state);
end $function$;

CREATE OR REPLACE FUNCTION public.validate_agent_training()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
begin
 if tg_op='INSERT' then
  perform 1 from businesses where id=new.business_id for update;
  if (select count(*) from agent_training_memories where business_id=new.business_id)>=200 then raise exception 'training_memory_limit'; end if;
  new.revision:=1;
 else
  if new.business_id<>old.business_id or new.id<>old.id then raise exception 'training_tenant_immutable'; end if;
  new.revision:=old.revision+1;
  new.created_at:=old.created_at; new.created_by:=old.created_by;
 end if;
 new.updated_at:=clock_timestamp();
 return new;
end $function$;

alter table public.conversation_states drop column if exists workflow_id;
alter table public.agent_training_memories drop column if exists step_key;
alter table public.agent_training_memories drop column if exists workflow_id;
alter table public.assistant_workflow_changes drop column if exists workflow_id;
