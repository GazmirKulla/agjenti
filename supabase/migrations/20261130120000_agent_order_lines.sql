-- One line builder for orders: the agent's order is checked and priced like the owner's manual order.
--
-- * order_addon_amount: the paid extras of a linked product (declared, offered for the variant, each once) and
--   their price. check_order_selection (manual orders, dispatch) and the agent's order share it.
-- * check_order_selection: a manual product's own customer questions (businesses.product_fields with ask=true,
--   turned on for the product in products.attributes) are the fields and photos of its line, each required;
--   anything else on a manual product is still refused.
-- * agent_order_selection: the agent's answers as that selection, by key and type: a choice by one of the
--   offered values, a number or yes/no only as typed values (no word lists), an extra only when its
--   addon_<id> answer is true, photos only as order-files paths of this conversation (any other
--   path is not kept and the order stays here, marked invalid_field).
-- * submit_process_order: the agent may attach the customer's photos (p_files); the unit price includes the
--   chosen extras; the selection is kept on the item for manual products too. process_order_selection is gone.
--
-- Requires 20261129120000_remove_global_product_types.sql. Deploy: apply before the application release that
-- sends extras and photos; the previous release sends neither, and its orders keep working.
-- Rollback: recreate check_order_selection and submit_process_order from 20261129120000 and earlier,
-- process_order_selection from 20261115200000_agent_orders_v2.sql, then drop the two functions added here.
begin;

create or replace function public.order_addon_amount(p_spec jsonb, p_variant public.product_variants, p_addons jsonb)
returns numeric language plpgsql stable set search_path=public,pg_temp as $$
declare val jsonb:=coalesce(p_addons,'[]'::jsonb); addon jsonb; extra numeric:=0;
begin
 if jsonb_typeof(val) is distinct from 'array' or jsonb_array_length(val)>20
  or exists(select 1 from jsonb_array_elements(val) x where jsonb_typeof(x) is distinct from 'string')
  or (select count(distinct x) from jsonb_array_elements_text(val) x)<>jsonb_array_length(val) then raise exception 'invalid_selection'; end if;
 if jsonb_array_length(val)=0 then return 0; end if;
 for addon in select a from jsonb_array_elements(coalesce(p_spec->'addons','[]'::jsonb)) a where val ? (a->>'id') loop
  if jsonb_typeof(addon->'appliesToVariants')='array' and not (addon->'appliesToVariants' ? coalesce(p_variant.external_id,'')) then raise exception 'invalid_selection'; end if;
  if jsonb_typeof(addon->'price') is distinct from 'number' or (addon->>'price')::numeric<0 then raise exception 'invalid_selection'; end if;
  extra:=extra+(addon->>'price')::numeric;
 end loop;
 if (select count(*) from jsonb_array_elements(coalesce(p_spec->'addons','[]'::jsonb)) a where val ? (a->>'id'))<>jsonb_array_length(val) then raise exception 'invalid_selection'; end if;
 return extra;
end $$;
revoke all on function public.order_addon_amount(jsonb,public.product_variants,jsonb) from public, anon, authenticated;

-- The customer questions a manual product uses: the business's ask fields turned on for it.
create or replace function public.product_order_questions(p_product public.products)
returns setof jsonb language sql stable set search_path=public,pg_temp as $$
 select f from public.businesses b, jsonb_array_elements(coalesce(b.product_fields,'[]'::jsonb)) f
 where b.id=p_product.business_id and (f->>'ask')::boolean is true and f->>'key' ~ '^[a-z][a-z0-9_]{0,39}$'
   and coalesce(p_product.attributes->(f->>'key'),'false'::jsonb)='true'::jsonb
$$;
revoke all on function public.product_order_questions(public.products) from public, anon, authenticated;

