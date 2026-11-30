-- Drop the old order workflows' tables and products.workflow_id (emptied by 20261130160000_remove_order_workflows).
--
-- 1. Functions that read or wrote them no longer do: the reply and panel functions keep their signatures and
--    refuse any workflow; training lessons are scoped to the business or a visual flow; intelligence never
--    applies a workflow; the CSV import no longer accepts workflow_id; an order without a visual pin is not ready.
-- 2. Snapshots keep their shape (intelligence_snapshot keeps an empty "workflows" list; the setup signature keeps
--    the same keys), so drafts and test signatures saved earlier stay valid. A discovery or intelligence baseline
--    that matched the platform before this migration is refreshed after it, since products lose a column.
-- 3. The workflow_id columns of conversation_states, agent_training_memories and assistant_workflow_changes stay
--    (the running release reads them) without their foreign keys; they are always empty.
-- Rollback: recreate the tables from 20260702213000 onwards; their contents were already removed on 30 November.

create schema if not exists migration_20261130b;
create table migration_20261130b.discovery as select business_id from public.business_discovery where baseline is not distinct from public.intelligence_snapshot(business_id);
create table migration_20261130b.intelligence as select business_id from public.business_intelligence where baseline is not distinct from public.intelligence_snapshot(business_id);

do $$ begin
 if exists(select 1 from public.workflows) or exists(select 1 from public.workflow_steps) or exists(select 1 from public.linear_workflow_versions)
  or exists(select 1 from public.product_workflow_drafts) or exists(select 1 from public.products where workflow_id is not null)
  or exists(select 1 from public.conversation_states where workflow_id is not null) or exists(select 1 from public.agent_training_memories where workflow_id is not null or step_key is not null)
 then raise exception 'order_workflows_not_empty'; end if;
end $$;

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
 update conversation_states set collected=p_state,workflow_id=null,step_key=p_state->>'step_key',status=case when p_state->>'step_key'='order_ready' then 'ready' else 'in_progress' end,revision=revision+1,updated_at=now() where conversation_id=p_conversation and business_id=job.business_id;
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
 update conversation_states set collected=p_state,workflow_id=null,step_key=p_state->>'step_key',status=case when p_state->>'step_key'='order_ready' then 'ready' else 'in_progress' end,revision=revision+1,updated_at=now() where conversation_id=c.id;
 insert into messages(business_id,conversation_id,direction,source,body,delivery_status)
 values(c.business_id,c.id,'inbound','customer',job.payload->>'message',null),(c.business_id,c.id,'outbound','agent',p_reply,'sent');
 update conversations set last_message_at=now(),last_inbound_at=now(),last_message_preview=left(p_reply,180),openai_previous_response_id=p_response,
 status=case when p_handoff then 'paused' else status end,auto_reply=not p_handoff,updated_at=now() where id=c.id;
 update workflow_inbound_queue set status='sent',reply=p_reply,result_ciphertext=p_result,leased_until=null,error=null where id=job.id;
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
 -- A lesson is scoped to the business or to a visual flow/node: linear workflows and their steps no longer exist.
 if new.workflow_id is not null then raise exception 'training_workflow_tenant'; end if;
 if new.step_key is not null then raise exception 'training_step_missing'; end if;
 new.updated_at:=clock_timestamp();
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.guard_module_write()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare tenant uuid; prior uuid;
begin
 -- A revocation must not lose the receipt of an already-dispatched order.
 -- Only mirror an existing ledger result; amounts, payload, identity and items
 -- remain immutable. The existing managed-order trigger still protects clients.
 if tg_table_name='orders' and tg_op='UPDATE' then
  if (to_jsonb(new)-array['status','external_system','external_order_id','updated_at']) =
     (to_jsonb(old)-array['status','external_system','external_order_id','updated_at'])
   and exists(select 1 from order_submissions s where s.order_id=old.id and s.business_id=old.business_id
    and s.external_order_id is not distinct from new.external_order_id
    and new.external_system is not distinct from case when s.status='accepted' then 'external'::text else null::text end
    and new.status=case s.status when 'accepted' then 'submitted' when 'rejected' then 'failed' when 'local_only' then 'confirmed' else 'pending_reconciliation' end) then return new; end if;
 end if;
 if tg_table_name='order_items' then
  select business_id into tenant from orders where id=case when tg_op='DELETE' then old.order_id else new.order_id end;
 else
  if tg_op='DELETE' then tenant:=old.business_id; else tenant:=new.business_id; end if;
 end if;
 if exists(select 1 from businesses where id=tenant) and not business_module_allowed(tenant,tg_argv[0]) then
  raise exception 'module_denied: %',tg_argv[0];
 end if;
 if tg_op='UPDATE' then
  if tg_table_name='order_items' then select business_id into prior from orders where id=old.order_id;
  else prior:=old.business_id; end if;
  if prior is distinct from tenant and not business_module_allowed(prior,tg_argv[0]) then raise exception 'module_denied'; end if;
 end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $function$;

