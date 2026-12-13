CREATE OR REPLACE FUNCTION public.record_knowledge_gap(p_business uuid, p_conversation uuid, p_job bigint, p_gap jsonb, p_message uuid, p_acknowledged boolean, p_handoff boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
end $function$