-- Photo paths of this conversation in order-files, within the field's limit.
create or replace function public.order_file_paths_ok(p_business uuid, p_conversation uuid, p_files jsonb, p_max integer)
returns boolean language sql immutable as $$
 select jsonb_typeof(p_files)='array' and jsonb_array_length(p_files) between 1 and least(greatest(coalesce(p_max,5),1),10)
  and not exists(select 1 from jsonb_array_elements(p_files) f where jsonb_typeof(f) is distinct from 'string'
   or (f#>>'{}') !~ ('^'||p_business::text||'/'||p_conversation::text||'/[0-9a-f-]{36}\.(jpg|png|webp|heic|heif)$'))
$$;
revoke all on function public.order_file_paths_ok(uuid,uuid,jsonb,integer) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.check_order_selection(p_business uuid, p_conversation uuid, p_product products, p_variant product_variants, p_selection jsonb)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare spec jsonb:=p_product.external_spec; opt jsonb; fld jsonb; addon jsonb; val jsonb; files jsonb; extra numeric:=0;
 variant_keys text[]:=coalesce((select array_agg(k) from jsonb_object_keys(coalesce(p_variant.options,'{}'::jsonb)) k),'{}'); n integer;
begin
 if p_selection is null or p_selection='{}'::jsonb then p_selection:='{}'::jsonb; end if;
 if jsonb_typeof(p_selection) is distinct from 'object' or octet_length(p_selection::text)>8192
  or exists(select 1 from jsonb_object_keys(p_selection) k where k not in ('options','fields','files','addons')) then raise exception 'invalid_selection'; end if;
 if spec is null then
  -- A manual product: only its own customer questions, each answered (photos as files of this conversation).
  if coalesce(p_selection->'options','{}'::jsonb)<>'{}'::jsonb or coalesce(p_selection->'addons','[]'::jsonb)<>'[]'::jsonb
   or exists(select 1 from jsonb_object_keys(coalesce(p_selection->'fields','{}'::jsonb)) k
     where not exists(select 1 from public.product_order_questions(p_product) q where q->>'key'=k and q->>'type'<>'photo'))
   or exists(select 1 from jsonb_object_keys(coalesce(p_selection->'files','{}'::jsonb)) k
     where not exists(select 1 from public.product_order_questions(p_product) q where q->>'key'=k and q->>'type'='photo'))
   then raise exception 'invalid_selection'; end if;
  for fld in select q from public.product_order_questions(p_product) q loop
   if fld->>'type'='photo' then
    val:=p_selection#>array['files',fld->>'key'];
    if val is null then raise exception 'selection_required'; end if;
    if not public.order_file_paths_ok(p_business,p_conversation,val,10) then raise exception 'invalid_selection'; end if;
    continue;
   end if;
   val:=p_selection#>array['fields',fld->>'key'];
   if val is null or val='null'::jsonb or (jsonb_typeof(val)='string' and btrim(val#>>'{}')='') then raise exception 'selection_required'; end if;
   if (fld->>'type' in ('text','select') and jsonb_typeof(val) is distinct from 'string')
    or (fld->>'type'='number' and jsonb_typeof(val) is distinct from 'number')
    or (fld->>'type'='boolean' and jsonb_typeof(val) is distinct from 'boolean')
    or (fld->>'type'='text' and char_length(val#>>'{}')>500)
    or (fld->>'type'='select' and not coalesce(fld->'options','[]'::jsonb) ? (val#>>'{}'))
    then raise exception 'invalid_selection'; end if;
  end loop;
  return 0;
 end if;
 -- Choices that are not part of the variant (e.g. a color): one declared value each.
 if exists(select 1 from jsonb_each(coalesce(p_selection->'options','{}'::jsonb)) e
   where e.key = any(variant_keys) or not exists(select 1 from jsonb_array_elements(coalesce(spec->'options','[]'::jsonb)) o where o->>'key'=e.key)) then raise exception 'invalid_selection'; end if;
 for opt in select value from jsonb_array_elements(coalesce(spec->'options','[]'::jsonb)) loop
  continue when opt->>'key' = any(variant_keys);
  val:=p_selection#>array['options',opt->>'key'];
  if val is null then
   if coalesce((opt->>'required')::boolean,true) then raise exception 'selection_required'; end if;
   continue;
  end if;
  if jsonb_typeof(val) is distinct from 'string' or not exists(select 1 from jsonb_array_elements(coalesce(opt->'values','[]'::jsonb)) v where v->>'id'=val#>>'{}')
   then raise exception 'invalid_selection'; end if;
 end loop;
 -- Item data and files the website requires.
 if exists(select 1 from jsonb_object_keys(coalesce(p_selection->'fields','{}'::jsonb)) k
   where not exists(select 1 from jsonb_array_elements(coalesce(spec->'fields','[]'::jsonb)) f where f->>'key'=k and f->>'type' not in ('photo','file')))
  or exists(select 1 from jsonb_object_keys(coalesce(p_selection->'files','{}'::jsonb)) k
   where not exists(select 1 from jsonb_array_elements(coalesce(spec->'fields','[]'::jsonb)) f where f->>'key'=k and f->>'type' in ('photo','file')))
  then raise exception 'invalid_selection'; end if;
 for fld in select value from jsonb_array_elements(coalesce(spec->'fields','[]'::jsonb)) loop
  continue when coalesce(fld->>'appliesTo','item')<>'item';
  if fld->>'type' in ('photo','file') then
   files:=coalesce(p_selection#>array['files',fld->>'key'],'[]'::jsonb);
   if jsonb_typeof(files) is distinct from 'array' then raise exception 'invalid_selection'; end if;
   n:=jsonb_array_length(files);
   if n < greatest(coalesce((fld->>'min')::integer,0), case when coalesce((fld->>'required')::boolean,false) then 1 else 0 end)
    then raise exception 'selection_required'; end if;
   if n > least(coalesce((fld->>'max')::integer,5),10)
    or exists(select 1 from jsonb_array_elements(files) f where jsonb_typeof(f) is distinct from 'string'
     or (f#>>'{}') !~ ('^'||p_business::text||'/'||p_conversation::text||'/[0-9a-f-]{36}\.(jpg|png|webp|heic|heif)$'))
    then raise exception 'invalid_selection'; end if;
   continue;
  end if;
  val:=p_selection#>array['fields',fld->>'key'];
  if val is null or val='null'::jsonb or (jsonb_typeof(val)='string' and btrim(val#>>'{}')='') then
   if coalesce((fld->>'required')::boolean,false) then raise exception 'selection_required'; end if;
   continue;
  end if;
  if (fld->>'type' in ('text','date','choice') and jsonb_typeof(val) is distinct from 'string')
   or (fld->>'type'='number' and jsonb_typeof(val) is distinct from 'number')
   or (fld->>'type'='boolean' and jsonb_typeof(val) is distinct from 'boolean')
   or (fld->>'type'='text' and char_length(val#>>'{}')>least(coalesce((fld->>'maxLength')::integer,500),1000))
   or (fld->>'type'='number' and ((fld ? 'min' and (val#>>'{}')::numeric<(fld->>'min')::numeric) or (fld ? 'max' and (val#>>'{}')::numeric>(fld->>'max')::numeric)))
   or (fld->>'type'='date' and (val#>>'{}') !~ '^\d{4}-\d{2}-\d{2}$')
   or (fld->>'type'='choice' and not exists(select 1 from jsonb_array_elements(coalesce(fld->'values','[]'::jsonb)) v where v->>'id'=val#>>'{}'))
   then raise exception 'invalid_selection'; end if;
 end loop;
 -- Extras: declared, offered for this variant, each once (the same rule as the agent's order).
 return public.order_addon_amount(spec,p_variant,p_selection->'addons');
end $function$;


-- The agent's answers (facts by key, as the order review showed them) as the item's selection.
-- Returns {selection, extra, missing?, invalid?}; nothing here reads the meaning of free text.
create or replace function public.agent_order_selection(p_business uuid, p_conversation uuid, p_product public.products,
  p_variant public.product_variants, p_facts jsonb, p_files jsonb)
returns jsonb language plpgsql stable set search_path=public,pg_temp as $$
declare spec jsonb:=p_product.external_spec; opt jsonb; fld jsonb; raw text; id text; val jsonb; opts jsonb:='{}'::jsonb; fields jsonb:='{}'::jsonb;
 files jsonb:='{}'::jsonb; addons jsonb:='[]'::jsonb; missing text; invalid text;
 variant_keys text[]:=coalesce((select array_agg(k) from jsonb_object_keys(coalesce(p_variant.options,'{}'::jsonb)) k),'{}');
begin
 if p_facts is null or jsonb_typeof(p_facts) is distinct from 'object' then p_facts:='{}'::jsonb; end if;
 if p_files is not null and jsonb_typeof(p_files) is distinct from 'object' then raise exception 'invalid_selection'; end if;
 if spec is null then
  -- A manual product: its customer questions, answered as ask_<key>.
  if p_files is not null and exists(select 1 from jsonb_object_keys(p_files) k
    where not exists(select 1 from public.product_order_questions(p_product) q where q->>'key'=k and q->>'type'='photo')) then raise exception 'invalid_selection'; end if;
  for fld in select q from public.product_order_questions(p_product) q loop
   if fld->>'type'='photo' then
    val:=p_files->(fld->>'key');
    if val is null then missing:=coalesce(missing,fld->>'key'); continue; end if;
    -- A photo that is not of this conversation (or too many) is never kept on the item: the order stays here.
    if not public.order_file_paths_ok(p_business,p_conversation,val,10) then invalid:=coalesce(invalid,fld->>'key'); continue; end if;
    files:=files||jsonb_build_object(fld->>'key',val); continue;
   end if;
   val:=p_facts->('ask_'||(fld->>'key'));
   if val is null or val='null'::jsonb or (jsonb_typeof(val)='string' and btrim(val#>>'{}')='') then missing:=coalesce(missing,fld->>'key'); continue; end if;
   fields:=fields||jsonb_build_object(fld->>'key',case when jsonb_typeof(val)='string' then to_jsonb(btrim(val#>>'{}')) else val end);
  end loop;
  return jsonb_strip_nulls(jsonb_build_object('selection',jsonb_build_object('fields',fields,'files',files),'extra',0,'missing',missing,'invalid',invalid));
 end if;
 if p_files is not null and exists(select 1 from jsonb_object_keys(p_files) k where not exists(
   select 1 from jsonb_array_elements(coalesce(spec->'fields','[]'::jsonb)) x where x->>'key'=k and x->>'type' in ('photo','file')))
  then raise exception 'invalid_selection'; end if;
 for opt in select value from jsonb_array_elements(coalesce(spec->'options','[]'::jsonb)) loop
  continue when opt->>'key' = any(variant_keys);
  raw:=nullif(btrim(coalesce(p_facts->>(opt->>'key'), p_facts->>('variant_'||(opt->>'key')), '')),'');
  if raw is null then
   if coalesce((opt->>'required')::boolean,true) then missing:=coalesce(missing,opt->>'key'); end if;
   continue;
  end if;
  -- One of the values the agent offered (their names, in any letter case) or the website's id.
  select x->>'id' into id from jsonb_array_elements(coalesce(opt->'values','[]'::jsonb)) x
   where x->>'id'=raw or lower(btrim(x->>'name'))=lower(raw) order by (x->>'id'=raw) desc limit 1;
  if id is null then invalid:=coalesce(invalid,opt->>'key'); continue; end if;
  opts:=opts||jsonb_build_object(opt->>'key',id);
 end loop;
 for fld in select value from jsonb_array_elements(coalesce(spec->'fields','[]'::jsonb)) loop
  continue when coalesce(fld->>'appliesTo','item')<>'item' or fld->>'role'='output';
  if fld->>'type' in ('photo','file') then
   val:=p_files->(fld->>'key');
   if val is not null then
    if not public.order_file_paths_ok(p_business,p_conversation,val,coalesce((fld->>'max')::integer,5)) then invalid:=coalesce(invalid,fld->>'key'); continue; end if;
    files:=files||jsonb_build_object(fld->>'key',val);
   elsif coalesce((fld->>'required')::boolean,false) or coalesce((fld->>'min')::integer,0)>0 then missing:=coalesce(missing,fld->>'key'); end if;
   continue;
  end if;
  val:=p_facts->(fld->>'key');
  if val is null or val='null'::jsonb or (jsonb_typeof(val)='string' and btrim(val#>>'{}')='') then
   if coalesce((fld->>'required')::boolean,false) then missing:=coalesce(missing,fld->>'key'); end if;
   continue;
  end if;
  if fld->>'type'='number' then
   if jsonb_typeof(val) is distinct from 'number' then invalid:=coalesce(invalid,fld->>'key'); continue; end if;
  elsif fld->>'type'='boolean' then
   if jsonb_typeof(val) is distinct from 'boolean' then invalid:=coalesce(invalid,fld->>'key'); continue; end if;
  elsif fld->>'type'='choice' then
   raw:=btrim(val#>>'{}');
   select x->>'id' into id from jsonb_array_elements(coalesce(fld->'values','[]'::jsonb)) x
    where x->>'id'=raw or lower(btrim(x->>'name'))=lower(raw) order by (x->>'id'=raw) desc limit 1;
   if id is null then invalid:=coalesce(invalid,fld->>'key'); continue; end if;
   val:=to_jsonb(id);
  else
   if jsonb_typeof(val) is distinct from 'string' then invalid:=coalesce(invalid,fld->>'key'); continue; end if;
   val:=to_jsonb(btrim(val#>>'{}'));
  end if;
  fields:=fields||jsonb_build_object(fld->>'key',val);
 end loop;
 -- A paid extra only when the customer chose it.
 select coalesce(jsonb_agg(a->>'id'),'[]'::jsonb) into addons from jsonb_array_elements(coalesce(spec->'addons','[]'::jsonb)) a
  where p_facts->('addon_'||(a->>'id'))='true'::jsonb;
 return jsonb_strip_nulls(jsonb_build_object('selection',jsonb_build_object('options',opts,'fields',fields,'files',files,'addons',addons),
  'extra',public.order_addon_amount(spec,p_variant,addons),'missing',missing,'invalid',invalid));
end $$;
revoke all on function public.agent_order_selection(uuid,uuid,public.products,public.product_variants,jsonb,jsonb) from public, anon, authenticated;

CREATE OR REPLACE FUNCTION public.submit_process_order(p_business uuid, p_conversation uuid, p_revision integer, p_action uuid, p_user uuid, p_job bigint, p_token uuid, p_files jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
 c public.conversations; s public.conversation_states; b public.businesses; p public.products; prior public.order_submissions;
 linear_workflow uuid; dependency_workflow uuid; dependency_steps jsonb; configured_step jsonb; configured_key text; job public.workflow_inbound_queue; instance jsonb; action jsonb; input jsonb; graph jsonb; flow jsonb;
 review jsonb; saved_review jsonb; p_order jsonb; p_automated boolean:=p_user is null;
 cid uuid; oid uuid; tid uuid; request_payload jsonb;
 v public.product_variants; unit numeric; variant_count integer; qty numeric; total numeric;
 built jsonb; sel jsonb; url text;
begin
 if p_automated then
  select * into job from public.workflow_inbound_queue where id=p_job and business_id=p_business and lease_token=p_token
    and status='processing' and leased_until>now() for update;
  if not found then raise exception 'lease_lost'; end if;
 else
  perform public.assert_order_actor(p_business,p_user);
  if p_job is not null or p_token is not null then raise exception 'invalid_order_scope'; end if;
 end if;
 -- Photos of this conversation for the item: the agent's (the customer sent them to the question) or the ones staff chose.
 -- agent_order_selection accepts only order-files paths of this conversation, within each field's limit.
 if p_files is not null and jsonb_typeof(p_files) is distinct from 'object' then raise exception 'invalid_order_scope'; end if;
 select * into c from public.conversations where id=p_conversation and business_id=p_business for update;
 if not found then raise exception 'conversation_unavailable'; end if;
 if p_automated and (c.status<>'active' or not public.workflow_conversation_matches(c,job)) then raise exception 'ownership_lost'; end if;
 select * into s from public.conversation_states where conversation_id=p_conversation and business_id=p_business for update;
 if not found or s.revision is distinct from p_revision then raise exception 'stale_state'; end if;
 if s.collected->>'schemaVersion' is distinct from '4' or s.collected->>'mode' is distinct from 'live'
   or s.collected->>'businessId' is distinct from p_business::text or s.collected->>'conversationId' is distinct from p_conversation::text
   then raise exception 'invalid_order_scope'; end if;
 select i.value into instance from jsonb_each(s.collected->'instances') i where i.value->'action'->>'id'=p_action::text;
 action:=instance->'action'; input:=action->'input';
 if action->>'tool' is distinct from 'order.create' or action->>'toolVersion' is distinct from '1'
   then raise exception 'invalid_order_scope'; end if;
 review:=jsonb_build_object('actionId',p_action,'approval',action->'approval','inputDigest',action->'inputDigest');
 select * into prior from public.order_submissions where business_id=p_business and conversation_id=p_conversation and confirmation_id=p_action;
 if found then
  if prior.confirmation is distinct from review then raise exception 'confirmation_conflict'; end if;
  return jsonb_build_object('orderId',prior.order_id,'attemptId',prior.attempt_id,'status',prior.status,'externalOrderId',prior.external_order_id,'dispatch',false);
 end if;
 if p_automated then
  select confirmation into saved_review from public.process_order_reviews
    where business_id=p_business and conversation_id=p_conversation and action_id=p_action;
  if found then
    if saved_review is distinct from review then raise exception 'confirmation_conflict'; end if;
    return jsonb_build_object('status','awaiting_staff','dispatch',false);
  end if;
 end if;
 if (p_automated and action->>'status' is distinct from 'running')
   or (not p_automated and (action->>'status' is distinct from 'succeeded' or action#>>'{output,submissionStatus}' is distinct from 'awaiting_staff'))
   or coalesce((action#>>'{approval,expiresAt}')::numeric,0)<=extract(epoch from clock_timestamp())*1000
   or action#>>'{approval,waitId}' is null then raise exception 'confirmation_required'; end if;
 select * into b from public.businesses where id=p_business for share;
 if p_automated and not coalesce(c.auto_reply,b.auto_reply,false) then raise exception 'ownership_lost'; end if;
 if not public.business_module_allowed(p_business,'orders') or not public.business_module_allowed(p_business,'products')
   or not public.business_module_allowed(p_business,'workflows') then raise exception 'module_disabled'; end if;
 if exists(select 1 from jsonb_array_elements(coalesce(b.agent_collection_policy->'scopes','[]'::jsonb)) scope
   where scope->>'versionId'=instance->>'versionId' and scope->>'flowId'=instance->>'definitionId' and scope->>'mode'='collection_only')
   then raise exception 'collection_effect_denied'; end if;
 -- The alias is not "v": that name is the chosen variant, and PL/pgSQL read v.graph from it (every visual-flow order failed).
 select wv.graph into graph from public.visual_workflow_versions wv where wv.business_id=p_business and wv.id=(instance->>'versionId')::uuid;
 if graph is null then
  select workflow_id into linear_workflow from public.linear_workflow_versions where business_id=p_business and id=(instance->>'versionId')::uuid;
  if not found or instance->>'definitionId' is distinct from 'linear_'||linear_workflow::text then raise exception 'workflow_not_ready'; end if;
 end if;
 if graph->>'version'='2' then
  select f into flow from jsonb_array_elements(graph->'flows') f where f->>'id'=instance->>'definitionId';
  if flow is null then raise exception 'workflow_not_ready'; end if;
  if jsonb_array_length(coalesce(flow->'productIds','[]'::jsonb))>0 and not (flow->'productIds' ? (input->>'productId')) then raise exception 'product_changed'; end if;
 end if;
 select * into p from public.products where business_id=p_business and id=(input->>'productId')::uuid and is_active for share;
 if not found then raise exception 'product_unavailable'; end if;
 -- The owner marked this product for information only: the agent presents it but never takes an order for it.
 if not p.agent_orders then raise exception 'product_information_only'; end if;
 -- Bindings are pinned when the product is accepted. Reassignment/publishing
 -- changes future requests; it cannot rewrite an already reviewed request.
 if instance#>>'{productWorkflow,productId}' is distinct from p.id::text then raise exception 'product_workflow_changed'; end if;
 if linear_workflow is null then
  if instance#>>'{productWorkflow,versionId}' is not null then
    select workflow_id,steps into dependency_workflow,dependency_steps from public.linear_workflow_versions
      where business_id=p_business and id=(instance#>>'{productWorkflow,versionId}')::uuid;
    if not found or dependency_workflow::text is distinct from instance#>>'{productWorkflow,workflowId}' then raise exception 'product_workflow_changed'; end if;
  elsif instance#>>'{productWorkflow,workflowId}' is not null then raise exception 'product_workflow_changed'; end if;
 else
  if instance#>>'{productWorkflow,workflowId}' is distinct from linear_workflow::text
    or instance#>>'{productWorkflow,versionId}' is distinct from instance->>'versionId' then raise exception 'product_workflow_changed'; end if;
  select steps into dependency_steps from public.linear_workflow_versions
    where business_id=p_business and id=(instance->>'versionId')::uuid;
 end if;
 for configured_step in select value from jsonb_array_elements(coalesce(dependency_steps,'[]'::jsonb)) loop
  if configured_step->>'kind' in ('customer','confirm') then continue; end if;
  configured_key:=coalesce(configured_step->>'fieldKey',configured_step->>'key');
  if not coalesce((configured_step->>'required')::boolean,true) and instance#>array['facts',configured_key,'value'] is null then continue; end if;
  if instance#>array['facts',configured_key,'value'] is null
    or (input->>'options')::jsonb->configured_key is distinct from instance#>array['facts',configured_key,'value']
    then raise exception 'product_fields_required'; end if;
  if configured_step->>'kind'='photo' and instance#>array['facts',configured_key,'value'] is distinct from 'true'::jsonb
    then raise exception 'product_fields_required'; end if;
  if configured_step->>'kind'='choice' and jsonb_array_length(coalesce(configured_step->'options','[]'::jsonb))>0
    and not (configured_step->'options' ? (instance#>>array['facts',configured_key,'value'])) then raise exception 'invalid_product_option'; end if;
 end loop;

 -- A product with variants needs the one variant the customer chose; its price wins over the product's.
 if exists(select 1 from public.product_variants where product_id=p.id and business_id=p_business and is_active) then
  if jsonb_typeof((input->>'options')::jsonb) is distinct from 'object' then raise exception 'variant_required'; end if;
  select count(*) into variant_count from public.product_variants pv where pv.product_id=p.id and pv.business_id=p_business and pv.is_active
    and not exists(select 1 from jsonb_each_text(pv.options) e where ((input->>'options')::jsonb)->>('variant_'||e.key) is distinct from e.value);
  if variant_count<>1 then raise exception 'variant_required'; end if;
  select * into v from public.product_variants pv where pv.product_id=p.id and pv.business_id=p_business and pv.is_active
    and not exists(select 1 from jsonb_each_text(pv.options) e where ((input->>'options')::jsonb)->>('variant_'||e.key) is distinct from e.value) for share;
 end if;
 -- Without its own variant price, only a fixed product price can be ordered.
 if v.price_amount is null and p.price_mode is distinct from 'fixed' then raise exception 'price_on_request'; end if;
 -- Choice lists kept on the product (e.g. gjatesia: ["2","3","4"]) when it has no variant rows.
 if v.id is null and exists(select 1 from jsonb_each(p.attributes) a where jsonb_typeof(a.value)='array'
   and not (a.value ? coalesce(((input->>'options')::jsonb)->>('variant_'||a.key),''))) then raise exception 'invalid_product_option'; end if;
 -- The answers as the item's selection; the chosen paid extras are part of the unit price, as in the owner's order.
 built:=public.agent_order_selection(p_business,p_conversation,p,v,(input->>'options')::jsonb,p_files);
 sel:=built->'selection';
 unit:=coalesce(v.price_amount,p.price_amount)+(built->>'extra')::numeric;
 if unit is null or unit<0 or p.currency!~'^[A-Z]{3}$'
  or input->>'productName' is distinct from p.name or (input->>'unitAmount')::numeric is distinct from unit
  or input->>'currency' is distinct from p.currency then raise exception 'commercial_terms_changed'; end if;
 -- A product priced per unit is ordered in that unit (0.5 m³); any other product is one item.
 if p.price_unit is null then
  if input->>'quantity' is distinct from '1' then raise exception 'commercial_terms_changed'; end if;
  qty:=1;
 else
  if jsonb_typeof(input->'quantity') is distinct from 'number' then raise exception 'commercial_terms_changed'; end if;
  qty:=(input->>'quantity')::numeric;
  if not public.order_unit_quantity_ok(qty) then raise exception 'invalid_quantity'; end if;
 end if;
 total:=round(unit*qty,2);
 -- The name is always needed; the phone and the address unless the business made them optional.
 if nullif(btrim(input->>'name'),'') is null
   or nullif(btrim(input->>'phone'),'') is null and public.customer_field_required(p_business,'phone')
   or nullif(btrim(input->>'address'),'') is null and public.customer_field_required(p_business,'address') then raise exception 'customer_required'; end if;
 if jsonb_typeof((input->>'options')::jsonb) is distinct from 'object' then raise exception 'invalid_order_input'; end if;
 if coalesce(s.cart,'[]'::jsonb)<>'[]'::jsonb or coalesce((input->>'options')::jsonb->>'quantity','1')<>'1'
   or coalesce((input->>'options')::jsonb->>'collect_quantity','1')<>'1' then raise exception 'unsupported_order_scope'; end if;
 if p_automated then
  perform 1 from public.business_automation_policies where business_id=p_business and local_orders for share;
  if not found then
    insert into public.process_order_reviews(business_id,conversation_id,action_id,confirmation)
      values(p_business,p_conversation,p_action,review);
    return jsonb_build_object('status','awaiting_staff','dispatch',false);
  end if;
 end if;
 -- Integration payload projection only; the process snapshot remains the only writable conversation state.
 p_order:=jsonb_build_object('product_id',p.id,'variant_id',v.id,'variant_sku',v.sku,'fields',(input->>'options')::jsonb,
   'quantity',qty,'unit',p.price_unit,
   'customer',jsonb_build_object('name',input->>'name','phone',input->>'phone','city',input->>'city','address',input->>'address'));
  cid:=c.customer_id;
  if cid is not null then
    perform 1 from public.customers where id=cid and business_id=p_business for share;
    if not found then raise exception 'customer_unavailable'; end if;
  elsif c.whatsapp_participant_id is not null then
    insert into public.customers(business_id,whatsapp_user_id,display_name,phone)
      values(p_business,c.whatsapp_participant_id,p_order#>>'{customer,name}',p_order#>>'{customer,phone}')
      on conflict(business_id,whatsapp_user_id) where whatsapp_user_id is not null
      do update set updated_at=now() returning id into cid;
  elsif c.instagram_participant_id is not null then
    insert into public.customers(business_id,instagram_user_id,username,display_name,phone)
      values(p_business,c.instagram_participant_id,c.participant_username,p_order#>>'{customer,name}',p_order#>>'{customer,phone}')
      on conflict(business_id,instagram_user_id) where instagram_user_id is not null
      do update set updated_at=now() returning id into cid;
  else
    insert into public.customers(business_id,display_name,phone)
      values(p_business,p_order#>>'{customer,name}',p_order#>>'{customer,phone}') returning id into cid;
  end if;
  perform public.apply_order_contact(p_business,cid,p_order#>>'{customer,name}',p_order#>>'{customer,phone}');
  update public.conversations set customer_id=cid,updated_at=now() where id=c.id;
  insert into public.orders(business_id,conversation_id,customer_id,status,currency,total_amount,payload)
    values(p_business,c.id,cid,'pending_reconciliation',p.currency,total,p_order) returning id into oid;
  -- The item's selection in the product's own keys, the same shape as the owner's order.
  insert into public.order_items(order_id,product_id,variant_id,quantity,options,unit_amount,selection,position)
    values(oid,p.id,v.id,qty,coalesce(p_order->'fields','{}'),unit,
      case when p.external_spec is not null or sel->'fields'<>'{}'::jsonb or sel->'files'<>'{}'::jsonb then sel end,1);
  insert into public.order_submissions(order_id,business_id,conversation_id,confirmation_id,confirmation,state_revision,created_by,executor_kind)
    values(oid,p_business,c.id,p_action,review,s.revision,p_user,case when p_automated then 'customer_agent' else 'owner' end) returning attempt_id into tid;
  if p_automated then
    update public.orders set status='confirmed' where id=oid and business_id=p_business;
    update public.order_submissions set status='local_only' where order_id=oid and business_id=p_business;
    return jsonb_build_object('orderId',oid,'attemptId',tid,'status','local_only','dispatch',false);
  end if;
  -- No orders URL: the order stays here.
  select nullif(btrim(orders_url),'') into url from public.integrations where business_id=p_business and kind='http';
  if url is null then return public.finish_order_submission(p_business,oid,tid,'local_only',null); end if;
  -- Something the website needs is missing or not one of its values: kept here, never sent incomplete.
  if built->>'missing' is not null then
    return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason','missing_field','field',built->>'missing','line',1);
  end if;
  if built->>'invalid' is not null then
    return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason','invalid_field','field',built->>'invalid','line',1);
  end if;
  begin
    perform public.check_order_selection(p_business,p_conversation,p,v,sel);
  exception when raise_exception then
    return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason',sqlerrm,'line',1);
  end;
  -- The same request as the owner's order (contract v2). A product the website does not know stays here.
  request_payload:=public.order_dispatch_payload(p_business,oid,'agent');
  if request_payload ? 'reason' then
    return public.finish_order_submission(p_business,oid,tid,'local_only',null)||(request_payload-'dispatch');
  end if;
  -- Only the transaction winner gets permission to dispatch. Losing this response
  -- also loses permission: a retry reads the ledger and requires reconciliation.
  return jsonb_build_object('orderId',oid,'attemptId',tid,'status','pending_reconciliation','dispatch',true,'payload',request_payload);
end $function$;

drop function if exists public.process_order_selection(jsonb,public.product_variants,jsonb,jsonb);

commit;
