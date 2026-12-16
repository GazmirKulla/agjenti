-- Udhëzimet e Agjentit mund të jenë bosh: bosh do të thotë që biznesi nuk ka rregulla të veçanta dhe Agjenti
-- punon sipas cilësimeve dhe rregullave të platformës. Kufiri 8000 karaktere mbetet. Gatishmëria e Agjentit varet
-- vetëm nga agjenti aktiv, jo nga teksti. Funksionet janë kopjuar nga prodhimi; ndryshon vetëm kontrolli i tekstit.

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
  if length(v_text) > 8000 or not public.valid_agent_communication(v_comm) then raise exception 'invalid_configuration_change'; end if;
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

CREATE OR REPLACE FUNCTION public.complete_business_onboarding(p_user_id uuid, p_answers jsonb, p_instructions text)
 RETURNS text
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare
  v_business_id uuid;
  v_slug text;
  v_name text;
begin
  -- The profile lock serializes double submits of the same draft.
  perform id from public.profiles where id = p_user_id for update;
  if not found then raise exception 'Profile missing'; end if;
  if exists (select 1 from public.platform_admins where user_id = p_user_id) then
    raise exception 'Platform administrators use the admin workspace';
  end if;
  v_name := btrim(p_answers->>'name');
  if v_name is null or length(v_name) < 2 or length(v_name) > 100
    or jsonb_typeof(p_answers->'useCases') is distinct from 'array'
    or p_instructions is null or length(p_instructions) > 8000 then raise exception 'Invalid onboarding answers'; end if;
  -- A retried submit (double tap, lost response) returns the business it just created.
  select b.slug into v_slug from public.businesses b join public.business_users bu on bu.business_id=b.id
    where bu.user_id=p_user_id and bu.role='owner' and b.name=v_name and b.created_at > now() - interval '30 seconds'
    order by b.created_at desc limit 1;
  if v_slug is not null then return v_slug; end if;
  v_business_id := gen_random_uuid();
  v_slug := 'biznes-' || replace(v_business_id::text, '-', '');
  insert into public.businesses(id,name,slug,catalog_source,auto_reply,billing_user_id)
    values(v_business_id,v_name,v_slug,'internal',false,p_user_id);
  insert into public.business_users(business_id,user_id,role) values(v_business_id,p_user_id,'owner');
  insert into public.ai_agents(business_id,name,instructions,is_active)
    values(v_business_id,'Agjenti i ' || v_name,p_instructions,false);
  -- The open draft becomes this business's onboarding; without one, a new row.
  update public.business_onboarding
    set business_id=v_business_id, answers=p_answers, step=7, completed_at=now(), updated_at=now()
    where user_id=p_user_id and completed_at is null;
  if not found then
    insert into public.business_onboarding(user_id,business_id,answers,step,completed_at)
      values(p_user_id,v_business_id,p_answers,7,now());
  end if;
  return v_slug;
end;
$function$;

