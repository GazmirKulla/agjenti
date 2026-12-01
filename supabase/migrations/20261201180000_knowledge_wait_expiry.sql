-- Missing knowledge, step 3: waits end with the channel's window, and a lapsed resume never blocks the customer.
--
-- Fix: a resume job that expired while queued stayed 'queued'. The claim skips expired jobs, but a queued job still
-- holds every later job of the same customer, so their next messages were never answered. Now:
-- * enqueue_knowledge_resumes queues only chats whose 24-hour window is still open; a lapsed one ends as
--   window_closed (staff can still write from the chat). Panel test chats are not resumed: they end as cancelled.
-- * close_expired_knowledge_waits ends expired queued resume jobs (ignored) and every wait whose window lapsed
--   (window_closed), and returns them so the owner is told which customers staff must answer by hand.
--
-- Deploy: apply before the release that calls close_expired_knowledge_waits. Safe on its own: it only stops new
-- lapsed jobs from being queued. Rollback: recreate enqueue_knowledge_resumes from 20261201150000, drop the function.
begin;

create or replace function public.enqueue_knowledge_resumes(p_business uuid, p_request uuid) returns integer
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare l record; v_job bigint; v_connection uuid; v_participant text; n integer:=0;
begin
 for l in select k.id, k.conversation_id, c.channel, c.instagram_connection_id, c.instagram_participant_id,
   c.whatsapp_connection_id, c.whatsapp_participant_id, c.last_inbound_at
  from public.knowledge_request_conversations k join public.conversations c on c.id=k.conversation_id and c.business_id=k.business_id
  where k.business_id=p_business and k.request_id=p_request and k.status='waiting' order by k.created_at for update of k
 loop
  -- The panel's real chat is driven by the owner's browser; it has no server-started turn to resume.
  if l.channel not in ('instagram','whatsapp') then
   update public.knowledge_request_conversations set status='cancelled',updated_at=clock_timestamp() where id=l.id;
   continue;
  end if;
  v_connection:=case l.channel when 'instagram' then l.instagram_connection_id else l.whatsapp_connection_id end;
  v_participant:=case l.channel when 'instagram' then l.instagram_participant_id else l.whatsapp_participant_id end;
  if v_connection is null or v_participant is null then continue; end if;
  -- The Agent may write only within 24 hours of the customer's last message: a lapsed chat is not queued.
  if l.last_inbound_at is null or l.last_inbound_at<=clock_timestamp()-interval '24 hours' then
   update public.knowledge_request_conversations set status='window_closed',updated_at=clock_timestamp() where id=l.id;
   continue;
  end if;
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

create function public.close_expired_knowledge_waits()
returns table(business_id uuid, conversation_id uuid, request_id uuid, link_id uuid, job_id bigint)
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 -- A resume job that was never claimed in time: ended, so the customer's next messages are claimable again.
 update public.workflow_inbound_queue q set status='ignored',leased_until=null,error='Knowledge resume expired with the 24-hour window'
  where q.knowledge_link_id is not null and q.status='queued' and q.expires_at<=clock_timestamp();
 return query
 update public.knowledge_request_conversations k set status='window_closed',updated_at=clock_timestamp()
  from public.conversations c
  where c.id=k.conversation_id and c.business_id=k.business_id and k.status='waiting' and c.channel in ('instagram','whatsapp')
   and (c.last_inbound_at is null or c.last_inbound_at<=clock_timestamp()-interval '24 hours')
   -- A resume being processed right now settles its own wait.
   and not exists(select 1 from public.workflow_inbound_queue j where j.knowledge_link_id=k.id and j.status in ('processing','prepared','sending'))
  returning k.business_id,k.conversation_id,k.request_id,k.id,k.resume_job_id;
end $$;
revoke all on function public.close_expired_knowledge_waits() from public,anon,authenticated;
grant execute on function public.close_expired_knowledge_waits() to service_role;

-- Jobs that already lapsed before this release.
update public.workflow_inbound_queue set status='ignored',leased_until=null,error='Knowledge resume expired with the 24-hour window'
 where knowledge_link_id is not null and status='queued' and expires_at<=now();

notify pgrst, 'reload schema';
commit;
