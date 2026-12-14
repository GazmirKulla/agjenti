-- A customer often writes one thought in several messages (a post, "how much?", a photo). They get one answer:
--  1. every customer message waits 5 seconds for the next one, whatever it is; each new one restarts the wait, up to
--     15 seconds from the first. Until now only a message a model called unfinished waited, which happened once in
--     two months (barriera, 2026-12-14: a post, "how much?" and a photo got four answers, 20 seconds late each);
--  2. a message that arrives while the reply is being written joins the turn, when the turn has changed nothing yet
--     (rejoin_workflow_batch): the unsent reply is dropped and one is written for all of them, at most twice.
-- Timing and identity only: nothing here reads what a message says.
-- No wait where the agent does not answer (replies off, staff has the conversation): the message shows at once.
-- The owner's test chat (operation_kind test) keeps its earlier rule, from payload.fragmentKind.
-- Works with the code before it and after it, in either order.
-- Rollback: recreate workflow_fragment_window from 20261024010000_bounded_inbound_batch_policy.sql with
-- search_path public, pg_temp, and drop rejoin_workflow_batch. The column can stay.
begin;
set local lock_timeout='5s';
set local statement_timeout='60s';

alter table public.workflow_inbound_queue add column if not exists batch_rejoins smallint not null default 0;

-- Whether the agent answers this customer now; the same rule as the turn itself (agentDeclines, commit_process_checkpoint).
create or replace function public.workflow_agent_answers(q public.workflow_inbound_queue)
returns boolean language sql stable security definer set search_path=public,pg_temp as $$
 select coalesce((select c.status='active' and coalesce(c.auto_reply,b.auto_reply,false) from conversations c
   where c.business_id=q.business_id and c.status in ('active','paused')
    and coalesce(c.whatsapp_participant_id,c.instagram_participant_id)=q.participant_id
    and coalesce(c.whatsapp_connection_id,c.instagram_connection_id)=q.connection_id
   order by c.created_at desc limit 1), b.auto_reply, false)
 from businesses b where b.id=q.business_id;
$$;
revoke all on function public.workflow_agent_answers(public.workflow_inbound_queue) from public,anon,authenticated;
grant execute on function public.workflow_agent_answers(public.workflow_inbound_queue) to service_role;

create or replace function public.workflow_fragment_window(p_id bigint)
returns table(ids bigint[], payloads jsonb, ready_at timestamptz)
language plpgsql stable security definer set search_path=public,pg_temp as $$
declare head workflow_inbound_queue; item workflow_inbound_queue;
 last_at timestamptz; size integer:=0; body text; live boolean; quiet interval; longest interval;
