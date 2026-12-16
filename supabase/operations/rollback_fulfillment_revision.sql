-- Rollback of 20261230120000_fulfillment_revision.sql: the two functions as they were (20261219120000, 20261204120000)
-- and no revision table. Roll back first any release that passes p_expected_revision.
begin;
set local lock_timeout='5s';
drop function public.save_fulfillment_config(uuid, jsonb, bigint);
CREATE FUNCTION public.save_fulfillment_config(p_business uuid, p_config jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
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
  if m->>'feeMode' in ('zone','location') and jsonb_array_length(coalesce(m->'zones','[]'))=0 then raise exception 'fulfillment_zones_required'; end if;
  -- A "location" method's zones are its areas (each once, none "for every other place"); a named zone has no area.
  if m->>'feeMode'='location' and (exists(select 1 from jsonb_array_elements(m->'zones') e where coalesce((e.value->>'isFallback')::boolean,false))
    or (select count(distinct e.value->>'area') from jsonb_array_elements(m->'zones') e where e.value->>'area' is not null)<>jsonb_array_length(m->'zones'))
   or coalesce(m->>'feeMode','none')<>'location' and exists(select 1 from jsonb_array_elements(coalesce(m->'zones','[]')) e where e.value->>'area' is not null)
   then raise exception 'invalid_zone'; end if;
  -- A fee the website computes belongs to the website's own methods only.
  if coalesce(m->>'feeMode','none') not in ('none','flat','zone','location') then raise exception 'invalid_fulfillment_config'; end if;
  insert into public.fulfillment_methods(id,business_id,kind,label,is_active,position,fee_mode,flat_fee,free_above,eta,notes,customer_fields,other_fees)
  values((m->>'id')::uuid,p_business,m->>'kind',btrim(m->>'label'),coalesce((m->>'isActive')::boolean,true),n,coalesce(m->>'feeMode','none'),
   case when m->>'feeMode'='flat' then (m->>'flatFee')::numeric end,(m->>'freeAbove')::numeric,nullif(btrim(coalesce(m->>'eta','')),''),
   nullif(btrim(coalesce(m->>'notes','')),''),
   coalesce((select jsonb_agg(jsonb_build_object('key',value->>'key','required',(value->>'required')::boolean)) from jsonb_array_elements(coalesce(m->'customerFields','[]'))),'[]'::jsonb),
   public.fulfillment_method_fees(coalesce(m->'otherFees','{}'::jsonb)))
  returning id into mid;
  if m->>'feeMode' in ('zone','location') then
   for z, k in select value, ordinality from jsonb_array_elements(m->'zones') with ordinality loop
    insert into public.fulfillment_zones(id,method_id,business_id,label,fee,eta,position,is_fallback,other_fees,area)
    values(coalesce((z->>'id')::uuid,gen_random_uuid()),mid,p_business,btrim(z->>'label'),(z->>'fee')::numeric,nullif(btrim(coalesce(z->>'eta','')),''),k,coalesce((z->>'isFallback')::boolean,false),
     public.fulfillment_zone_fees(coalesce(z->'otherFees','{}'::jsonb)),z->>'area');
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
end $function$;

CREATE OR REPLACE FUNCTION public.save_website_fulfillment(p_business uuid, p_config jsonb)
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

revoke all on function public.save_fulfillment_config(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_fulfillment_config(uuid, jsonb) to service_role;
revoke all on function public.save_website_fulfillment(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_website_fulfillment(uuid, jsonb) to service_role;
drop table public.fulfillment_revisions;
commit;
notify pgrst, 'reload schema';
