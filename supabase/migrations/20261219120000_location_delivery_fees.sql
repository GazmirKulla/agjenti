-- Delivery fees by where the parcel goes (fee_mode 'location'), counted from the business's city.
-- * fulfillment_methods.fee_mode 'location': the fee follows the customer's place relative to the business's city
--   (businesses.public_profile.location.placeId, a place of src/lib/places): within its bashkia/komuna ('local'), to
--   another one in its country ('domestic'), or to another country (its code: one fee for the whole country).
-- * fulfillment_zones.area: the area a 'location' zone's fee is for (null for the owner-named zones of fee_mode 'zone',
--   which stay for the methods that still have them). Its other_fees and eta work as every zone's.
-- * order_fulfillment: a 'location' order names its zone and the customer's place ({id, name, municipality, country});
--   the server chose that zone from the place, and the order keeps the place with its delivery (delivery.place).
-- * save_fulfillment_config keeps the areas.
-- Deploy: apply before the release that offers 'location' (the current release never sends it).
-- Rollback: restore both functions from 20261206200000 / 20261206180000, then
--   delete from fulfillment_methods where fee_mode='location'; drop the index and column; restore the fee_mode check.
begin;
alter table public.fulfillment_methods drop constraint fulfillment_methods_fee_mode_check,
  add constraint fulfillment_methods_fee_mode_check check (fee_mode in ('none','flat','zone','location','external'));
alter table public.fulfillment_zones add column area text check (area is null or area in ('local','domestic') or area in ('AL','XK','MK'));
create unique index fulfillment_zones_area on public.fulfillment_zones(method_id, area) where area is not null;

CREATE OR REPLACE FUNCTION public.order_fulfillment(p_business uuid, p_input jsonb, p_lines jsonb, p_items numeric, p_reviewed boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare raw jsonb; m public.fulfillment_methods; z public.fulfillment_zones; pm public.payment_methods;
 fee numeric; delivery jsonb:='{}'::jsonb; f jsonb; v text; payments integer; cur text; curs text[]; free numeric;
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
  else
   -- The order's currency is its lines' (one currency per order; a priced line names it); the method's own fees are in fee_currency,
   -- other currencies have their own fees (other_fees) or none: no conversion, and no fee is guessed.
   select array_agg(distinct coalesce(l.value->>'currency', pr.currency)) into curs from jsonb_array_elements(p_lines) l
    join public.products pr on pr.id=(l.value->>'product_id')::uuid and pr.business_id=p_business;
   if coalesce(array_length(curs,1),0)>1 then raise exception 'mixed_currency'; end if;
   cur:=coalesce(curs[1],m.fee_currency);
   if m.fee_mode in ('zone','location') then
    select * into z from public.fulfillment_zones where method_id=m.id and id=(raw->>'zoneId')::uuid;
    if not found then raise exception 'fulfillment_changed'; end if;
    if m.fee_mode='location' then
     -- The customer's place, as the server identified it from the list (src/lib/places) and chose the zone of its area;
     -- abroad, the zone is that country's.
     if z.area is null or jsonb_typeof(raw->'place') is distinct from 'object' or (raw->'place'-'id'-'name'-'municipality'-'country')<>'{}'::jsonb
       or coalesce(raw->'place'->>'id','') !~ '^(AL|XK|MK)/[a-z0-9-]+(/[a-z0-9-]+)?$' or length(raw->'place'->>'id')>120
       or coalesce(raw->'place'->>'country','') not in ('AL','XK','MK') or left(raw->'place'->>'id',2)<>raw->'place'->>'country'
       or length(coalesce(raw->'place'->>'name',''))not between 1 and 120 or length(coalesce(raw->'place'->>'municipality',''))not between 1 and 120
       or z.area ~ '^[A-Z]{2}$' and z.area<>raw->'place'->>'country' then raise exception 'invalid_fulfillment'; end if;
     delivery:=delivery||jsonb_build_object('place',raw->'place');
    end if;
    fee:=case when cur=m.fee_currency then z.fee else (z.other_fees->>cur)::numeric end;
   elsif m.fee_mode='flat' then fee:=case when cur=m.fee_currency then m.flat_fee else (m.other_fees->cur->>'flatFee')::numeric end;
   else fee:=0; end if;
   if fee is null then raise exception 'fulfillment_fee_currency'; end if;
   free:=case when cur=m.fee_currency then m.free_above else (m.other_fees->cur->>'freeAbove')::numeric end;
   if free is not null and p_items>=free then fee:=0; end if;
  end if;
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
   ||case when z.area is null then '{}'::jsonb else jsonb_build_object('area',z.area) end
   ||case when m.external_id is null then '{}'::jsonb else jsonb_build_object('external_id',m.external_id) end,
  'delivery',delivery,
  'payment',case when pm.id is null then null else jsonb_build_object('method_id',pm.id,'kind',pm.kind,'label',pm.label,'instructions',pm.instructions)
   ||case when pm.external_id is null then '{}'::jsonb else jsonb_build_object('external_id',pm.external_id) end end);
end $function$;

CREATE OR REPLACE FUNCTION public.save_fulfillment_config(p_business uuid, p_config jsonb)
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

commit;
notify pgrst, 'reload schema';
