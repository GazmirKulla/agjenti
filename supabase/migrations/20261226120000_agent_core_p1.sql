-- Agent Core P1 (docs/research/agent-core-intelligence-audit/07): expand-only, compatible with the app in production.
-- 1. businesses.agent_behavior accepts two more owner settings, both optional (absent = today's behaviour):
--    derivedAnswers (boolean): whether the agent may give an answer it works out from the sources, said as an estimate;
--    priceNegotiation ('fixed' | 'ask_owner'): what the agent says when a customer asks for a discount.
--    behavior.set in apply_agent_configuration_change accepts them (the function is otherwise production's, 26 Dec 2026).
-- 2. record_knowledge_gap accepts p_gap.more: up to 3 further questions of the same turn, recorded in the same
--    transaction as the first (commit_process_knowledge_gap and finish_process_panel_chat call it unchanged).
-- No data is changed; no business's settings change.
-- Rollback: first remove derivedAnswers/priceNegotiation from stored behaviour (if any), then restore the check from
-- 20261205200000_name_from_channel.sql and the two functions from their production definitions dumped before this
-- migration: docs/research/agent-core-intelligence-audit/rollback/{apply_cfg.sql,record_knowledge_gap.sql}.
-- Applied to production on 2026-12-13 (schema_migrations is not kept up to date since 20261123120000).
begin;
set local lock_timeout='5s';
alter table public.businesses drop constraint businesses_agent_behavior_check;
alter table public.businesses add constraint businesses_agent_behavior_check check (jsonb_typeof(agent_behavior)='object'
 and (not agent_behavior ? 'voice' or jsonb_typeof(agent_behavior->'voice')='boolean')
 and (not agent_behavior ? 'escalation' or agent_behavior->>'escalation' in ('handoff','notify','off'))
 and (not agent_behavior ? 'missingKnowledge' or agent_behavior->>'missingKnowledge' in ('wait','acknowledge','handoff'))
 and (not agent_behavior ? 'orders' or jsonb_typeof(agent_behavior->'orders')='boolean')
 and (not agent_behavior ? 'nameFromChannel' or jsonb_typeof(agent_behavior->'nameFromChannel')='boolean')
 and (not agent_behavior ? 'derivedAnswers' or jsonb_typeof(agent_behavior->'derivedAnswers')='boolean')
 and (not agent_behavior ? 'priceNegotiation' or agent_behavior->>'priceNegotiation' in ('fixed','ask_owner'))
 and (agent_behavior - array['voice','escalation','missingKnowledge','orders','nameFromChannel','derivedAnswers','priceNegotiation'])='{}'::jsonb);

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
   or (c ? 'orders' and jsonb_typeof(c->'orders')<>'boolean')
   or (c ? 'nameFromChannel' and jsonb_typeof(c->'nameFromChannel')<>'boolean')
   or (c ? 'derivedAnswers' and jsonb_typeof(c->'derivedAnswers')<>'boolean')
   or (c ? 'priceNegotiation' and coalesce(c->>'priceNegotiation','') not in ('fixed','ask_owner'))
   or (c-'type'-'voice'-'escalation'-'missingKnowledge'-'orders'-'nameFromChannel'-'derivedAnswers'-'priceNegotiation')<>'{}'::jsonb then raise exception 'invalid_configuration_change'; end if;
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

CREATE OR REPLACE FUNCTION public.record_knowledge_gap(p_business uuid, p_conversation uuid, p_job bigint, p_gap jsonb, p_message uuid, p_acknowledged boolean, p_handoff boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare v_request uuid; v_question text; v_created boolean:=false; v_link uuid; v_more jsonb:='[]'::jsonb; v_extra jsonb;
begin
 -- Further questions of the same turn (p_gap.more, at most 3) are recorded in the same transaction, each like the first;
 -- only the first carries the acknowledgement. A caller that sends no "more" gets exactly the earlier behaviour.
 if jsonb_typeof(p_gap) = 'object' and p_gap ? 'more' then
  if jsonb_typeof(p_gap->'more') is distinct from 'array' or jsonb_array_length(p_gap->'more')>3 then raise exception 'invalid_knowledge_gap'; end if;
  for v_extra in select value from jsonb_array_elements(p_gap->'more') loop
   if jsonb_typeof(v_extra) is distinct from 'object' or v_extra ? 'more' then raise exception 'invalid_knowledge_gap'; end if;
   v_more:=v_more||jsonb_build_array(public.record_knowledge_gap(p_business,p_conversation,p_job,v_extra,p_message,false,p_handoff));
  end loop;
  p_gap:=p_gap-'more';
 end if;
 if jsonb_typeof(p_gap) is distinct from 'object' or (p_gap-'question'-'requestId')<>'{}'::jsonb then raise exception 'invalid_knowledge_gap'; end if;
 v_question:=btrim(coalesce(p_gap->>'question',''));
 if length(v_question) not between 1 and 500 then raise exception 'invalid_knowledge_gap'; end if;
 if nullif(p_gap->>'requestId','') is not null then
  begin v_request:=(p_gap->>'requestId')::uuid; exception when others then raise exception 'invalid_knowledge_gap'; end;
  perform 1 from public.knowledge_requests where id=v_request and business_id=p_business and status='open' for update;
  if not found then v_request:=null; end if;
 end if;
 if p_message is not null and not exists(select 1 from public.messages where id=p_message and business_id=p_business
   and conversation_id=p_conversation and direction='inbound') then raise exception 'invalid_knowledge_gap'; end if;
 if v_request is null then
  insert into public.knowledge_requests(business_id,question) values(p_business,v_question) returning id into v_request;
  v_created:=true;
 end if;
 insert into public.knowledge_request_conversations(request_id,business_id,conversation_id,message_id,job_id,status,acknowledged_at)
 values(v_request,p_business,p_conversation,p_message,p_job,case when p_handoff then 'handed_off' else 'waiting' end,case when p_acknowledged then now() end)
 on conflict (request_id,conversation_id) do update set
  message_id=coalesce(excluded.message_id,public.knowledge_request_conversations.message_id), job_id=excluded.job_id, status=excluded.status,
  acknowledged_at=coalesce(public.knowledge_request_conversations.acknowledged_at,excluded.acknowledged_at), updated_at=now()
 returning id into v_link;
 return jsonb_build_object('requestId',v_request,'created',v_created,'linkId',v_link)||case when jsonb_array_length(v_more)>0 then jsonb_build_object('more',v_more) else '{}'::jsonb end;
end $function$;

revoke all on function public.record_knowledge_gap(uuid,uuid,bigint,jsonb,uuid,boolean,boolean) from public, anon, authenticated;
grant execute on function public.record_knowledge_gap(uuid,uuid,bigint,jsonb,uuid,boolean,boolean) to service_role;
revoke all on function public.apply_agent_configuration_change(uuid,uuid,jsonb) from public, anon, authenticated;
grant execute on function public.apply_agent_configuration_change(uuid,uuid,jsonb) to service_role;
commit;
