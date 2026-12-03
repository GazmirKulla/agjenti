-- Delivery and payment declared by the business website (contract 2.1, the Agent side).
-- Plan: docs/dorezimi-cfare-ka-mbetur-2026-12-04.md, "Kontrata 2.1 me faqet".
--
-- * fulfillment_methods.external_id / payment_methods.external_id + source: the website's own ids of what it declared
--   in its catalog ("fulfillment"); fee_mode 'external' = the website computes the fee (POST {orders_url}/quote).
-- * save_website_fulfillment: the catalog sync replaces the whole configuration with the website's methods and
--   payments (ids kept across syncs by external_id), or removes the website's when the catalog declares none.
-- * save_fulfillment_config: refuses while the website declares them (fulfillment_from_website), and never stores
--   an 'external' fee.
-- * order_fulfillment: a website method takes the fee the website quoted and the customer reviewed; a staff change
--   (p_reviewed false) refuses it (fulfillment_external). The snapshot keeps the website's ids.
-- * order_dispatch_payload: methodId and payment.methodId are the website's ids for its own methods.
--
-- Deploy: apply before the release that syncs the catalog's fulfillment. Without a website that declares it,
-- nothing changes: every existing method is 'platform' and every existing order keeps its path.
-- Rollback: recreate save_fulfillment_config and order_dispatch_payload from 20261203200000 and order_fulfillment
-- from 20261203220000, drop save_website_fulfillment, delete website rows, then drop the new columns and constraints.
begin;

alter table public.fulfillment_methods
 add column external_id text check (external_id is null or length(btrim(external_id)) between 1 and 120),
 drop constraint fulfillment_methods_fee_mode_check,
 add constraint fulfillment_methods_fee_mode_check check (fee_mode in ('none','flat','zone','external')),
 add constraint fulfillment_methods_website check ((source='website')=(external_id is not null) and (fee_mode<>'external' or source='website'));
create unique index fulfillment_methods_external on public.fulfillment_methods(business_id, external_id) where external_id is not null;

alter table public.payment_methods
 add column source text not null default 'platform' check (source in ('platform','website')),
 add column external_id text check (external_id is null or length(btrim(external_id)) between 1 and 120),
 add constraint payment_methods_website check ((source='website')=(external_id is not null));
create unique index payment_methods_external on public.payment_methods(business_id, external_id) where external_id is not null;

CREATE OR REPLACE FUNCTION public.save_fulfillment_config(p_business uuid, p_config jsonb)
returns jsonb language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare m jsonb; z jsonb; p jsonb; f jsonb; pid text; n integer; k integer; mid uuid;
 catalog constant text[]:=array['city','address','zip','floor','landmark','email','note','country'];
begin
 if jsonb_typeof(p_config) is distinct from 'object' or (p_config-'methods'-'payments')<>'{}'::jsonb
   or jsonb_typeof(p_config->'methods') is distinct from 'array' or jsonb_typeof(p_config->'payments') is distinct from 'array'
   or jsonb_array_length(p_config->'methods')>10 or jsonb_array_length(p_config->'payments')>10 then raise exception 'invalid_fulfillment_config'; end if;
 perform 1 from public.businesses where id=p_business for update;
 if not found then raise exception 'business_unavailable'; end if;
 -- The business website declares its delivery and payment: they change there, never here.
 if exists(select 1 from public.fulfillment_methods where business_id=p_business and source='website')
   or exists(select 1 from public.payment_methods where business_id=p_business and source='website') then raise exception 'fulfillment_from_website'; end if;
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
  -- A fee the website computes belongs to the website's own methods only.
  if coalesce(m->>'feeMode','none') not in ('none','flat','zone') then raise exception 'invalid_fulfillment_config'; end if;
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