begin
 select * into head from workflow_inbound_queue where id=p_id;
 ids:=array[p_id]; payloads:=null; ready_at:=statement_timestamp();
 if not found then return; end if;
 live:=head.operation_kind='inbound';
 -- A correction of an earlier message and the owner's answer to a waiting question are turns of their own.
 if head.status<>'queued' or head.attempts<>0 or head.batch_payloads is not null or head.operation_kind not in ('test','inbound')
  or (live and (head.knowledge_link_id is not null or head.payload->'contextMetadata' ? 'messageChange' or not workflow_agent_answers(head)))
  or (not live and head.payload->>'fragmentKind' is distinct from 'fragment')
 then return next; return; end if;
 quiet:=case when live then interval '5 seconds' else interval '3 seconds' end;
 -- A turn that messages rejoined is already late: its window reaches the messages that came while it was written.
 longest:=case when not live then interval '10 seconds' when head.batch_rejoins>0 then interval '60 seconds' else interval '15 seconds' end;
 ids:='{}'; payloads:='[]'; last_at:=head.created_at;
 for item in select q.* from workflow_inbound_queue q
  where q.business_id=head.business_id and q.id>=head.id
   and ((head.operation_kind='test' and q.operation_kind='test' and q.operator_user_id=head.operator_user_id and q.test_stream_id=head.test_stream_id)
    or (live and q.connection_id=head.connection_id and q.participant_id=head.participant_id))
  order by q.id limit 21
 loop
  body:=coalesce(item.payload->>'message',item.payload->>'text','');
  if item.operation_kind<>head.operation_kind or item.channel<>head.channel or item.status<>'queued' or item.attempts<>0
   or item.batch_parent_id is not null or item.batch_payloads is not null
   or item.created_at>head.created_at+longest or item.expires_at<=statement_timestamp() or coalesce(array_length(ids,1),0)>=20
   -- After a rejoin the gap is the time the reply took to write, so only the whole window bounds it.
   or (head.batch_rejoins=0 and item.created_at>last_at+quiet)
   or (live and (item.knowledge_link_id is not null or item.payload->'contextMetadata' ? 'messageChange'))
   or (not live and (coalesce(item.payload->>'fragmentKind','separate') not in ('fragment','continuation','close')
    or item.client_sequence<>head.client_sequence+coalesce(array_length(ids,1),0) or size+length(body)>2000))
  then exit; end if;
  ids:=array_append(ids,item.id);
  payloads:=payloads||jsonb_build_array(case when not live
   then item.payload||jsonb_build_object('requestId',item.client_request_id,'sequence',item.client_sequence) else item.payload end);
  size:=size+length(body)+1; last_at:=item.created_at;
  if not live and item.payload->>'fragmentKind'='close' then exit; end if;
 end loop;
 ready_at:=least(head.created_at+longest,last_at+quiet);
 if array_length(ids,1)=20 then ready_at:=statement_timestamp(); end if;
 return next;
end $$;
revoke all on function public.workflow_fragment_window(bigint) from public,anon,authenticated;
grant execute on function public.workflow_fragment_window(bigint) to service_role;

-- The worker asks just before it commits a turn. True: the turn was put back in the queue with the messages that came
-- meanwhile, and nothing of it may be used. False: there is nothing to join, or the turn already changed something
-- (a committed event of this job), was joined twice, or is too old: it is committed as it is.
create or replace function public.rejoin_workflow_batch(p_id bigint,p_token uuid)
returns boolean language plpgsql security definer set search_path=public,pg_temp as $$
declare j workflow_inbound_queue; next_one workflow_inbound_queue;
begin
 select * into j from workflow_inbound_queue where id=p_id and lease_token=p_token and status='processing' and leased_until>now() for update;
 if not found then raise exception 'lease_lost'; end if;
 if j.operation_kind<>'inbound' or j.knowledge_link_id is not null or j.payload->'contextMetadata' ? 'messageChange'
  or j.batch_rejoins>=2 or j.created_at<now()-interval '45 seconds'
  or exists(select 1 from process_event_receipts r where r.business_id=j.business_id and r.job_id=j.id)
 then return false; end if;
 -- The next job of this customer that is not part of this turn, only when it is a message of theirs.
 select q.* into next_one from workflow_inbound_queue q where q.business_id=j.business_id and q.connection_id=j.connection_id
  and q.participant_id=j.participant_id and q.id>j.id and q.batch_parent_id is distinct from j.id
  and q.status in ('queued','processing','prepared','sending','uncertain') order by q.id limit 1;
 if not found or next_one.operation_kind<>'inbound' or next_one.status<>'queued' or next_one.attempts<>0 or next_one.channel<>j.channel
  or next_one.knowledge_link_id is not null or next_one.payload->'contextMetadata' ? 'messageChange'
  or next_one.created_at>j.created_at+interval '60 seconds' or coalesce(jsonb_array_length(j.batch_payloads),1)>=20
 then return false; end if;
 update workflow_inbound_queue set status='queued',batch_parent_id=null where batch_parent_id=j.id and status='batched';
 update workflow_inbound_queue set status='queued',attempts=0,batch_payloads=null,batch_rejoins=batch_rejoins+1,
  leased_until=null,lease_token=null,error=null where id=j.id;
 return true;
end $$;
revoke all on function public.rejoin_workflow_batch(bigint,uuid) from public,anon,authenticated;
grant execute on function public.rejoin_workflow_batch(bigint,uuid) to service_role;

notify pgrst,'reload schema';
commit;
