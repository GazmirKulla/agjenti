-- Missing knowledge: the customer agent may finish a turn without writing to the customer.
--
-- * knowledge_requests: one question for the business owner per missing piece of knowledge ("open" until the
--   owner answers or dismisses it). Several conversations can wait on the same request.
-- * knowledge_request_conversations: which conversation waits on which request, from which stored customer
--   message (a reference, never the text), and what became of it. "Waiting" is derived from these rows; it is not
--   a conversation status, so new customer messages keep being answered normally.
-- * commit_process_knowledge_gap: the turn's process checkpoint and the request in one transaction. Without a
--   reply the job ends as ignored (no outgoing message, nothing to send); with a reply it is prepared as before.
-- * finish_process_panel_chat: the panel's real chat records the same request and may end without a reply.
-- * apply_agent_configuration_change: agent_behavior.missingKnowledge = wait | acknowledge | handoff.
--
-- Deploy: apply before the release that calls commit_process_knowledge_gap; the current release does not read it.
-- Rollback: recreate apply_agent_configuration_change from 20261130200000 and finish_process_panel_chat from
-- 20261106110000, then drop the two functions and two tables below.
begin;

create table public.knowledge_requests (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete cascade,
 question text not null check (length(btrim(question)) between 1 and 500),
 status text not null default 'open' check (status in ('open','answered','dismissed')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 notified_at timestamptz,
 resolved_at timestamptz
);
create index knowledge_requests_open on public.knowledge_requests(business_id, created_at desc) where status='open';

create table public.knowledge_request_conversations (
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null references public.knowledge_requests(id) on delete cascade,
 business_id uuid not null references public.businesses(id) on delete cascade,
 conversation_id uuid not null references public.conversations(id) on delete cascade,
 message_id uuid references public.messages(id) on delete set null,
 job_id bigint,
 status text not null default 'waiting' check (status in ('waiting','handed_off','resumed','answered_by_staff','superseded','window_closed','cancelled')),
 -- When the turn's reply told the customer the business will find out (acknowledge mode); prepared, not delivered.
 acknowledged_at timestamptz,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (request_id, conversation_id)
);
create index knowledge_request_conversations_waiting on public.knowledge_request_conversations(business_id, conversation_id) where status='waiting';
create index knowledge_request_conversations_job on public.knowledge_request_conversations(business_id, conversation_id, job_id);

alter table public.knowledge_requests enable row level security;
alter table public.knowledge_request_conversations enable row level security;
revoke all on public.knowledge_requests, public.knowledge_request_conversations from public, anon, authenticated;
grant select on public.knowledge_requests, public.knowledge_request_conversations to authenticated;
grant all on public.knowledge_requests, public.knowledge_request_conversations to service_role;
create policy "tenant select knowledge requests" on public.knowledge_requests
  for select to authenticated using (public.is_business_member(business_id));
create policy "tenant select knowledge request conversations" on public.knowledge_request_conversations
  for select to authenticated using (public.is_business_member(business_id));

-- p_gap = {"question": text, "requestId": uuid|null}. requestId is one of the open requests the server showed the
-- reply; a request no longer open (answered meanwhile) gets a new one instead of silently attaching to a closed one.
create function public.record_knowledge_gap(p_business uuid, p_conversation uuid, p_job bigint, p_gap jsonb,
  p_message uuid, p_acknowledged boolean, p_handoff boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare v_request uuid; v_question text; v_created boolean:=false; v_link uuid;
begin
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
 return jsonb_build_object('requestId',v_request,'created',v_created,'linkId',v_link);
end $$;
revoke all on function public.record_knowledge_gap(uuid,uuid,bigint,jsonb,uuid,boolean,boolean) from public,anon,authenticated;

create function public.commit_process_knowledge_gap(p_business uuid, p_conversation uuid, p_job bigint, p_token uuid,
  p_event text, p_event_hash text, p_revision integer, p_state jsonb, p_reply text, p_targets jsonb,
  p_gap jsonb, p_message uuid, p_acknowledged boolean, p_handoff boolean)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare receipt jsonb; gap jsonb;
begin
 -- Silence is only for a turn with nothing else to say: no process question or approval waits to be presented.
 if p_reply is null and (p_handoff or p_acknowledged or coalesce(jsonb_array_length(p_targets),0)>0) then raise exception 'invalid_process_reply'; end if;
 receipt:=public.commit_process_checkpoint(p_business,p_conversation,p_job,p_token,p_event,p_event_hash,p_revision,p_state,p_reply,coalesce(p_targets,'[]'::jsonb));
 if (receipt->>'replayed')::boolean then
  select jsonb_build_object('requestId',request_id,'created',false,'linkId',id) into gap from public.knowledge_request_conversations
   where business_id=p_business and conversation_id=p_conversation and job_id=p_job limit 1;
  return receipt || jsonb_build_object('gap',gap);
 end if;
 gap:=public.record_knowledge_gap(p_business,p_conversation,p_job,p_gap,p_message,p_acknowledged,p_handoff);
 -- No outgoing message: the job ends here, the conversation stays active and its next message is claimable.
 if p_reply is null then
  update public.workflow_inbound_queue set status='ignored',conversation_id=p_conversation,leased_until=null,error=null
   where id=p_job and business_id=p_business and lease_token=p_token and status='processing';
  if not found then raise exception 'lease_lost'; end if;
 end if;
 return receipt || jsonb_build_object('gap',gap);
end $$;
revoke all on function public.commit_process_knowledge_gap(uuid,uuid,bigint,uuid,text,text,integer,jsonb,text,jsonb,jsonb,uuid,boolean,boolean) from public,anon,authenticated;
grant execute on function public.commit_process_knowledge_gap(uuid,uuid,bigint,uuid,text,text,integer,jsonb,text,jsonb,jsonb,uuid,boolean,boolean) to service_role;

drop function public.finish_process_panel_chat(bigint,uuid,integer,jsonb,text,text,text,jsonb,text,boolean);
create function public.finish_process_panel_chat(
 p_id bigint,p_token uuid,p_revision integer,p_state jsonb,p_event text,p_event_hash text,
 p_reply text,p_targets jsonb,p_result text,p_handoff boolean default false,p_gap jsonb default null,p_acknowledged boolean default false
) returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare j public.workflow_inbound_queue; receipt jsonb; inbound uuid; gap jsonb;
begin
 select * into j from public.workflow_inbound_queue where id=p_id and lease_token=p_token and operation_kind='panel' for update;
 if not found then raise exception 'lease_lost'; end if;
 if not public.can_use_panel_chat(j.business_id,j.operator_user_id) then raise exception 'panel_forbidden'; end if;
 if j.status='sent' then
  if not exists(select 1 from public.process_event_receipts where business_id=j.business_id and conversation_id=j.conversation_id
   and event_id=p_event and event_hash=p_event_hash and job_id=j.id) then raise exception 'event_conflict'; end if;
  return null;
 end if;
 if p_result is null or length(p_result)>2000000 then raise exception 'panel_invalid_result'; end if;
 if p_reply is null and (p_gap is null or p_handoff or p_acknowledged or coalesce(jsonb_array_length(p_targets),0)>0) then raise exception 'invalid_process_reply'; end if;
 receipt:=public.commit_process_checkpoint(j.business_id,j.conversation_id,j.id,p_token,p_event,p_event_hash,p_revision,p_state,p_reply,p_targets);
 if (receipt->>'replayed')::boolean then raise exception 'unexpected_panel_checkpoint'; end if;
 insert into public.messages(business_id,conversation_id,direction,source,body,delivery_status)
 values(j.business_id,j.conversation_id,'inbound','customer',j.payload->>'message',null) returning id into inbound;
 if p_reply is not null then
  insert into public.messages(business_id,conversation_id,direction,source,body,delivery_status)
  values(j.business_id,j.conversation_id,'outbound','agent',p_reply,'sent');
 end if;
 if p_gap is not null then gap:=public.record_knowledge_gap(j.business_id,j.conversation_id,j.id,p_gap,inbound,p_acknowledged,p_handoff); end if;
 update public.conversations set last_message_at=now(),last_inbound_at=now(),last_message_preview=left(coalesce(p_reply,j.payload->>'message'),180),openai_previous_response_id=null,
 status=case when p_handoff then 'paused' else status end,auto_reply=not p_handoff,updated_at=now()
 where id=j.conversation_id and business_id=j.business_id;
 -- The delivery trigger updates only current, unexpired process targets.
 update public.workflow_inbound_queue set status='sent',result_ciphertext=p_result,leased_until=null,error=null where id=j.id;
 return gap;
end $$;
revoke all on function public.finish_process_panel_chat(bigint,uuid,integer,jsonb,text,text,text,jsonb,text,boolean,jsonb,boolean) from public,anon,authenticated;
grant execute on function public.finish_process_panel_chat(bigint,uuid,integer,jsonb,text,text,text,jsonb,text,boolean,jsonb,boolean) to service_role;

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
   or (c ? 'missingKnowledge' and coalesce(c->>'missingKnowledge','') not in ('wait','acknowledge','handoff'))
   or (c-'type'-'voice'-'escalation'-'missingKnowledge')<>'{}'::jsonb then raise exception 'invalid_configuration_change'; end if;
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


notify pgrst, 'reload schema';
commit;
