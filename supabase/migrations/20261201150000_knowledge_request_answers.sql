-- Missing knowledge, step 2: the owner answers, and the conversations that waited are answered by the Agent.
--
-- * knowledge_requests: the answer, its scope (business: saved as knowledge in the same change; customer: only for
--   the customers who waited on it) and who answered.
-- * apply_agent_configuration_change: change 'knowledge_request.answer' (scope business | customer | dismiss), so the
--   knowledge and the answer are one versioned configuration change. Answering queues one resume job per waiting chat.
-- * workflow_inbound_queue.knowledge_link_id: a resume job. It travels as inbound work for that customer (same
--   ordering, lease, allowance and send path as a reply) but carries no customer message: its payload's timestamp is
--   the customer's last message, so the channel's 24-hour window is checked from it, and it expires with that window.
-- * begin_knowledge_resume: the deterministic checks before the Agent writes (still waiting, conversation active with
--   automatic replies, no staff reply since the question, window open); a failed check closes the wait with its reason.
-- * commit_knowledge_resume: the resume turn's checkpoint and the wait's outcome (resumed, or superseded when the
--   conversation moved on) in one transaction.
--
-- Deploy: apply after 20261201120000 and before the release that sends 'knowledge_request.answer'.
-- Rollback: recreate apply_agent_configuration_change from 20261201120000, drop the functions below and the added columns.
begin;

alter table public.knowledge_requests
 add column answer text check (answer is null or length(btrim(answer)) between 1 and 8000),
 add column scope text check (scope is null or scope in ('business','customer')),
 add column knowledge_entry_id uuid references public.knowledge_entries(id) on delete set null,
 add column answered_by uuid references auth.users(id) on delete set null;
alter table public.knowledge_request_conversations add column resume_job_id bigint;
alter table public.workflow_inbound_queue add column knowledge_link_id uuid references public.knowledge_request_conversations(id) on delete set null;
create index workflow_inbound_knowledge_link on public.workflow_inbound_queue(knowledge_link_id) where knowledge_link_id is not null;

-- One resume job per waiting Instagram/WhatsApp chat of the request. The external id makes it idempotent.
create function public.enqueue_knowledge_resumes(p_business uuid, p_request uuid) returns integer
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare l record; v_job bigint; v_connection uuid; v_participant text; n integer:=0;
begin
 for l in select k.id, k.conversation_id, c.channel, c.instagram_connection_id, c.instagram_participant_id,
   c.whatsapp_connection_id, c.whatsapp_participant_id, c.last_inbound_at
  from public.knowledge_request_conversations k join public.conversations c on c.id=k.conversation_id and c.business_id=k.business_id
  where k.business_id=p_business and k.request_id=p_request and k.status='waiting' order by k.created_at for update of k
 loop
  v_connection:=case l.channel when 'instagram' then l.instagram_connection_id when 'whatsapp' then l.whatsapp_connection_id end;
  v_participant:=case l.channel when 'instagram' then l.instagram_participant_id when 'whatsapp' then l.whatsapp_participant_id end;
  if v_connection is null or v_participant is null or l.last_inbound_at is null then continue; end if;
  v_job:=null;
  insert into public.workflow_inbound_queue(business_id,channel,connection_id,participant_id,external_id,payload,conversation_id,knowledge_link_id,expires_at)
  values(p_business,l.channel,v_connection,v_participant,'knowledge-resume:'||l.id,
   jsonb_build_object('channel',l.channel,'text','','attachments','[]'::jsonb,'externalMessageId','knowledge-resume:'||l.id,
    'externalParticipantId',v_participant,'timestamp',l.last_inbound_at,'contextMetadata','{}'::jsonb,'rawPayload','{}'::jsonb,
    'phone',null,'senderUsername',null,'senderDisplayName',null),
   l.conversation_id,l.id,l.last_inbound_at+interval '24 hours')
  on conflict (connection_id,external_id) do nothing returning id into v_job;
  if v_job is not null then
   update public.knowledge_request_conversations set resume_job_id=v_job,updated_at=clock_timestamp() where id=l.id;
   n:=n+1;
  end if;
 end loop;
 return n;
end $$;
revoke all on function public.enqueue_knowledge_resumes(uuid,uuid) from public,anon,authenticated;

