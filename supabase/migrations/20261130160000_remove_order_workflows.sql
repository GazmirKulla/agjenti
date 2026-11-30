-- Workflows no longer create orders: the agent takes orders only from the products, through the process the
-- server builds (visual_workflow_versions.automatic). A business's own workflow keeps support, bookings and actions.
--
-- 1. Data (approved by the owner of the platform on 30 November): the two linear order workflows are deleted with
--    their steps and versions, and the products linked to them are unlinked (they are ordered like every product).
--    A JSON copy was taken before. No conversation in progress and no order used them.
-- 2. A workflow of the owner's may not contain a product step, an order flow or a flow linked to products: refused
--    on every write of visual_workflows.draft and of a non-automatic visual_workflow_versions row.
-- 3. submit_process_order accepts an order only from an automatic version, with no workflow pinned on the product.
-- 4. configure_product_batch no longer links products to a workflow; save_products_with_visual_flow,
--    save_product_workflow and apply_assistant_orderflow are dropped (no caller left).
--
-- The empty tables and products.workflow_id are dropped by a later migration, once nothing reads them.
-- Rollback: recreate the functions from 20261130120000 and earlier; the deleted rows are in the JSON copy only.
begin;

create or replace function public.visual_graph_creates_orders(p_graph jsonb) returns boolean language sql immutable as $$
 select exists(select 1 from jsonb_array_elements(coalesce(p_graph->'nodes','[]'::jsonb)) n where n->>'kind'='product')
  or exists(select 1 from jsonb_array_elements(coalesce(p_graph->'flows','[]'::jsonb)) f
   where f->>'kind'='order' or jsonb_array_length(coalesce(f->'productIds','[]'::jsonb))>0)
$$;
revoke all on function public.visual_graph_creates_orders(jsonb) from public, anon, authenticated;

-- A draft that was never published (no version of the owner's own) and still carries order steps is the old
-- starter template: nothing runs from it, so it is removed and the editor opens on the new starter.
delete from public.visual_workflows w where w.published_version_id is null and public.visual_graph_creates_orders(w.draft)
 and not exists(select 1 from public.visual_workflow_versions v where v.business_id=w.business_id and not v.automatic);

-- A workflow already published with order steps cannot be fixed here: stop and name it.
do $$ declare names text; begin
 select string_agg(distinct b.name, ', ') into names from public.businesses b where exists(select 1 from public.visual_workflows w
  where w.business_id=b.id and (public.visual_graph_creates_orders(w.draft) or exists(select 1 from public.visual_workflow_versions v
   where v.id=w.published_version_id and not v.automatic and public.visual_graph_creates_orders(v.graph))));
 if names is not null then raise exception 'order_workflows_in_use: %', names; end if;
end $$;

create or replace function public.refuse_order_workflow() returns trigger language plpgsql set search_path=public,pg_temp as $$
begin
 -- Each table has its own column: read only the one this row has.
 if tg_table_name='visual_workflows' then
  if public.visual_graph_creates_orders(new.draft) then raise exception 'order_workflow_not_allowed'; end if;
 elsif not new.automatic and public.visual_graph_creates_orders(new.graph) then raise exception 'order_workflow_not_allowed'; end if;
 return new;
end $$;
drop trigger if exists refuse_order_workflow on public.visual_workflows;
create trigger refuse_order_workflow before insert or update of draft on public.visual_workflows
 for each row execute function public.refuse_order_workflow();
drop trigger if exists refuse_order_workflow on public.visual_workflow_versions;
create trigger refuse_order_workflow before insert on public.visual_workflow_versions
 for each row execute function public.refuse_order_workflow();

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
 -- Orders come only from the process the server builds from the products, never from a workflow of the business.
 select wv.graph into graph from public.visual_workflow_versions wv where wv.business_id=p_business and wv.id=(instance->>'versionId')::uuid and wv.automatic;
 if graph is null then raise exception 'workflow_not_ready'; end if;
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
 -- No workflow is ever pinned on the product of an order.
 if instance#>>'{productWorkflow,workflowId}' is not null or instance#>>'{productWorkflow,versionId}' is not null then raise exception 'product_workflow_changed'; end if;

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

CREATE OR REPLACE FUNCTION public.configure_product_batch(p_business uuid, p_user uuid, p_ids uuid[], p_expected jsonb, p_changes jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare p public.products; n integer:=0; next_active boolean;
begin
 perform public.assert_business_operator(p_business,p_user);
 if cardinality(p_ids) not between 1 and 100 or (select count(distinct x) from unnest(p_ids) x)<>cardinality(p_ids)
 or p_expected is null or p_changes is null or p_changes-'is_active'-'updated_at'<>'{}'::jsonb then raise exception 'invalid_batch'; end if;
 if exists(select 1 from public.businesses where id=p_business and catalog_source='external') then raise exception 'external_catalog'; end if;
 for p in select * from public.products where business_id=p_business and id=any(p_ids) order by id for update loop
  if p.archived_at is not null or p.updated_at is distinct from (p_expected->>p.id::text)::timestamptz then raise exception 'stale_product'; end if;
  next_active:=coalesce((p_changes->>'is_active')::boolean,p.is_active);
  if next_active and (not public.product_price_ready(p) or p.currency!~'^[A-Z]{3}$') then raise exception 'invalid_active_product'; end if;
  update public.products set is_active=next_active,
   updated_at=greatest(clock_timestamp(),p.updated_at+interval '1 microsecond') where id=p.id;
  n:=n+1;
 end loop;
 if n<>cardinality(p_ids) then raise exception 'invalid_batch_targets'; end if;
 return n;
end $function$;

drop function if exists public.save_products_with_visual_flow(uuid,uuid,integer,text,text,jsonb);
drop function if exists public.save_product_workflow(uuid,uuid,uuid,integer,jsonb,text,text,uuid,jsonb);
drop function if exists public.apply_assistant_orderflow(uuid,uuid,uuid,text,jsonb,jsonb);

-- 1. The order workflows themselves (a JSON copy was taken first).
alter table public.products disable trigger module_entitlement_guard;
update public.products set workflow_id=null where workflow_id is not null;
alter table public.products enable trigger module_entitlement_guard;
-- Removing them is not an edit: no version snapshot is taken and no module gate applies.
alter table public.workflow_steps disable trigger snapshot_linear_steps;
alter table public.workflows disable trigger snapshot_linear_name;
alter table public.workflow_steps disable trigger module_entitlement_guard;
alter table public.workflows disable trigger module_entitlement_guard;
alter table public.linear_workflow_versions disable trigger module_entitlement_guard;
alter table public.product_workflow_drafts disable trigger module_entitlement_guard;
delete from public.product_workflow_drafts;
delete from public.linear_workflow_versions;
delete from public.workflow_steps;
delete from public.workflows;
alter table public.workflow_steps enable trigger snapshot_linear_steps;
alter table public.workflows enable trigger snapshot_linear_name;
alter table public.workflow_steps enable trigger module_entitlement_guard;
alter table public.workflows enable trigger module_entitlement_guard;
alter table public.linear_workflow_versions enable trigger module_entitlement_guard;
alter table public.product_workflow_drafts enable trigger module_entitlement_guard;

commit;