CREATE OR REPLACE FUNCTION public.business_used_modules(p_business uuid)
 RETURNS text[]
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
 select coalesce(array_agg(module),array[]::text[]) from (
  select 'products' as module where exists(select 1 from products where business_id=p_business)
  union all select 'services' where exists(select 1 from booking_services where business_id=p_business)
  union all select 'orders' where exists(select 1 from orders where business_id=p_business)
  union all select 'bookings' where exists(select 1 from bookings where business_id=p_business)
  union all select 'calendar' where exists(select 1 from business_calendar_settings where business_id=p_business)
  union all select 'catalogs' where exists(select 1 from catalogs where business_id=p_business)
  union all select 'knowledge' where exists(select 1 from knowledge_entries where business_id=p_business)
  union all select 'customers' where exists(select 1 from customers where business_id=p_business)
  union all select 'workflows' where exists(select 1 from visual_workflows where business_id=p_business)
  union all select 'agents' where exists(select 1 from ai_agents where business_id=p_business)
  union all select 'sources' where exists(select 1 from business_intelligence_sources where business_id=p_business)
  union all select 'instagram' where exists(select 1 from instagram_connections where business_id=p_business)
  union all select 'whatsapp' where exists(select 1 from whatsapp_connections where business_id=p_business)
 ) used
$function$;

CREATE OR REPLACE FUNCTION public.product_has_history(p_business uuid, p_product uuid)
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 select exists(select 1 from public.order_items where product_id=p_product)
 or exists(select 1 from public.visual_workflow_versions where business_id=p_business and position(p_product::text in graph::text)>0)
 or exists(select 1 from public.visual_workflows where business_id=p_business and position(p_product::text in draft::text)>0)
 or exists(select 1 from public.conversation_states where business_id=p_business and position(p_product::text in collected::text)>0);
$function$;