create function public.begin_knowledge_resume(p_business uuid, p_job bigint, p_token uuid) returns jsonb
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare j public.workflow_inbound_queue; k public.knowledge_request_conversations; r public.knowledge_requests;
 c public.conversations; enabled boolean; anchor public.messages; v_close text;
begin
 select * into j from public.workflow_inbound_queue where id=p_job and business_id=p_business and lease_token=p_token
  and status='processing' and leased_until>clock_timestamp() for update;
 if not found then raise exception 'lease_lost'; end if;
 if j.knowledge_link_id is null then raise exception 'not_a_knowledge_resume'; end if;
 select * into k from public.knowledge_request_conversations where id=j.knowledge_link_id and business_id=p_business for update;
 if not found or k.conversation_id is distinct from j.conversation_id then return jsonb_build_object('closed','link_missing'); end if;
 if k.status<>'waiting' then return jsonb_build_object('closed','already_settled'); end if;
 select * into r from public.knowledge_requests where id=k.request_id and business_id=p_business;
 if r.status<>'answered' or r.answer is null then return jsonb_build_object('closed','not_answered'); end if;
 select * into c from public.conversations where id=k.conversation_id and business_id=p_business for update;
 select coalesce(c.auto_reply,b.auto_reply,false) into enabled from public.businesses b where b.id=p_business;
 if k.message_id is not null then select * into anchor from public.messages where id=k.message_id and business_id=p_business; end if;
 v_close:=case
  when c.status<>'active' or not enabled then 'cancelled'
  -- A person from the business already wrote to the customer after the question: theirs is the answer.
  when exists(select 1 from public.messages m where m.business_id=p_business and m.conversation_id=c.id and m.direction='outbound'
   and m.source='staff' and coalesce(m.sent_via,'') not in ('campaign','marketing_preference') and m.delivery_status in ('sent','delivered','read')
   and m.created_at>=coalesce(anchor.created_at,k.created_at)) then 'answered_by_staff'
  when c.last_inbound_at is null or c.last_inbound_at<=clock_timestamp()-interval '24 hours' then 'window_closed'
 end;
 if v_close is not null then
  update public.knowledge_request_conversations set status=v_close,updated_at=clock_timestamp() where id=k.id;
  return jsonb_build_object('closed',v_close);
 end if;
 return jsonb_build_object('linkId',k.id,'requestId',r.id,'question',r.question,'answer',r.answer,'scope',r.scope,
  'customerMessage',anchor.body,'conversationId',c.id);
end $$;
revoke all on function public.begin_knowledge_resume(uuid,bigint,uuid) from public,anon,authenticated;
grant execute on function public.begin_knowledge_resume(uuid,bigint,uuid) to service_role;

create function public.commit_knowledge_resume(p_business uuid, p_conversation uuid, p_job bigint, p_token uuid,
  p_event text, p_event_hash text, p_revision integer, p_state jsonb, p_reply text, p_link uuid)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare receipt jsonb; k public.knowledge_request_conversations;
begin
 if not exists(select 1 from public.workflow_inbound_queue where id=p_job and business_id=p_business and knowledge_link_id=p_link)
  then raise exception 'not_a_knowledge_resume'; end if;
 receipt:=public.commit_process_checkpoint(p_business,p_conversation,p_job,p_token,p_event,p_event_hash,p_revision,p_state,p_reply,'[]'::jsonb);
 if (receipt->>'replayed')::boolean then return receipt; end if;
 select * into k from public.knowledge_request_conversations where id=p_link and business_id=p_business and conversation_id=p_conversation for update;
 -- Settled meanwhile (staff wrote, the customer was handed over): nothing of this turn is kept.
 if not found or k.status<>'waiting' then raise exception 'stale_knowledge_resume'; end if;
 update public.knowledge_request_conversations set status=case when p_reply is null then 'superseded' else 'resumed' end,
  updated_at=clock_timestamp() where id=p_link;
 return receipt;
end $$;
revoke all on function public.commit_knowledge_resume(uuid,uuid,bigint,uuid,text,text,integer,jsonb,text,uuid) from public,anon,authenticated;
grant execute on function public.commit_knowledge_resume(uuid,uuid,bigint,uuid,text,text,integer,jsonb,text,uuid) to service_role;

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


notify pgrst, 'reload schema';
commit;
