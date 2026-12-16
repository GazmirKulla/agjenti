-- Contract 2.1 "rates": the fees a business website declares for each destination with a delivery method, for the
-- Agent to tell a customer before the order (the order's fee stays the website's quote). Stored with the website's
-- method as declared (src/lib/fulfillment/website.ts validates each rule); null for the business's own methods.
-- Additive: apply before deploying the code that reads fulfillment_methods.website_rates.
begin;

alter table public.fulfillment_methods add column if not exists website_rates jsonb
  check (website_rates is null or jsonb_typeof(website_rates) = 'array' and source = 'website');

CREATE OR REPLACE FUNCTION public.save_website_fulfillment(p_business uuid, p_config jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare m jsonb; p jsonb; f jsonb; pid text; n integer; mid uuid; pay uuid;
 old_methods jsonb; old_payments jsonb; v_revision bigint;
 catalog constant text[]:=array['city','address','zip','floor','landmark','email','note','country'];
begin
 perform 1 from public.businesses where id=p_business for update;
 if not found then raise exception 'business_unavailable'; end if;
 if p_config is null or jsonb_typeof(p_config)='object' and coalesce(jsonb_array_length(p_config->'methods'),0)=0 then
  delete from public.fulfillment_methods where business_id=p_business and source='website';
  delete from public.payment_methods where business_id=p_business and source='website';
  insert into public.fulfillment_revisions(business_id,revision,changed_at)
    values(p_business,(extract(epoch from clock_timestamp())*1000)::bigint,now())
    on conflict(business_id) do update set revision=greatest(public.fulfillment_revisions.revision+1,excluded.revision),changed_at=now()
    returning revision into v_revision;
  return jsonb_build_object('methods',0,'payments',0,'revision',v_revision);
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
  if jsonb_typeof(coalesce(m->'customerFields','[]'))<>'array' or jsonb_typeof(coalesce(m->'paymentIds','[]'))<>'array'
    or jsonb_typeof(coalesce(m->'rates','[]'))<>'array' or jsonb_array_length(coalesce(m->'rates','[]'))>100 then raise exception 'invalid_website_fulfillment'; end if;
  for f in select value from jsonb_array_elements(coalesce(m->'customerFields','[]')) loop
   if jsonb_typeof(f)<>'object' or not (f->>'key'=any(catalog)) or jsonb_typeof(f->'required')<>'boolean' then raise exception 'invalid_website_fulfillment'; end if;
  end loop;
  if (select count(distinct value->>'key') from jsonb_array_elements(coalesce(m->'customerFields','[]')))<>jsonb_array_length(coalesce(m->'customerFields','[]'))
    then raise exception 'invalid_website_fulfillment'; end if;
  insert into public.fulfillment_methods(id,business_id,kind,label,is_active,position,fee_mode,eta,notes,customer_fields,source,external_id,website_rates)
  values(coalesce((old_methods->>(m->>'externalId'))::uuid,gen_random_uuid()),p_business,m->>'kind',btrim(m->>'label'),true,n,'external',
   nullif(btrim(coalesce(m->>'eta','')),''),nullif(btrim(coalesce(m->>'notes','')),''),
   coalesce((select jsonb_agg(jsonb_build_object('key',value->>'key','required',(value->>'required')::boolean)) from jsonb_array_elements(coalesce(m->'customerFields','[]'))),'[]'::jsonb),
   'website',btrim(m->>'externalId'),nullif(coalesce(m->'rates','[]'::jsonb),'[]'::jsonb))
  returning id into mid;
  for pid in select value from jsonb_array_elements_text(coalesce(m->'paymentIds','[]')) loop
   select id into pay from public.payment_methods where business_id=p_business and external_id=btrim(pid);
   if not found then raise exception 'invalid_website_fulfillment'; end if;
   insert into public.fulfillment_method_payments(method_id,payment_method_id,business_id) values(mid,pay,p_business);
  end loop;
 end loop;
 insert into public.fulfillment_revisions(business_id,revision,changed_at)
   values(p_business,(extract(epoch from clock_timestamp())*1000)::bigint,now())
   on conflict(business_id) do update set revision=greatest(public.fulfillment_revisions.revision+1,excluded.revision),changed_at=now()
   returning revision into v_revision;
 return jsonb_build_object('methods',(select count(*) from public.fulfillment_methods where business_id=p_business),
  'payments',(select count(*) from public.payment_methods where business_id=p_business),
  'revision',v_revision);
exception when invalid_text_representation or not_null_violation or check_violation or foreign_key_violation or unique_violation then
 raise exception 'invalid_website_fulfillment';
end $function$;


revoke all on function public.save_website_fulfillment(uuid, jsonb) from public, anon, authenticated;
grant execute on function public.save_website_fulfillment(uuid, jsonb) to service_role;

commit;
notify pgrst, 'reload schema';
