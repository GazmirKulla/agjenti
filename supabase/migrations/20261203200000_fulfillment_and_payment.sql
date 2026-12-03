-- Delivery and payment as one platform concept (spec "Dorëzimi dhe pagesa", phase 1).
--
-- * fulfillment_methods / fulfillment_zones / payment_methods / fulfillment_method_payments: the business's own
--   configuration. The delivery fields a method asks come from a catalog in code (city, address, zip, floor,
--   landmark, email, note, country); a method only chooses which and whether each is required.
-- * products.fulfillment_method_ids: the methods a product allows (null: all of the business's).
-- * orders: items_amount, fulfillment_fee and the snapshot the customer confirmed (fulfillment, delivery, payment);
--   total_amount = items_amount + fulfillment_fee whenever there is a fee.
-- * save_fulfillment_config: the settings page and the Assistant replace the whole configuration in one call.
-- * order_fulfillment: checks a submitted choice against the configuration and computes the fee again;
--   submit_process_order stores it and adds the fee to the total. A business without an active method orders as before.
-- * order_dispatch_payload: contract 2.1 adds fulfillment, payment, shipping and total when the order has them;
--   expectedTotal stays the items total, so a website of contract 2 keeps checking it as before.
-- * finish_order_change: a change of items keeps the order's delivery fee in its total.
--
-- Deploy: apply before the release that builds the delivery steps; the current release never sends a fulfillment
-- input, so its orders go through the "no configuration" path unchanged.
-- Rollback: recreate submit_process_order from 20261201120000, order_dispatch_payload and finish_order_change from
-- their latest migrations, then drop the two functions, the four tables and the new columns.
begin;

create table public.fulfillment_methods (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete cascade,
 kind text not null check (kind in ('courier','pickup','digital','onsite')),
 label text not null check (length(btrim(label)) between 1 and 80),
 is_active boolean not null default true,
 position integer not null default 0,
 fee_mode text not null default 'none' check (fee_mode in ('none','flat','zone')),
 flat_fee numeric(12,2) check (flat_fee is null or flat_fee >= 0),
 free_above numeric(12,2) check (free_above is null or free_above > 0),
 eta text check (eta is null or length(eta) <= 120),
 notes text check (notes is null or length(notes) <= 500),
 customer_fields jsonb not null default '[]'::jsonb check (jsonb_typeof(customer_fields) = 'array'),
 source text not null default 'platform' check (source in ('platform','website')),
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 check (fee_mode <> 'flat' or flat_fee is not null),
 unique (id, business_id)
);
create unique index fulfillment_methods_label on public.fulfillment_methods(business_id, lower(btrim(label)));

create table public.fulfillment_zones (
 id uuid primary key default gen_random_uuid(),
 method_id uuid not null,
 business_id uuid not null,
 label text not null check (length(btrim(label)) between 1 and 80),
 fee numeric(12,2) not null check (fee >= 0),
 eta text check (eta is null or length(eta) <= 120),
 position integer not null default 0,
 is_fallback boolean not null default false,
 foreign key (method_id, business_id) references public.fulfillment_methods(id, business_id) on delete cascade
);
create unique index fulfillment_zones_label on public.fulfillment_zones(method_id, lower(btrim(label)));
create unique index fulfillment_zones_fallback on public.fulfillment_zones(method_id) where is_fallback;

create table public.payment_methods (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete cascade,
 kind text not null check (kind in ('cash_on_delivery','bank_transfer','pok','pay_on_pickup')),
 label text not null check (length(btrim(label)) between 1 and 80),
 instructions text check (instructions is null or length(instructions) <= 500),
 is_active boolean not null default true,
 position integer not null default 0,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (id, business_id)
);
create unique index payment_methods_label on public.payment_methods(business_id, lower(btrim(label)));

create table public.fulfillment_method_payments (
 method_id uuid not null,
 payment_method_id uuid not null,
 business_id uuid not null,
 primary key (method_id, payment_method_id),
 foreign key (method_id, business_id) references public.fulfillment_methods(id, business_id) on delete cascade,
 foreign key (payment_method_id, business_id) references public.payment_methods(id, business_id) on delete cascade
);

alter table public.products add column fulfillment_method_ids uuid[];
alter table public.orders
 add column items_amount numeric,
 add column fulfillment_fee numeric check (fulfillment_fee is null or fulfillment_fee >= 0),
 add column fulfillment jsonb,
 add column delivery jsonb,
 add column payment jsonb,
 add constraint orders_total_with_fee check (fulfillment_fee is null or items_amount is not null and total_amount = items_amount + fulfillment_fee);

alter table public.fulfillment_methods enable row level security;
alter table public.fulfillment_zones enable row level security;
alter table public.payment_methods enable row level security;
alter table public.fulfillment_method_payments enable row level security;
revoke all on public.fulfillment_methods, public.fulfillment_zones, public.payment_methods, public.fulfillment_method_payments from public, anon, authenticated;
grant select on public.fulfillment_methods, public.fulfillment_zones, public.payment_methods, public.fulfillment_method_payments to authenticated;
grant all on public.fulfillment_methods, public.fulfillment_zones, public.payment_methods, public.fulfillment_method_payments to service_role;
create policy "tenant select fulfillment methods" on public.fulfillment_methods for select to authenticated using (public.is_business_member(business_id));
create policy "tenant select fulfillment zones" on public.fulfillment_zones for select to authenticated using (public.is_business_member(business_id));
create policy "tenant select payment methods" on public.payment_methods for select to authenticated using (public.is_business_member(business_id));
create policy "tenant select fulfillment method payments" on public.fulfillment_method_payments for select to authenticated using (public.is_business_member(business_id));

-- p_config = {"methods":[{id,kind,label,isActive,feeMode,flatFee,freeAbove,eta,notes,customerFields:[{key,required}],
--   zones:[{id,label,fee,eta,isFallback}],paymentIds:[uuid]}],"payments":[{id,kind,label,instructions,isActive}]}.
-- Ids come from the caller (kept across saves); the whole configuration is replaced. Orders keep their own snapshot.
create function public.save_fulfillment_config(p_business uuid, p_config jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare m jsonb; z jsonb; p jsonb; f jsonb; pid text; n integer; k integer; mid uuid;
 catalog constant text[]:=array['city','address','zip','floor','landmark','email','note','country'];
begin
 if jsonb_typeof(p_config) is distinct from 'object' or (p_config-'methods'-'payments')<>'{}'::jsonb
   or jsonb_typeof(p_config->'methods') is distinct from 'array' or jsonb_typeof(p_config->'payments') is distinct from 'array'
   or jsonb_array_length(p_config->'methods')>10 or jsonb_array_length(p_config->'payments')>10 then raise exception 'invalid_fulfillment_config'; end if;
 perform 1 from public.businesses where id=p_business for update;
 if not found then raise exception 'business_unavailable'; end if;
 delete from public.fulfillment_methods where business_id=p_business;
 delete from public.payment_methods where business_id=p_business;
 for p, n in select value, ordinality from jsonb_array_elements(p_config->'payments') with ordinality loop
  insert into public.payment_methods(id,business_id,kind,label,instructions,is_active,position)
  values((p->>'id')::uuid,p_business,p->>'kind',btrim(p->>'label'),nullif(btrim(coalesce(p->>'instructions','')),''),coalesce((p->>'isActive')::boolean,true),n);
 end loop;
 for m, n in select value, ordinality from jsonb_array_elements(p_config->'methods') with ordinality loop
  if jsonb_typeof(coalesce(m->'customerFields','[]'))<>'array' or jsonb_typeof(coalesce(m->'zones','[]'))<>'array'
    or jsonb_typeof(coalesce(m->'paymentIds','[]'))<>'array' or jsonb_array_length(coalesce(m->'zones','[]'))>30 then raise exception 'invalid_fulfillment_config'; end if;
  for f in select value from jsonb_array_elements(coalesce(m->'customerFields','[]')) loop
   if jsonb_typeof(f)<>'object' or not (f->>'key'=any(catalog)) or jsonb_typeof(f->'required')<>'boolean' then raise exception 'invalid_fulfillment_field'; end if;
  end loop;
  if (select count(distinct value->>'key') from jsonb_array_elements(coalesce(m->'customerFields','[]')))<>jsonb_array_length(coalesce(m->'customerFields','[]'))
    then raise exception 'invalid_fulfillment_field'; end if;
  if m->>'feeMode'='zone' and jsonb_array_length(coalesce(m->'zones','[]'))=0 then raise exception 'fulfillment_zones_required'; end if;
  insert into public.fulfillment_methods(id,business_id,kind,label,is_active,position,fee_mode,flat_fee,free_above,eta,notes,customer_fields)
  values((m->>'id')::uuid,p_business,m->>'kind',btrim(m->>'label'),coalesce((m->>'isActive')::boolean,true),n,coalesce(m->>'feeMode','none'),
   case when m->>'feeMode'='flat' then (m->>'flatFee')::numeric end,(m->>'freeAbove')::numeric,nullif(btrim(coalesce(m->>'eta','')),''),
   nullif(btrim(coalesce(m->>'notes','')),''),
   coalesce((select jsonb_agg(jsonb_build_object('key',value->>'key','required',(value->>'required')::boolean)) from jsonb_array_elements(coalesce(m->'customerFields','[]'))),'[]'::jsonb))
  returning id into mid;
  if m->>'feeMode'='zone' then
   for z, k in select value, ordinality from jsonb_array_elements(m->'zones') with ordinality loop
    insert into public.fulfillment_zones(id,method_id,business_id,label,fee,eta,position,is_fallback)
    values(coalesce((z->>'id')::uuid,gen_random_uuid()),mid,p_business,btrim(z->>'label'),(z->>'fee')::numeric,nullif(btrim(coalesce(z->>'eta','')),''),k,coalesce((z->>'isFallback')::boolean,false));
   end loop;
  end if;
  for pid in select value from jsonb_array_elements_text(coalesce(m->'paymentIds','[]')) loop
   insert into public.fulfillment_method_payments(method_id,payment_method_id,business_id) values(mid,pid::uuid,p_business);
  end loop;
 end loop;
 return jsonb_build_object('methods',(select count(*) from public.fulfillment_methods where business_id=p_business),
  'payments',(select count(*) from public.payment_methods where business_id=p_business));
exception when invalid_text_representation or not_null_violation or check_violation or foreign_key_violation or unique_violation then
 raise exception 'invalid_fulfillment_config';
end $$;

-- p_input: the order action's input; its "fulfillment" is JSON text {methodId, zoneId, paymentId, fee, fields:{key:value}}.
-- Returns null when the business has no active method (orders as before), else
-- {fee, fulfillment:{method_id,kind,label,zone_id,zone,eta}, delivery:{key:value}, payment:{method_id,kind,label,instructions}|null}.
create function public.order_fulfillment(p_business uuid, p_input jsonb, p_lines jsonb, p_items numeric)
returns jsonb language plpgsql stable security definer set search_path=pg_catalog,pg_temp as $$
declare raw jsonb; m public.fulfillment_methods; z public.fulfillment_zones; pm public.payment_methods;
 fee numeric; delivery jsonb:='{}'::jsonb; f jsonb; v text; payments integer;
begin
 if not exists(select 1 from public.fulfillment_methods where business_id=p_business and is_active) then
  if p_input ? 'fulfillment' then raise exception 'fulfillment_changed'; end if;
  return null;
 end if;
 if not p_input ? 'fulfillment' then raise exception 'fulfillment_changed'; end if;
 begin raw:=(p_input->>'fulfillment')::jsonb; exception when others then raise exception 'invalid_fulfillment'; end;
 if jsonb_typeof(raw) is distinct from 'object' or jsonb_typeof(coalesce(raw->'fields','{}'))<>'object' then raise exception 'invalid_fulfillment'; end if;
 begin
  select * into m from public.fulfillment_methods where business_id=p_business and is_active and id=(raw->>'methodId')::uuid;
  if not found then raise exception 'fulfillment_changed'; end if;
  -- Every product of the order allows this method (no list: all of them).
  if exists(select 1 from jsonb_array_elements(p_lines) l join public.products pr on pr.id=(l.value->>'product_id')::uuid and pr.business_id=p_business
    where pr.fulfillment_method_ids is not null and not (m.id=any(pr.fulfillment_method_ids))) then raise exception 'fulfillment_not_allowed'; end if;
  for f in select value from jsonb_array_elements(m.customer_fields) loop
   v:=nullif(btrim(coalesce(raw->'fields'->>(f->>'key'),'')),'');
   if v is null and (f->>'required')::boolean then raise exception 'delivery_details_required'; end if;
   if length(v)>500 then raise exception 'invalid_fulfillment'; end if;
   if v is not null then delivery:=delivery||jsonb_build_object(f->>'key',v); end if;
  end loop;
  if m.fee_mode='zone' then
   select * into z from public.fulfillment_zones where method_id=m.id and id=(raw->>'zoneId')::uuid;
   if not found then raise exception 'fulfillment_changed'; end if;
   fee:=z.fee;
  elsif m.fee_mode='flat' then fee:=m.flat_fee;
  else fee:=0; end if;
  if m.free_above is not null and p_items>=m.free_above then fee:=0; end if;
  -- What the customer reviewed: a fee that changed since is not this order.
  if (raw->>'fee')::numeric is distinct from fee then raise exception 'fulfillment_fee_changed'; end if;
  select count(*) into payments from public.fulfillment_method_payments mp join public.payment_methods p on p.id=mp.payment_method_id and p.is_active where mp.method_id=m.id;
  if payments>0 then
   select p.* into pm from public.fulfillment_method_payments mp join public.payment_methods p on p.id=mp.payment_method_id and p.is_active
    where mp.method_id=m.id and p.id=(raw->>'paymentId')::uuid;
   if not found then raise exception 'fulfillment_changed'; end if;
  elsif raw->>'paymentId' is not null then raise exception 'fulfillment_changed'; end if;
 exception when invalid_text_representation then raise exception 'invalid_fulfillment';
 end;
 return jsonb_build_object('fee',fee,
  'fulfillment',jsonb_build_object('method_id',m.id,'kind',m.kind,'label',m.label,'zone_id',z.id,'zone',z.label,'eta',coalesce(z.eta,m.eta)),
  'delivery',delivery,
  'payment',case when pm.id is null then null else jsonb_build_object('method_id',pm.id,'kind',pm.kind,'label',pm.label,'instructions',pm.instructions) end);
end $$;

revoke all on function public.save_fulfillment_config(uuid,jsonb), public.order_fulfillment(uuid,jsonb,jsonb,numeric) from public, anon, authenticated;
grant execute on function public.save_fulfillment_config(uuid,jsonb), public.order_fulfillment(uuid,jsonb,jsonb,numeric) to service_role;

CREATE OR REPLACE FUNCTION public.submit_process_order(p_business uuid, p_conversation uuid, p_revision integer, p_action uuid, p_user uuid, p_job bigint, p_token uuid, p_files jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
 c public.conversations; s public.conversation_states; b public.businesses; prior public.order_submissions;
 job public.workflow_inbound_queue; instance jsonb; action jsonb; input jsonb; graph jsonb; flow jsonb;
 review jsonb; saved_review jsonb; reviewed_at timestamptz; p_order jsonb; p_automated boolean:=p_user is null;
 cid uuid; oid uuid; tid uuid; request_payload jsonb; url text;
 raw_lines jsonb; item jsonb; line jsonb; lines jsonb:='[]'::jsonb; seen text[]:='{}'; currency text; total numeric:=0; n integer;
 lp public.products; lv public.product_variants; ff jsonb;
begin
 if p_automated then
  select * into job from public.workflow_inbound_queue where id=p_job and business_id=p_business and lease_token=p_token
    and status='processing' and leased_until>now() for update;
  if not found then raise exception 'lease_lost'; end if;
 else
  perform public.assert_order_actor(p_business,p_user);
  if p_job is not null or p_token is not null then raise exception 'invalid_order_scope'; end if;
 end if;
 -- Photos of this conversation for the items: the agent's (the customer sent them to the question) or the ones staff chose.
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
   or p_automated and coalesce((action#>>'{approval,expiresAt}')::numeric,0)<=extract(epoch from clock_timestamp())*1000
   or action#>>'{approval,waitId}' is null then raise exception 'confirmation_required'; end if;
 -- Staff confirm what the customer approved and the server recorded for review then, within 7 days; the terms,
 -- the variant and every line are checked against the current product below, as for any order.
 if not p_automated then
  select confirmation, created_at into saved_review, reviewed_at from public.process_order_reviews
    where business_id=p_business and conversation_id=p_conversation and action_id=p_action;
  if not found or saved_review is distinct from review or reviewed_at<=clock_timestamp()-interval '7 days' then raise exception 'confirmation_required'; end if;
 end if;
 select * into b from public.businesses where id=p_business for share;
 if p_automated and not coalesce(c.auto_reply,b.auto_reply,false) then raise exception 'ownership_lost'; end if;
 if not public.business_module_allowed(p_business,'orders') or not public.business_module_allowed(p_business,'products')
   or not public.business_module_allowed(p_business,'workflows') then raise exception 'module_disabled'; end if;
 if exists(select 1 from jsonb_array_elements(coalesce(b.agent_collection_policy->'scopes','[]'::jsonb)) scope
   where scope->>'versionId'=instance->>'versionId' and scope->>'flowId'=instance->>'definitionId' and scope->>'mode'='collection_only')
   then raise exception 'collection_effect_denied'; end if;
 -- Orders come only from the process the server builds from the products, never from a workflow of the business.
 select wv.graph into graph from public.visual_workflow_versions wv where wv.business_id=p_business and wv.id=(instance->>'versionId')::uuid and wv.automatic;
 if graph is null then raise exception 'workflow_not_ready'; end if;
 if graph->>'version'='2' then
  select f into flow from jsonb_array_elements(graph->'flows') f where f->>'id'=instance->>'definitionId';
  if flow is null then raise exception 'workflow_not_ready'; end if;
 end if;

 if input ? 'lines' then
  -- Several items: each line is one of this conversation's instances of the same order flow and version.
  begin raw_lines:=(input->>'lines')::jsonb; exception when others then raise exception 'invalid_order_input'; end;
  if jsonb_typeof(raw_lines) is distinct from 'array' or jsonb_array_length(raw_lines) not between 1 and 10 then raise exception 'invalid_lines'; end if;
  if input ? 'productId' then raise exception 'invalid_order_input'; end if;
  if p_files is not null and exists(select 1 from jsonb_each(p_files) f where jsonb_typeof(f.value) is distinct from 'object') then raise exception 'invalid_order_scope'; end if;
  for line, n in select value, ordinality from jsonb_array_elements(raw_lines) with ordinality loop
   if jsonb_typeof(line) is distinct from 'object' or line->>'instanceId' is null or line->>'instanceId'=any(seen) then raise exception 'invalid_lines'; end if;
   seen:=seen||(line->>'instanceId');
   item:=s.collected->'instances'->(line->>'instanceId');
   if item is null or item->>'definitionId' is distinct from instance->>'definitionId' or item->>'versionId' is distinct from instance->>'versionId'
     then raise exception 'invalid_lines'; end if;
   line:=public.process_order_line(p_business,p_conversation,flow,item,line,p_files->(line->>'instanceId'));
   if currency is null then currency:=line->>'currency'; elsif currency<>line->>'currency' then raise exception 'mixed_currency'; end if;
   total:=total+(line->>'line_total')::numeric;
   lines:=lines||jsonb_build_array(line);
  end loop;
 else
  -- One product, as before: the order's own instance is the line.
  line:=public.process_order_line(p_business,p_conversation,flow,instance,input,p_files);
  currency:=line->>'currency'; total:=(line->>'line_total')::numeric; lines:=jsonb_build_array(line);
 end if;

 -- Delivery and payment, when the business configured them: the method, its fields, zone and payment are checked
 -- and the fee computed again here; null keeps the four customer fields of before.
 ff:=public.order_fulfillment(p_business,input,lines,total);
 -- The name is always needed; the phone, and (without configured delivery) the address, unless the business made them optional.
 if nullif(btrim(input->>'name'),'') is null
   or nullif(btrim(input->>'phone'),'') is null and public.customer_field_required(p_business,'phone')
   or ff is null and nullif(btrim(input->>'address'),'') is null and public.customer_field_required(p_business,'address') then raise exception 'customer_required'; end if;
 if coalesce(s.cart,'[]'::jsonb)<>'[]'::jsonb then raise exception 'unsupported_order_scope'; end if;
 if p_automated then
  perform 1 from public.business_automation_policies where business_id=p_business and local_orders for share;
  if not found then
    insert into public.process_order_reviews(business_id,conversation_id,action_id,confirmation)
      values(p_business,p_conversation,p_action,review);
    return jsonb_build_object('status','awaiting_staff','dispatch',false);
  end if;
 end if;
 -- Integration payload projection only; the process snapshot remains the only writable conversation state.
 p_order:=jsonb_build_object('customer',jsonb_build_object('name',input->>'name','phone',input->>'phone',
   'city',coalesce(ff#>>'{delivery,city}',input->>'city'),'address',coalesce(ff#>>'{delivery,address}',input->>'address')));
 if ff is not null then p_order:=p_order||jsonb_build_object('fulfillment',ff->'fulfillment','delivery',ff->'delivery','payment',ff->'payment'); end if;
 if input ? 'lines' then
  p_order:=p_order||jsonb_build_object('lines',(select jsonb_agg(jsonb_build_object('product_id',l->'product_id','product_name',l->'product_name',
    'variant_id',l->'variant_id','variant_sku',l->'variant_sku','fields',l->'fields','quantity',l->'quantity','unit',l->'unit',
    'unit_amount',l->'unit_amount','line_total',l->'line_total') order by k) from jsonb_array_elements(lines) with ordinality t(l,k)));
 else
  p_order:=p_order||jsonb_build_object('product_id',lines#>'{0,product_id}','variant_id',lines#>'{0,variant_id}','variant_sku',lines#>'{0,variant_sku}',
    'fields',lines#>'{0,fields}','quantity',lines#>'{0,quantity}','unit',lines#>'{0,unit}');
 end if;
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
  insert into public.orders(business_id,conversation_id,customer_id,status,currency,total_amount,payload,items_amount,fulfillment_fee,fulfillment,delivery,payment)
    values(p_business,c.id,cid,'pending_reconciliation',currency,total+coalesce((ff->>'fee')::numeric,0),p_order,
      case when ff is not null then total end,(ff->>'fee')::numeric,ff->'fulfillment',ff->'delivery',ff->'payment') returning id into oid;
  -- Each item's selection in the product's own keys, the same shape as the owner's order.
  insert into public.order_items(order_id,product_id,variant_id,quantity,options,unit_amount,selection,position)
    select oid,(l->>'product_id')::uuid,(l->>'variant_id')::uuid,(l->>'quantity')::numeric,coalesce(l->'fields','{}'),(l->>'unit_amount')::numeric,
      case when jsonb_typeof(l->'selection')='object' then l->'selection' end,k::integer
    from jsonb_array_elements(lines) with ordinality t(l,k);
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
  for line, n in select value, ordinality from jsonb_array_elements(lines) with ordinality loop
   if line->>'missing' is not null then
     return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason','missing_field','field',line->>'missing','line',n);
   end if;
   if line->>'invalid' is not null then
     return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason','invalid_field','field',line->>'invalid','line',n);
   end if;
   select * into lp from public.products where id=(line->>'product_id')::uuid and business_id=p_business;
   lv:=null;
   if line->>'variant_id' is not null then select * into lv from public.product_variants where id=(line->>'variant_id')::uuid and business_id=p_business; end if;
   begin
     perform public.check_order_selection(p_business,p_conversation,lp,lv,line->'check_selection');
   exception when raise_exception then
     return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason',sqlerrm,'line',n);
   end;
  end loop;
  -- The same request as the owner's order (contract v2). A product the website does not know stays here.
  request_payload:=public.order_dispatch_payload(p_business,oid,'agent');
  if request_payload ? 'reason' then
    return public.finish_order_submission(p_business,oid,tid,'local_only',null)||(request_payload-'dispatch');
  end if;
  -- Only the transaction winner gets permission to dispatch. Losing this response
  -- also loses permission: a retry reads the ledger and requires reconciliation.
  return jsonb_build_object('orderId',oid,'attemptId',tid,'status','pending_reconciliation','dispatch',true,'payload',request_payload);
end $function$;

CREATE OR REPLACE FUNCTION public.order_dispatch_payload(p_business uuid, p_order uuid, p_source text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare o orders; it order_items; c conversations; item jsonb; items jsonb:='[]'::jsonb; n integer:=0;
begin
 if p_source not in ('owner_manual','agent') then raise exception 'invalid_order_scope'; end if;
 select * into o from orders where id=p_order and business_id=p_business;
 if not found then raise exception 'submission_unavailable'; end if;
 for it in select * from order_items where order_id=o.id order by position nulls first, id loop
  n:=n+1;
  -- Orders from before lines kept the selection on the order.
  item:=order_dispatch_item(p_business, it.product_id, it.variant_id, it.quantity, it.unit_amount,
   coalesce(it.selection, o.payload->'selection'), o.currency);
  if item ? 'reason' then return item || jsonb_build_object('line',n); end if;
  items:=items||jsonb_build_array(item);
 end loop;
 if n=0 then return jsonb_build_object('reason','unmapped_product'); end if;
 select * into c from conversations where id=o.conversation_id and business_id=p_business;
 return jsonb_build_object('version',2,'channel',c.channel,'source',p_source,
  'customer',o.payload->'customer','fields','{}'::jsonb,'note',o.payload->'note','currency',o.currency,'expectedTotal',coalesce(o.items_amount,o.total_amount),
  'items',items)
  -- Contract 2.1: the delivery and payment the customer confirmed. expectedTotal stays the items total (as in v2);
  -- shipping is the fee and total what the customer pays.
  || case when o.fulfillment is null then '{}'::jsonb else jsonb_build_object(
   'fulfillment',jsonb_build_object('methodId',o.fulfillment->>'method_id','kind',o.fulfillment->>'kind','label',o.fulfillment->>'label',
     'zone',o.fulfillment->>'zone','fee',o.fulfillment_fee,'fields',coalesce(o.delivery,'{}'::jsonb)),
   'payment',case when o.payment is null then null else jsonb_build_object('methodId',o.payment->>'method_id','kind',o.payment->>'kind','label',o.payment->>'label') end,
   'shipping',o.fulfillment_fee,'total',o.total_amount) end;
end $function$;

CREATE OR REPLACE FUNCTION public.finish_order_change(p_business uuid, p_change uuid, p_status text, p_error text DEFAULT NULL::text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ch order_changes; o orders;
begin
 if p_status not in ('accepted','rejected','uncertain') then raise exception 'invalid_status'; end if;
 select * into ch from order_changes where change_id=p_change and business_id=p_business for update;
 if not found then raise exception 'change_not_found'; end if;
 -- A result arrives once; a settled change never moves again.
 if ch.status not in ('pending','uncertain') then return to_jsonb(ch); end if;
 if p_status='accepted' then
  select * into o from orders where id=ch.order_id and business_id=p_business for update;
  update orders set payload=order_change_apply(o.payload, ch.changes), updated_at=now(),
   -- The items' new total; a delivery fee the order holds stays part of it.
   items_amount=case when ch.changes ? 'lines' and items_amount is not null then (ch.changes->>'total')::numeric else items_amount end,
   total_amount=case when ch.changes ? 'lines' then (ch.changes->>'total')::numeric+coalesce(fulfillment_fee,0) else total_amount end,
   currency=case when ch.changes ? 'lines' then ch.changes->>'currency' else currency end
   where id=o.id;
  if ch.changes ? 'lines' then
   delete from order_items where order_id=o.id;
   insert into order_items(order_id, product_id, variant_id, quantity, options, unit_amount, selection, position)
    select o.id, (l->>'product_id')::uuid, (l->>'variant_id')::uuid, (l->>'quantity')::numeric, l->'options', (l->>'unit_amount')::numeric,
     case when jsonb_typeof(l->'selection')='object' then l->'selection' end, n::integer
    from jsonb_array_elements(ch.changes->'lines') with ordinality t(l,n);
  end if;
  if ch.changes ? 'customer' and o.customer_id is not null then
   perform apply_order_contact(p_business, o.customer_id, ch.changes#>>'{customer,name}', ch.changes#>>'{customer,phone}');
  end if;
 end if;
 update order_changes set status=p_status, error=left(p_error,120), updated_at=now() where id=ch.id returning * into ch;
 return to_jsonb(ch);
end $function$;

commit;