CREATE OR REPLACE FUNCTION public.order_fulfillment(p_business uuid, p_input jsonb, p_lines jsonb, p_items numeric, p_reviewed boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  if m.fee_mode='external' then
   -- The website computed this fee before the customer's review (orders/quote); it checks it again on the order.
   -- A staff change cannot ask it: website methods change on the website.
   if not p_reviewed then raise exception 'fulfillment_external'; end if;
   fee:=(raw->>'fee')::numeric;
   if fee is null or fee<0 or fee>1000000000 then raise exception 'invalid_fulfillment'; end if;
  elsif m.fee_mode='zone' then
   select * into z from public.fulfillment_zones where method_id=m.id and id=(raw->>'zoneId')::uuid;
   if not found then raise exception 'fulfillment_changed'; end if;
   fee:=z.fee;
  elsif m.fee_mode='flat' then fee:=m.flat_fee;
  else fee:=0; end if;
  if m.fee_mode<>'external' and m.free_above is not null and p_items>=m.free_above then fee:=0; end if;
  -- What the customer reviewed: a fee that changed since is not this order.
  if p_reviewed and (raw->>'fee')::numeric is distinct from fee then raise exception 'fulfillment_fee_changed'; end if;
  select count(*) into payments from public.fulfillment_method_payments mp join public.payment_methods p on p.id=mp.payment_method_id and p.is_active where mp.method_id=m.id;
  if payments>0 then
   select p.* into pm from public.fulfillment_method_payments mp join public.payment_methods p on p.id=mp.payment_method_id and p.is_active
    where mp.method_id=m.id and p.id=(raw->>'paymentId')::uuid;
   if not found then raise exception 'fulfillment_changed'; end if;
  elsif raw->>'paymentId' is not null then raise exception 'fulfillment_changed'; end if;
 exception when invalid_text_representation then raise exception 'invalid_fulfillment';
 end;
 return jsonb_build_object('fee',fee,
  -- external_id: the website's own id of a method or payment it declared; absent for the business's own.
  'fulfillment',jsonb_build_object('method_id',m.id,'kind',m.kind,'label',m.label,'zone_id',z.id,'zone',z.label,'eta',coalesce(z.eta,m.eta))
   ||case when m.external_id is null then '{}'::jsonb else jsonb_build_object('external_id',m.external_id) end,
  'delivery',delivery,
  'payment',case when pm.id is null then null else jsonb_build_object('method_id',pm.id,'kind',pm.kind,'label',pm.label,'instructions',pm.instructions)
   ||case when pm.external_id is null then '{}'::jsonb else jsonb_build_object('external_id',pm.external_id) end end);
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
   'fulfillment',jsonb_build_object('methodId',coalesce(o.fulfillment->>'external_id',o.fulfillment->>'method_id'),'kind',o.fulfillment->>'kind','label',o.fulfillment->>'label',
     'zone',o.fulfillment->>'zone','fee',o.fulfillment_fee,'fields',coalesce(o.delivery,'{}'::jsonb)),
   'payment',case when o.payment is null then null else jsonb_build_object('methodId',coalesce(o.payment->>'external_id',o.payment->>'method_id'),'kind',o.payment->>'kind','label',o.payment->>'label') end,
   'shipping',o.fulfillment_fee,'total',o.total_amount) end;
end $function$;

