-- A successful closure commits the same state/receipt as a reply, without a transport send.
-- Apply before deploying callers of commit_process_silent_turn.
begin;
set local lock_timeout = '5s';
set local statement_timeout = '60s';

create function public.assert_process_silence(p_business uuid,p_conversation uuid,p_revision integer)
returns void language plpgsql security invoker set search_path=pg_catalog,pg_temp as $$
begin
 if not exists (
   select 1 from public.conversation_states s
   where s.business_id=p_business and s.conversation_id=p_conversation and s.revision=p_revision
   and s.collected #> '{pendingTurn,closure}' = 'true'::jsonb
   and s.collected #> '{pendingTurn,notices}' = '[]'::jsonb
   and s.collected->'offers' = '{}'::jsonb
   and s.collected->>'handoffRequested' is distinct from 'true'
   and not exists (
     select 1 from jsonb_each(s.collected->'instances') i
     where coalesce(i.value->>'status','') not in ('completed','cancelled','failed')
        or (i.value ? 'wait' and i.value->'wait' <> 'null'::jsonb)
        or i.value #>> '{action,status}' in ('prepared','running','unknown')
   )
 ) or exists (
   select 1 from public.knowledge_request_conversations
   where business_id=p_business and conversation_id=p_conversation and status='waiting'
 ) then raise exception 'invalid_process_silence'; end if;
end $$;

create function public.commit_process_silent_turn(
 p_business uuid,p_conversation uuid,p_job bigint,p_token uuid,
 p_event text,p_event_hash text,p_revision integer,p_state jsonb
) returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare j public.workflow_inbound_queue; receipt jsonb; s public.conversation_states;
begin
 select * into j from public.workflow_inbound_queue
  where id=p_job and business_id=p_business and lease_token=p_token and operation_kind='inbound' for update;
 if not found or j.knowledge_link_id is not null then raise exception 'lease_lost'; end if;
 if j.status='ignored' and j.process_runtime and j.conversation_id=p_conversation
   and exists(select 1 from public.process_event_receipts r where r.job_id=p_job and r.business_id=p_business
      and r.conversation_id=p_conversation and r.event_id=p_event and r.event_hash=p_event_hash and r.revision=p_revision+1) then
  select * into s from public.conversation_states where business_id=p_business and conversation_id=p_conversation;
  return jsonb_build_object('replayed',true,'revision',s.revision,'state',s.collected);
 end if;
 if p_state ? 'pendingTurn' or p_state->>'handoffRequested'='true' then raise exception 'invalid_process_silence'; end if;
 perform public.assert_process_silence(p_business,p_conversation,p_revision);
 receipt:=public.commit_process_checkpoint(p_business,p_conversation,p_job,p_token,p_event,p_event_hash,p_revision,p_state);
 if (receipt->>'replayed')::boolean then raise exception 'unexpected_silent_checkpoint'; end if;
 update public.workflow_inbound_queue set status='ignored',conversation_id=p_conversation,reply=null,reply_media=null,
   process_runtime=true,leased_until=null,error=null where id=p_job;
 return receipt;
end $$;

revoke all on function public.assert_process_silence(uuid,uuid,integer) from public,anon,authenticated;
revoke all on function public.commit_process_silent_turn(uuid,uuid,bigint,uuid,text,text,integer,jsonb) from public,anon,authenticated;
grant execute on function public.commit_process_silent_turn(uuid,uuid,bigint,uuid,text,text,integer,jsonb) to service_role;

-- The panel already has an atomic checkpoint and result receipt. Null without a knowledge gap
-- requires prior verified closure evidence. Panel clients still receive the completed turn.
create or replace function public.finish_process_panel_chat(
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
 if p_reply is null and (p_handoff or p_acknowledged or coalesce(jsonb_array_length(p_targets),0)>0) then raise exception 'invalid_process_reply'; end if;
 if p_reply is null and p_gap is null then
  if p_state ? 'pendingTurn' or p_state->>'handoffRequested'='true' then raise exception 'invalid_process_silence'; end if;
  perform public.assert_process_silence(j.business_id,j.conversation_id,p_revision);
 end if;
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

notify pgrst, 'reload schema';
commit;