CREATE OR REPLACE FUNCTION public.finish_context_business_discovery(p_job uuid, p_lease uuid, p_revision integer, p_draft jsonb, p_signals jsonb, p_knowledge jsonb, p_profile jsonb, p_answers jsonb, p_agent jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare j business_discovery_jobs; d business_discovery; b businesses; agent_id uuid; changed_agent uuid; profile_changed boolean:=false; prepared boolean;
begin
 select * into j from business_discovery_jobs where id=p_job;
 if not found then return false;end if;
 perform 1 from businesses where id=j.business_id for update;
 select * into d from business_discovery where business_id=j.business_id for update;
 -- The existing fenced finish handles lease, generation, revision and history.
 prepared:=finish_scanned_business_discovery(p_job,p_lease,p_revision,p_draft,p_signals,p_knowledge);
 if not prepared then return false;end if;
 select * into b from businesses where id=j.business_id;
 if coalesce(p_profile->>'version','')<>'1' or coalesce(p_profile->>'source','') not in ('generated','manual') then raise exception 'invalid_profile';end if;
 -- A settings edit made during analysis wins over the generated profile.
 if coalesce(b.dashboard_profile->>'source','')<>'manual' and coalesce(b.dashboard_profile,'null'::jsonb) is not distinct from coalesce(d.baseline->'business'->'dashboard_profile','null'::jsonb) then
  update businesses set dashboard_profile=p_profile,updated_at=now() where id=j.business_id;
  profile_changed:=true;
  update business_onboarding set answers=answers||p_answers||jsonb_build_object('name',b.name),updated_at=now()
   where business_id=j.business_id and (answers->>'onboardingMode'='sources' or coalesce(answers->>'businessType','other')='other');
 end if;
 if b.dashboard_profile->>'source'='manual' and jsonb_typeof(b.dashboard_profile->'signals')='object' then
  update business_discovery set signals=b.dashboard_profile->'signals',signals_source='manual' where business_id=j.business_id;
 end if;
 -- Reuse only an untouched starter. Never replace an existing custom agent.
 if p_agent is not null and p_agent<>'null'::jsonb and (profile_changed or coalesce(b.dashboard_profile,'null'::jsonb) is not distinct from coalesce(d.baseline->'business'->'dashboard_profile','null'::jsonb)) then
  agent_id:=(p_agent->>'id')::uuid;
  if exists(select 1 from ai_agents where id=agent_id and business_id<>j.business_id) then raise exception 'unauthorized_target';end if;
  if jsonb_typeof(p_agent->'instructions') is distinct from 'string' or length(p_agent->>'instructions')>8000 then raise exception 'invalid_agent';end if;
  if not exists(select 1 from ai_agents where business_id=j.business_id and is_active) then
   if p_agent->>'expectedInstructions' is not null then
    update ai_agents set instructions=p_agent->>'instructions',is_active=true,updated_at=now()
     where id=agent_id and business_id=j.business_id and not is_active and instructions=p_agent->>'expectedInstructions'
     and exists(select 1 from jsonb_array_elements(coalesce(d.baseline->'agents','[]')) a where a->>'id'=agent_id::text and a->>'instructions'=p_agent->>'expectedInstructions' and not (a->>'is_active')::boolean);
    if found then changed_agent:=agent_id;end if;
   elsif not exists(select 1 from ai_agents where business_id=j.business_id) then
    insert into ai_agents(id,business_id,name,instructions,is_active) values(agent_id,j.business_id,'Agjenti i biznesit',p_agent->>'instructions',true);
    changed_agent:=agent_id;
   end if;
  end if;
 end if;
 update business_discovery set baseline=context_setup_baseline(baseline,j.business_id,changed_agent,profile_changed),confirmed_at=now(),updated_at=now()
  where business_id=j.business_id;
 update business_intelligence set baseline=context_setup_baseline(baseline,j.business_id,changed_agent,profile_changed) where business_id=j.business_id;
 update business_discovery_jobs set checkpoint=checkpoint||jsonb_build_object('contextPrepared',true) where id=p_job;
 -- No products, services, workflows, test certification or auto_reply writes.
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.finish_discovery_with_process(p_job uuid, p_lease uuid, p_revision integer, p_draft jsonb, p_signals jsonb, p_knowledge jsonb, p_profile jsonb, p_answers jsonb, p_agent jsonb, p_process jsonb, p_process_revision integer, p_source_profile jsonb, p_warnings jsonb)
 RETURNS boolean
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare j business_discovery_jobs; d business_discovery; prepared boolean; b businesses; agent_id uuid; generated boolean:=false; changed_agent uuid;
begin
 select * into j from business_discovery_jobs where id=p_job;
 if not found then return false;end if;
 perform 1 from businesses where id=j.business_id for update;
 select * into d from business_discovery where business_id=j.business_id for update;
 select * into b from businesses where id=j.business_id;
 prepared:=finish_context_business_discovery(p_job,p_lease,p_revision,p_draft,p_signals,p_knowledge,p_profile,p_answers,p_agent);
 if not prepared then return false;end if;
 -- Enrich only an agent we generated earlier and whose exact instructions remain
 -- untouched. User edits and additional active agents win over automatic setup.
 if p_agent is not null and p_agent<>'null'::jsonb and
    coalesce(b.dashboard_profile,'null'::jsonb) is not distinct from coalesce(d.baseline->'business'->'dashboard_profile','null'::jsonb) then
  agent_id:=(p_agent->>'id')::uuid;
  if d.generated_agent->>'id'=agent_id::text and d.generated_agent->>'instructions'=p_agent->>'expectedInstructions' then
   if jsonb_typeof(p_agent->'instructions') is distinct from 'string' or length(p_agent->>'instructions')>8000 then raise exception 'invalid_agent';end if;
   update ai_agents set instructions=p_agent->>'instructions',updated_at=now()
    where id=agent_id and business_id=j.business_id and is_active and instructions=d.generated_agent->>'instructions'
    and not exists(select 1 from ai_agents where business_id=j.business_id and is_active and id<>agent_id);
   if found then changed_agent:=agent_id;generated:=true;end if;
  elsif not exists(select 1 from jsonb_array_elements(coalesce(d.baseline->'agents','[]')) old where (old->>'is_active')::boolean)
   and exists(select 1 from ai_agents where id=agent_id and business_id=j.business_id and is_active and instructions=p_agent->>'instructions') then
   -- The fenced context finish just activated/created the untouched starter.
   generated:=true;
  end if;
  if generated then
   update business_discovery set generated_agent=jsonb_build_object('id',agent_id,'instructions',p_agent->>'instructions'),
    baseline=context_setup_baseline(baseline,j.business_id,changed_agent,false) where business_id=j.business_id;
   update business_intelligence set baseline=context_setup_baseline(baseline,j.business_id,changed_agent,false) where business_id=j.business_id;
  end if;
 end if;

 if p_process is not null and p_process<>'null'::jsonb then
  if not valid_business_process(p_process) or p_process->>'source'<>'generated' then raise exception 'invalid_process';end if;
  if d.process_revision=p_process_revision and coalesce(d.operating_workflow->>'source','generated')<>'manual' then
   update business_discovery set operating_workflow=p_process,process_revision=process_revision+1 where business_id=j.business_id;
  end if;
 end if;
 if j.source='instagram' and jsonb_typeof(p_source_profile)='object' then
  -- Persist only supported public metadata, never arbitrary provider payloads.
  update business_discovery set source_profile=jsonb_strip_nulls(jsonb_build_object(
   'connectionId',j.input->>'connectionId','generation',j.input->>'generation',
   'name',left(p_source_profile->>'name',2000),'username',left(p_source_profile->>'username',2000),'biography',left(p_source_profile->>'biography',2000),
   'website',left(p_source_profile->>'website',2000),'profile_picture_url',left(p_source_profile->>'profile_picture_url',2000))) where business_id=j.business_id;
 end if;
 if jsonb_typeof(p_warnings) is distinct from 'array' or jsonb_array_length(p_warnings)>20 then raise exception 'invalid_warnings';end if;
 update business_discovery_jobs set checkpoint=checkpoint||jsonb_build_object('warnings',p_warnings,'businessProcessPrepared',p_process is not null and p_process<>'null'::jsonb,'agentPrepared',generated) where id=p_job;
 return true;
end $function$;

CREATE OR REPLACE FUNCTION public.review_discovery(p_business uuid, p_user uuid, p_keep jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare j business_discovery_jobs; r jsonb; n integer; kept integer:=0; removed integer:=0; agent uuid; keep jsonb:=coalesce(p_keep,'[]'::jsonb);
begin
 perform 1 from businesses where id=p_business for update;
 if not found or not(exists(select 1 from business_users where business_id=p_business and user_id=p_user)
   or exists(select 1 from platform_admins where user_id=p_user)) then raise exception 'unauthorized';end if;
 if jsonb_typeof(keep)<>'array' or jsonb_array_length(keep)>200 then raise exception 'invalid_request';end if;
 for j in select * from business_discovery_jobs where business_id=p_business and status='completed'
   and checkpoint->'review'->>'status'='pending' order by updated_at for update loop
  r:=j.checkpoint->'review';
  update knowledge_entries set is_active=true,updated_at=now()
   where business_id=p_business and not is_active and r->'knowledgeIds' ? id::text and keep ? id::text;
  get diagnostics n=row_count; kept:=kept+n;
  -- Entries the owner already published or edited into use are left alone.
  delete from knowledge_entries
   where business_id=p_business and not is_active and r->'knowledgeIds' ? id::text and not keep ? id::text;
  get diagnostics n=row_count; removed:=removed+n;
  if p_keep is not null then
   -- The panel, unless the owner set it up by hand.
   if jsonb_typeof(r->'profile')='object' and coalesce(r->'profile'->>'version','')='1' then
    update businesses set dashboard_profile=r->'profile',updated_at=now()
     where id=p_business and coalesce(dashboard_profile->>'source','')<>'manual';
   end if;
   -- The agent, only while it is still the untouched starter or generated one.
   if jsonb_typeof(r->'agent')='object' and jsonb_typeof(r->'agent'->'instructions')='string'
     and length(r->'agent'->>'instructions')<=8000 then
    agent:=(r->'agent'->>'id')::uuid;
    if r->'agent'->>'expectedInstructions' is not null then
     update ai_agents set instructions=r->'agent'->>'instructions',is_active=true,updated_at=now()
      where id=agent and business_id=p_business and instructions=r->'agent'->>'expectedInstructions'
      and not exists(select 1 from ai_agents o where o.business_id=p_business and o.is_active and o.id<>agent);
    elsif not exists(select 1 from ai_agents where business_id=p_business) then
     insert into ai_agents(id,business_id,name,instructions,is_active) values(agent,p_business,'Agjenti i biznesit',r->'agent'->>'instructions',true);
    end if;
   end if;
   -- The working process, unless the owner wrote one.
   if jsonb_typeof(r->'process')='object' then
    update business_discovery set operating_workflow=r->'process',process_revision=process_revision+1,updated_at=now()
     where business_id=p_business and coalesce(operating_workflow->>'source','')<>'manual';
   end if;
  end if;
  update business_discovery_jobs set checkpoint=jsonb_set(checkpoint,'{review,status}',
    to_jsonb(case when p_keep is null then 'dismissed' else 'confirmed' end)),updated_at=now()
   where id=j.id;
 end loop;
 return jsonb_build_object('kept',kept,'removed',removed);
end $function$;

CREATE OR REPLACE FUNCTION public.save_agent_communication(p_business uuid, p_user uuid, p_agent uuid, p_expected timestamp with time zone, p_mode text, p_values jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare a public.ai_agents; saved public.agent_configuration_versions; draft jsonb;
begin
 perform public.assert_business_operator(p_business,p_user);
 perform 1 from public.businesses where id=p_business for update;
 select * into a from public.ai_agents where id=p_agent and business_id=p_business for update;
 if not found then raise exception 'agent_not_found'; end if;
 if a.updated_at is distinct from p_expected then raise exception 'stale_agent'; end if;
 if p_mode in ('draft','apply') then
  if jsonb_typeof(p_values) is distinct from 'object' or (p_values-array['instructions','communication'])<>'{}'::jsonb
   or jsonb_typeof(p_values->'instructions') is distinct from 'string'
   or length(p_values->>'instructions') > 8000
   or not public.valid_agent_communication(p_values->'communication') then raise exception 'invalid_agent_draft'; end if;
  if p_mode='apply' then
   -- An unchanged save keeps the revision (the trigger bumps it only on a real change).
   update public.ai_agents set instructions=p_values->>'instructions',communication=p_values->'communication',
    updated_at=greatest(clock_timestamp(),a.updated_at+interval '1 microsecond') where id=a.id returning * into a;
   return jsonb_build_object('revision',a.configuration_revision,'published',true,'active',a.is_active);
  end if;
  draft:=p_values || jsonb_build_object('baseRevision',a.configuration_revision);
 elsif p_mode in ('restore','revert') then
  select * into saved from public.agent_configuration_versions where agent_id=p_agent and business_id=p_business and revision=(p_values->>'revision')::bigint;
  if not found then raise exception 'configuration_not_found'; end if;
  if p_mode='revert' then
   update public.ai_agents set instructions=saved.instructions,communication=saved.communication,
    updated_at=greatest(clock_timestamp(),a.updated_at+interval '1 microsecond') where id=a.id returning * into a;
   return jsonb_build_object('revision',a.configuration_revision,'published',true,'active',a.is_active);
  end if;
  draft:=jsonb_build_object('instructions',saved.instructions,'communication',saved.communication,'baseRevision',a.configuration_revision);
 elsif p_mode='publish' then
  if a.configuration_draft is null then raise exception 'missing_agent_draft'; end if;
  if (a.configuration_draft->>'baseRevision')::bigint<>a.configuration_revision then raise exception 'stale_agent_draft'; end if;
  update public.ai_agents set instructions=configuration_draft->>'instructions',communication=configuration_draft->'communication',
   configuration_draft=null,updated_at=greatest(clock_timestamp(),a.updated_at+interval '1 microsecond') where id=a.id returning * into a;
  return jsonb_build_object('revision',a.configuration_revision,'published',true,'active',a.is_active);
 elsif p_mode='discard' then draft:=null;
 else raise exception 'invalid_configuration_mode'; end if;
 update public.ai_agents set configuration_draft=draft,updated_at=greatest(clock_timestamp(),a.updated_at+interval '1 microsecond') where id=a.id;
 return jsonb_build_object('revision',a.configuration_revision,'published',false,'active',a.is_active);
end $function$;

CREATE OR REPLACE FUNCTION public.save_managed_agent(p_business uuid, p_user uuid, p_id uuid, p_before jsonb, p_active uuid[], p_values jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare a public.ai_agents; current_active uuid[]; created uuid;
begin
 perform public.assert_business_operator(p_business,p_user);
 perform 1 from public.businesses where id=p_business for update;
 select coalesce(array_agg(id order by id),array[]::uuid[]) into current_active from public.ai_agents where business_id=p_business and is_active;
 if current_active is distinct from p_active then raise exception 'stale_agent'; end if;
 if length(trim(p_values->>'name')) not between 1 and 120 or jsonb_typeof(p_values->'instructions') is distinct from 'string' or length(p_values->>'instructions') > 8000
 or p_values->>'is_active' not in ('true','false') or not p_values ?& array['name','instructions','is_active'] then raise exception 'invalid_agent'; end if;
 if p_before is not null then
  select * into a from public.ai_agents where business_id=p_business and id=p_id for update;
  if not found or a.updated_at is distinct from (p_before->>'updated_at')::timestamptz
   or a.instructions is distinct from p_before->>'instructions' then raise exception 'stale_agent'; end if;
 end if;
 if (p_values->>'is_active')::boolean then
  update public.ai_agents set is_active=false,updated_at=clock_timestamp() where business_id=p_business and is_active and id<>p_id;
 end if;
 if p_before is null then
  insert into public.ai_agents(id,business_id,name,instructions,is_active) values(p_id,p_business,p_values->>'name',p_values->>'instructions',(p_values->>'is_active')::boolean) returning id into created;
 else
  update public.ai_agents set name=p_values->>'name',instructions=p_values->>'instructions',is_active=(p_values->>'is_active')::boolean,
   updated_at=greatest(clock_timestamp(),a.updated_at+interval '1 microsecond') where id=p_id returning id into created;
 end if;
 return created;
end $function$;

CREATE OR REPLACE FUNCTION public.product_business_setup_status(p_business_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
with products as (
  select p.*,
    (length(btrim(p.name)) > 0 and p.price_amount >= 0 and length(btrim(p.currency)) > 0) as usable,
    -- Orders come from the product's own data: an active product needs no workflow.
    true as configured
  from public.products p
  where p.business_id = p_business_id
    and p.is_active
), config as (
  select md5(jsonb_build_object(
    'products', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'price_amount', p.price_amount,
          'currency', p.currency,
          'workflow_id', null::uuid,
          'is_active', p.is_active,
          'sku', p.sku
        ) order by p.id
      ), '[]'::jsonb)
      from public.products p
      where p.business_id = p_business_id
        and p.is_active
    ),
    'agents', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'instructions', a.instructions,
          'is_active', a.is_active
        ) order by a.id
      ), '[]'::jsonb)
      from public.ai_agents a
      where a.business_id = p_business_id
        and a.is_active
    ),
    'steps', '[]'::jsonb,
    'knowledge', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'id', k.id,
          'title', k.title,
          'body', k.body,
          'intent_key', k.intent_key
        ) order by k.id
      ), '[]'::jsonb)
      from public.knowledge_entries k
      where k.business_id = p_business_id
        and k.is_active
    )
  )::text) as signature
)
select jsonb_build_object(
  'connected', exists(
    select 1 from public.instagram_connections
    where business_id = p_business_id
      and status = 'connected'
      and (expires_at is null or expires_at > now())
  ),
  'productCount', (select count(*) from products),
  'usableProducts', (select count(*) from products where usable),
  'unconfiguredProducts', (select count(*) from products where not configured),
  'agentReady', exists(
    select 1 from public.ai_agents
    where business_id = p_business_id
      and is_active
  ),
  'signature', config.signature,
  'tested', coalesce(
    (
      select tested_signature = config.signature
      from public.business_setup
      where business_id = p_business_id
    ),
    false
  ),
  'launched', exists(
    select 1 from public.business_setup
    where business_id = p_business_id
      and launched_at is not null
  )
) from config;
$function$;