-- p_config: null or {"methods":[],"payments":[]} removes the website's methods and payments (the business's own stay);
-- else {"methods":[{externalId,kind,label,eta,notes,customerFields:[{key,required}],paymentIds:[externalId]}],
-- "payments":[{externalId,kind,label,instructions}]} replaces the whole configuration. A method or payment keeps
-- its id across syncs (matched by externalId), so the checkout's choices and the history stay the same.
CREATE FUNCTION public.save_website_fulfillment(p_business uuid, p_config jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare m jsonb; p jsonb; f jsonb; pid text; n integer; mid uuid; pay uuid;
 old_methods jsonb; old_payments jsonb;
 catalog constant text[]:=array['city','address','zip','floor','landmark','email','note','country'];
begin
 perform 1 from public.businesses where id=p_business for update;
 if not found then raise exception 'business_unavailable'; end if;
 if p_config is null or jsonb_typeof(p_config)='object' and coalesce(jsonb_array_length(p_config->'methods'),0)=0 then
  delete from public.fulfillment_methods where business_id=p_business and source='website';
  delete from public.payment_methods where business_id=p_business and source='website';
  return jsonb_build_object('methods',0,'payments',0);
 end if;
 if jsonb_typeof(p_config) is distinct from 'object' or (p_config-'methods'-'payments')<>'{}'::jsonb
   or jsonb_typeof(p_config->'methods') is distinct from 'array' or jsonb_typeof(coalesce(p_config->'payments','[]')) is distinct from 'array'
   or jsonb_array_length(p_config->'methods')>10 or jsonb_array_length(coalesce(p_config->'payments','[]'))>10 then raise exception 'invalid_website_fulfillment'; end if;
 select coalesce(jsonb_object_agg(external_id,id),'{}'::jsonb) into old_methods from public.fulfillment_methods where business_id=p_business and external_id is not null;
 select coalesce(jsonb_object_agg(external_id,id),'{}'::jsonb) into old_payments from public.payment_methods where business_id=p_business and external_id is not null;
 -- The website is the source of delivery and payment now: the business's own configuration gives way to it.
 delete from public.fulfillment_methods where business_id=p_business;
 delete from public.payment_methods where business_id=p_business;
 for p, n in select value, ordinality from jsonb_array_elements(coalesce(p_config->'payments','[]')) with ordinality loop
  insert into public.payment_methods(id,business_id,kind,label,instructions,is_active,position,source,external_id)
  values(coalesce((old_payments->>(p->>'externalId'))::uuid,gen_random_uuid()),p_business,p->>'kind',btrim(p->>'label'),
   nullif(btrim(coalesce(p->>'instructions','')),''),true,n,'website',btrim(p->>'externalId'));
 end loop;
 for m, n in select value, ordinality from jsonb_array_elements(p_config->'methods') with ordinality loop
  if jsonb_typeof(coalesce(m->'customerFields','[]'))<>'array' or jsonb_typeof(coalesce(m->'paymentIds','[]'))<>'array' then raise exception 'invalid_website_fulfillment'; end if;
  for f in select value from jsonb_array_elements(coalesce(m->'customerFields','[]')) loop
   if jsonb_typeof(f)<>'object' or not (f->>'key'=any(catalog)) or jsonb_typeof(f->'required')<>'boolean' then raise exception 'invalid_website_fulfillment'; end if;
  end loop;
  if (select count(distinct value->>'key') from jsonb_array_elements(coalesce(m->'customerFields','[]')))<>jsonb_array_length(coalesce(m->'customerFields','[]'))
    then raise exception 'invalid_website_fulfillment'; end if;
  insert into public.fulfillment_methods(id,business_id,kind,label,is_active,position,fee_mode,eta,notes,customer_fields,source,external_id)
  values(coalesce((old_methods->>(m->>'externalId'))::uuid,gen_random_uuid()),p_business,m->>'kind',btrim(m->>'label'),true,n,'external',
   nullif(btrim(coalesce(m->>'eta','')),''),nullif(btrim(coalesce(m->>'notes','')),''),
   coalesce((select jsonb_agg(jsonb_build_object('key',value->>'key','required',(value->>'required')::boolean)) from jsonb_array_elements(coalesce(m->'customerFields','[]'))),'[]'::jsonb),
   'website',btrim(m->>'externalId'))
  returning id into mid;
  for pid in select value from jsonb_array_elements_text(coalesce(m->'paymentIds','[]')) loop
   select id into pay from public.payment_methods where business_id=p_business and external_id=btrim(pid);
   if not found then raise exception 'invalid_website_fulfillment'; end if;
   insert into public.fulfillment_method_payments(method_id,payment_method_id,business_id) values(mid,pay,p_business);
  end loop;
 end loop;
 return jsonb_build_object('methods',(select count(*) from public.fulfillment_methods where business_id=p_business),
  'payments',(select count(*) from public.payment_methods where business_id=p_business));
exception when invalid_text_representation or not_null_violation or check_violation or foreign_key_violation or unique_violation then
 raise exception 'invalid_website_fulfillment';
end $function$;

revoke all on function public.save_website_fulfillment(uuid,jsonb) from public, anon, authenticated;
grant execute on function public.save_website_fulfillment(uuid,jsonb) to service_role;

commit;