CREATE OR REPLACE FUNCTION public.intelligence_snapshot(p_business uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
 select jsonb_build_object(
 'business',(select to_jsonb(b) from businesses b where b.id=p_business),
 'products',coalesce((select jsonb_agg(to_jsonb(p) order by p.id) from products p where p.business_id=p_business),'[]'),
 'agents',coalesce((select jsonb_agg(to_jsonb(a) order by a.id) from ai_agents a where a.business_id=p_business),'[]'),
 'knowledge',coalesce((select jsonb_agg(to_jsonb(k) order by k.id) from knowledge_entries k where k.business_id=p_business),'[]'),
 'workflows','[]'::jsonb);
$function$;

CREATE OR REPLACE FUNCTION public.apply_intelligence(p_business uuid, p_user uuid, p_revision integer, p_data jsonb, p_entities jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare v_state business_intelligence; e jsonb; f jsonb; v jsonb; v_id uuid; body text;
begin
 perform 1 from businesses where id=p_business for update;
 if not (exists(select 1 from business_users where business_id=p_business and user_id=p_user) or exists(select 1 from platform_admins where user_id=p_user)) then raise exception 'unauthorized'; end if;
 select * into v_state from business_intelligence where business_id=p_business for update;
 if not found or v_state.revision<>p_revision then raise exception 'stale_draft'; end if;
 perform 1 from products where business_id=p_business for update;
 perform 1 from ai_agents where business_id=p_business for update;
 perform 1 from knowledge_entries where business_id=p_business for update;
 if v_state.baseline is distinct from intelligence_snapshot(p_business) then raise exception 'platform_changed'; end if;
 if jsonb_array_length(p_entities)=0 or jsonb_array_length(p_entities)>60 then raise exception 'invalid_entities'; end if;
 for e in select * from jsonb_array_elements(p_entities) loop
  v_id:=(e->>'id')::uuid; v:='{}'; body:='';
  for f in select * from jsonb_array_elements(e->'facts') loop
   v:=v||jsonb_build_object(f->>'field',f->'value');
   if f->>'value' is not null then body:=body||(f->>'field')||': '||(f->>'value')||E'\n'; end if;
  end loop;
  case e->>'target'
   when 'product' then
    if exists(select 1 from products where id=v_id and business_id<>p_business) then raise exception 'unauthorized_target'; end if;
    insert into products(id,business_id,name,description,price_amount,currency,is_active,source,image_url)
     values(v_id,p_business,v->>'name',body,nullif(v->>'price','')::numeric,v->>'currency',false,'manual',nullif(v->>'imageUrl',''))
     on conflict(id) do update set name=excluded.name,description=excluded.description,price_amount=excluded.price_amount,currency=excluded.currency,image_url=excluded.image_url,updated_at=now();
   when 'agent' then
    if exists(select 1 from ai_agents where id=v_id and business_id<>p_business) then raise exception 'unauthorized_target'; end if;
    insert into ai_agents(id,business_id,name,instructions,is_active) values(v_id,p_business,'Agjenti AI',body,false)
     on conflict(id) do update set instructions=excluded.instructions,updated_at=now();
   -- A workflow is never applied from intelligence: it falls to invalid_target below.
   when 'profile' then
    if exists(select 1 from knowledge_entries where id=v_id and business_id<>p_business) then raise exception 'unauthorized_target'; end if;
    update businesses set name=coalesce(nullif(v->>'name',''),name),updated_at=now() where id=p_business;
    insert into knowledge_entries(id,business_id,title,body,is_active,intent_key) values(v_id,p_business,'Profili i biznesit',body,true,'business_profile')
     on conflict(id) do update set body=excluded.body,updated_at=now() where knowledge_entries.business_id=p_business;
   when 'knowledge','service' then
    if exists(select 1 from knowledge_entries where id=v_id and business_id<>p_business) then raise exception 'unauthorized_target'; end if;
    insert into knowledge_entries(id,business_id,title,body,is_active,intent_key) values(v_id,p_business,coalesce(v->>'title',v->>'name'),case when e->>'target'='knowledge' then v->>'body' else body end,true,case when e->>'target'='service' then 'service' else null end)
     on conflict(id) do update set title=excluded.title,body=excluded.body,updated_at=now();
   else raise exception 'invalid_target';
  end case;
 end loop;
 update business_intelligence set data=p_data,revision=revision+1,baseline=intelligence_snapshot(p_business),updated_at=now() where business_id=p_business;
 return p_revision+1;
end $function$;

CREATE OR REPLACE FUNCTION public.apply_product_csv_import_before_actions(p_business uuid, p_user uuid, p_id uuid, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare item jsonb; patch jsonb; variant jsonb; old products; saved products; receipt product_import_receipts; n integer:=0; ids uuid[]:='{}';
begin
 perform 1 from businesses where id=p_business and catalog_source='internal' for update;
 if not found or not (exists(select 1 from business_users where business_id=p_business and user_id=p_user) or exists(select 1 from platform_admins where user_id=p_user)) then raise exception 'unauthorized'; end if;
 select * into receipt from product_import_receipts where id=p_id;
 if found then
  if receipt.business_id<>p_business or receipt.user_id<>p_user or receipt.changes<>p_rows then raise exception 'invalid_receipt'; end if;
  return receipt.result_count;
 end if;
 if p_id is null or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 then raise exception 'invalid_import'; end if;
 for item in select value from jsonb_array_elements(p_rows) loop
  -- A change from a preview made before global order templates were removed is not a product field.
  patch:=(item->'patch')-'product_type_id'-'workflow_id'; old:=null;
  if jsonb_typeof(patch) is distinct from 'object' or exists(select 1 from jsonb_object_keys(patch) k where k not in ('name','sku','price_amount','currency','description','image_url','attributes','price_mode','price_max','price_unit')) then raise exception 'invalid_fields'; end if;
  if patch ? 'attributes' and (jsonb_typeof(patch->'attributes') is distinct from 'object' or octet_length((patch->'attributes')::text)>8192) then raise exception 'invalid_attributes'; end if;
  if item ? 'variants' and (jsonb_typeof(item->'variants') is distinct from 'array' or jsonb_array_length(item->'variants')>100) then raise exception 'invalid_variants'; end if;
  if item->>'id' is not null then
   select * into old from products where id=(item->>'id')::uuid and business_id=p_business for update;
   if old.id is null or exists(select 1 from jsonb_each(item->'before') e where case when e.key='updated_at' then old.updated_at is distinct from (e.value#>>'{}')::timestamptz else (to_jsonb(old)->e.key) is distinct from e.value end) then raise exception 'stale_product'; end if;
   if old.id=any(ids) then raise exception 'duplicate_product'; end if;
   ids:=array_append(ids,old.id);
  elsif exists(select 1 from products where business_id=p_business and (lower(btrim(sku))=lower(btrim(patch->>'sku')) or lower(btrim(name))=lower(btrim(patch->>'name')))) then raise exception 'stale_catalog';
  end if;
  if patch ? 'name' and (length(btrim(patch->>'name')) not between 2 and 180) then raise exception 'invalid_name'; end if;
  if patch ? 'price_amount' and ((patch->>'price_amount')::numeric < 0 or (patch->>'price_amount')::numeric > 9999999999.99) then raise exception 'invalid_price'; end if;
  if patch ? 'currency' and (patch->>'currency') !~ '^[A-Z]{3}$' then raise exception 'invalid_currency'; end if;
  if old.id is not null then
   update products set name=case when patch ? 'name' then patch->>'name' else name end,
    sku=case when patch ? 'sku' then patch->>'sku' else sku end,
    price_amount=case when patch ? 'price_amount' then (patch->>'price_amount')::numeric else price_amount end,
    currency=case when patch ? 'currency' then patch->>'currency' else currency end,
    description=case when patch ? 'description' then patch->>'description' else description end,
    image_url=case when patch ? 'image_url' then patch->>'image_url' else image_url end,
    attributes=case when patch ? 'attributes' then attributes||(patch->'attributes') else attributes end,
    price_mode=case when patch ? 'price_mode' then patch->>'price_mode' else price_mode end,
    price_max=case when patch ? 'price_max' then (patch->>'price_max')::numeric else price_max end,
    price_unit=case when patch ? 'price_unit' then nullif(btrim(patch->>'price_unit'),'') else price_unit end,
    updated_at=clock_timestamp() where id=old.id and business_id=p_business returning * into saved;
  else
   if nullif(btrim(patch->>'name'),'') is null then raise exception 'missing_name'; end if;
   insert into products(business_id,name,sku,price_amount,currency,description,image_url,is_active,source,attributes,price_mode,price_max,price_unit)
    values(p_business,patch->>'name',patch->>'sku',(patch->>'price_amount')::numeric,coalesce(patch->>'currency','ALL'),patch->>'description',patch->>'image_url',false,'manual',coalesce(patch->'attributes','{}'::jsonb),coalesce(patch->>'price_mode','fixed'),(patch->>'price_max')::numeric,nullif(btrim(patch->>'price_unit'),'')) returning * into saved;
  end if;
  -- Variants from the same rows: one per option combination, updated in place when it already exists.
  for variant in select value from jsonb_array_elements(coalesce(item->'variants','[]'::jsonb)) loop
   perform public.assert_product_variant(variant);
   insert into product_variants(business_id,product_id,options,sku,price_amount,is_active)
    values(p_business,saved.id,variant->'options',nullif(btrim(variant->>'sku'),''),(variant->>'price_amount')::numeric,true)
    on conflict(product_id,options) do update set sku=coalesce(excluded.sku,product_variants.sku),
     price_amount=coalesce(excluded.price_amount,product_variants.price_amount),is_active=true,updated_at=clock_timestamp();
  end loop;
  n:=n+1;
 end loop;
 insert into product_import_receipts(id,business_id,user_id,changes,result_count) values(p_id,p_business,p_user,p_rows,n);
 return n;
end $function$;

CREATE OR REPLACE FUNCTION public.assert_order_workflow_ready(p_business uuid, p_product uuid, p_source jsonb, p_order jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
 snapshot jsonb:=p_source#>'{processes,order,snapshot}';
 live boolean:=coalesce(p_source#>>'{context,execution,factOwner}','order')='order';
 source_order jsonb; source_execution jsonb; source_visual jsonb; visual jsonb:=p_order->'visual';
 linear jsonb; source_linear jsonb; g jsonb; f jsonb; binding jsonb;
 facts jsonb; workflow_key jsonb; binding_key jsonb; found_path boolean:=false;
begin
 source_order:=case when live then p_source else snapshot end;
 source_execution:=case when live then p_source#>'{context,execution}' else snapshot->'execution' end;
 source_visual:=case when snapshot is not null and not (live and coalesce(p_source#>>'{processes,active}','')='order'
  and p_source#>'{processes,auxiliary}' is null) then snapshot->'visual' else p_source->'visual' end;
 source_linear:=coalesce(source_execution->'linear',source_order->'linearSnapshot');
 linear:=coalesce(p_order#>'{context,execution,linear}',p_order->'linearSnapshot');
 if source_order->>'product_id' is distinct from p_product::text
  or source_execution->'orderReview' is distinct from p_order#>'{context,execution,orderReview}'
  or source_execution->>'orderConfirmed' is distinct from 'true'
  or source_execution->'orderTerms' is distinct from p_order#>'{context,execution,orderTerms}'
  or source_linear is distinct from linear
  or source_visual->>'versionId' is distinct from visual->>'versionId'
  or source_visual->>'nodeId' is distinct from visual->>'nodeId'
  or source_visual->'visited' is distinct from visual->'visited'
  or source_visual->'binding' is distinct from visual->'binding'
  or source_visual->'branchPorts' is distinct from visual->'branchPorts'
  or source_order->>'orderWorkflowSnapshot' is distinct from p_order->>'orderWorkflowSnapshot'
  then raise exception 'workflow_not_ready'; end if;

 if visual is not null and visual<>'null'::jsonb then
  -- Old immutable pins remain valid after republish, but explicit disable stops new actions.
  select v.graph into g from public.visual_workflow_versions v
   join public.visual_workflows w on w.business_id=v.business_id and w.enabled and w.published_version_id is not null
   where v.business_id=p_business and v.id::text=visual->>'versionId' for share of w;
  if not found or not public.valid_visual_graph(g,true)
   or not exists(select 1 from jsonb_array_elements(g->'nodes') n where n->>'id'=visual->>'nodeId')
   or jsonb_typeof(visual->'visited') is distinct from 'array' then raise exception 'workflow_not_ready'; end if;
  binding:=visual->'binding';
  if g->>'version'='1' then
   found_path:=binding is null and exists(select 1 from jsonb_array_elements(g->'nodes') n
    where n->>'kind'='product' and visual->'visited' ? (n->>'id'));
  else
   for f in select value from jsonb_array_elements(g->'flows') loop
    if jsonb_array_length(coalesce(f->'serviceIds','[]'::jsonb))>0 then continue; end if;
    if jsonb_array_length(coalesce(f->'productIds','[]'::jsonb))>0 and not (f->'productIds' ? p_product::text) then continue; end if;
    if binding is not null and (binding->>'flowId' is distinct from f->>'id' or binding#>>'{entity,kind}' is distinct from 'product'
      or binding#>>'{entity,id}' is distinct from p_product::text or not coalesce(f->'productIds' ? p_product::text,false)) then continue; end if;
    if (f->>'kind'='order' or (f->>'kind'='custom' and jsonb_array_length(coalesce(f->'productIds','[]'::jsonb))>0)
     or exists(select 1 from jsonb_array_elements(g->'nodes') n where n->>'kind'='product' and f->'nodeIds' ? (n->>'id')))
     and exists(select 1 from jsonb_array_elements_text(f->'nodeIds') id where visual->'visited' ? id) then found_path:=true; exit; end if;
   end loop;
  end if;
  if not found_path then raise exception 'workflow_not_ready'; end if;
 else
  -- Linear workflows no longer exist: an order without a visual pin is not ready.
  raise exception 'workflow_not_ready';
 end if;

 -- W2 confirmation equality key includes the exact workflow version and binding.
 -- Compare JSON, not serialization whitespace or a new client readiness flag.
 begin facts:=(p_order#>>'{context,execution,orderReview,factsKey}')::jsonb;
 exception when invalid_text_representation then raise exception 'confirmation_required'; end;
 workflow_key:=jsonb_build_array(visual->>'versionId',linear->>'versionId',p_order->>'orderWorkflowSnapshot');
 binding_key:=jsonb_build_array(visual#>>'{binding,flowId}',visual#>>'{binding,entity,kind}',visual#>>'{binding,entity,id}');
 if facts->0 is distinct from to_jsonb(p_product::text)
  or facts->2 is distinct from workflow_key or facts->3 is distinct from binding_key
  or facts->7 is distinct from p_order#>'{context,execution,orderTerms}'
  or jsonb_typeof(facts->4) is distinct from 'array' then raise exception 'confirmation_required'; end if;
 if exists(select 1 from jsonb_array_elements(facts->4) entry where jsonb_typeof(entry) is distinct from 'array'
   or jsonb_array_length(entry)<>2 or visual->'branchPorts'->(entry->>0) is distinct from entry->1)
  or jsonb_array_length(facts->4)<>(select count(*) from jsonb_object_keys(coalesce(visual->'branchPorts','{}'::jsonb)))
  then raise exception 'confirmation_required'; end if;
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
      and length(btrim(instructions)) > 0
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


alter table public.conversation_states drop constraint if exists conversation_states_workflow_fk;
alter table public.agent_training_memories drop constraint if exists agent_training_memories_workflow_id_step_key_fkey;
alter table public.agent_training_memories drop constraint if exists agent_training_memories_workflow_id_fkey;
alter table public.assistant_workflow_changes drop constraint if exists assistant_workflow_changes_workflow_id_fkey;
alter table public.products drop constraint if exists products_workflow_id_fkey;
alter table public.products drop column if exists workflow_id;

drop table if exists public.product_workflow_drafts;
drop table if exists public.linear_workflow_versions;
drop table if exists public.workflow_steps;
drop table if exists public.workflows;
drop function if exists public.snapshot_linear_workflow();
drop function if exists public.assistant_orderflow_snapshot(uuid,uuid);

update public.business_discovery d set baseline=public.intelligence_snapshot(d.business_id) from migration_20261130b.discovery m where m.business_id=d.business_id;
update public.business_intelligence i set baseline=public.intelligence_snapshot(i.business_id) from migration_20261130b.intelligence m where m.business_id=i.business_id;
drop schema migration_20261130b cascade;
