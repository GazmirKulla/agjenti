-- order_fulfillment checks a 'location' zone against the business's own city: the area of the customer's place,
-- counted from public_profile.location.placeId as the app does, must be the zone's (before, the database checked
-- only that a country zone matched the place's country, so a direct call could put Ferizaj under 'domestic').
-- Same function as live (20261219140000) with that check.
CREATE OR REPLACE FUNCTION public.order_fulfillment(p_business uuid, p_input jsonb, p_lines jsonb, p_items numeric, p_reviewed boolean DEFAULT true)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare raw jsonb; m public.fulfillment_methods; z public.fulfillment_zones; pm public.payment_methods;
 origin text; place_area text;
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
     if z.area is null or jsonb_typeof(raw->'place') is distinct from 'object' or ((raw->'place')-'id'-'name'-'municipality'-'country')<>'{}'::jsonb
       or coalesce(raw->'place'->>'id','') !~ '^(AL|XK|MK)/[a-z0-9-]+(/[a-z0-9-]+)?$' or length(raw->'place'->>'id')>120
       or coalesce(raw->'place'->>'country','') not in ('AL','XK','MK') or left(raw->'place'->>'id',2)<>raw->'place'->>'country'
       or length(coalesce(raw->'place'->>'name',''))not between 1 and 120 or length(coalesce(raw->'place'->>'municipality',''))not between 1 and 120
       then raise exception 'invalid_fulfillment'; end if;
     -- The zone must be the place's area counted from the business's city (src/lib/places deliveryArea): the same
     -- bashkia (AL/<bashkia>, villages included) or komuna (its id) is within the city, the same country another
     -- city, else the place's country. No city in the profile, or another area (the city changed): re-quote.
     origin:=(select b.public_profile->'location'->>'placeId' from public.businesses b where b.id=p_business);
     place_area:=case when origin is null then null
       when regexp_replace(origin,'^(AL/[^/]+)/.*$','\1')=regexp_replace(raw->'place'->>'id','^(AL/[^/]+)/.*$','\1') then 'local'
       when left(origin,2)=raw->'place'->>'country' then 'domestic' else raw->'place'->>'country' end;
     if place_area is distinct from z.area then raise exception 'fulfillment_changed'; end if;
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
