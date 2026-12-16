-- Porosia që stafi krijon nga biseda merr dërgesën: mënyrën, të dhënat, vendin (me shtetin), zonën, pagesën dhe tarifën,
-- të kontrolluara dhe të llogaritura përsëri me order_fulfillment, si porosia e Agjentit. Pa dërgesë: si më parë.
drop function if exists public.create_manual_order_lines(uuid, uuid, uuid, jsonb, jsonb, text, text, jsonb);

CREATE OR REPLACE FUNCTION public.create_manual_order_lines(p_business uuid, p_user uuid, p_conversation uuid, p_lines jsonb, p_customer jsonb, p_note text, p_request_key text, p_discount jsonb DEFAULT NULL::jsonb, p_fulfillment jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare c public.conversations; cid uuid; oid uuid; v_name text; v_phone text; line jsonb; lines jsonb:='[]'::jsonb;
 currency text; total numeric:=0; i integer; quantity numeric:=0; d jsonb; ff jsonb; fee numeric:=0;
begin
 if not exists(select 1 from business_users where business_id=p_business and user_id=p_user)
  and not exists(select 1 from platform_admins where user_id=p_user) then raise exception 'unauthorized'; end if;
 if p_request_key is null or char_length(p_request_key) not between 8 and 200 then raise exception 'invalid_request'; end if;
 select id into oid from orders where business_id=p_business and payload->>'source'='manual' and payload->>'requestKey'=p_request_key;
 if found then return oid; end if;
 if jsonb_typeof(p_lines) is distinct from 'array' or jsonb_array_length(p_lines) not between 1 and 10 then raise exception 'invalid_lines'; end if;
 if jsonb_typeof(p_customer) is distinct from 'object' or octet_length(p_customer::text)>4000 then raise exception 'invalid_customer'; end if;
 v_name:=nullif(btrim(p_customer->>'name'),'');
 v_phone:=nullif(btrim(p_customer->>'phone'),'');
 -- The name is always needed; the phone unless the business made it optional (optional_customer_fields).
 if v_name is null or char_length(v_name) not between 2 and 120 or char_length(v_phone)>40
   or v_phone is null and public.customer_field_required(p_business,'phone') then raise exception 'customer_required'; end if;
 if char_length(coalesce(p_note,''))>1000 then raise exception 'invalid_note'; end if;

 select * into c from conversations where id=p_conversation and business_id=p_business for update;
 if not found then raise exception 'invalid_conversation'; end if;
 for line, i in select value, ordinality from jsonb_array_elements(p_lines) with ordinality loop
  line:=manual_order_line(p_business, c.id, i::integer, line);
  if currency is null then currency:=line->>'currency';
  elsif currency<>line->>'currency' then raise exception 'mixed_currency'; end if;
  total:=total+(line->>'line_total')::numeric;
  quantity:=quantity+(line->>'quantity')::numeric;
  lines:=lines||jsonb_build_array(line);
 end loop;
 total:=round(total,2);
 -- The discount the owner confirmed (read from the conversation or typed): computed here, never taken from the client.
 if p_discount is not null and jsonb_typeof(p_discount)<>'null' then
  -- An order with a product linked to the business website is sent there and the website prices it: the discount
  -- goes with it only when the website declared it accepts discounts (contract 2.2, integrations.website_discounts).
  if exists(select 1 from integrations where business_id=p_business and kind='http' and nullif(btrim(orders_url),'') is not null
    and not website_discounts)
   and exists(select 1 from products p join jsonb_array_elements(lines) l on p.id=(l->>'product_id')::uuid
    where p.business_id=p_business and p.source='linked') then raise exception 'discount_website'; end if;
  d:=order_discount(p_discount, total, quantity);
 end if;

 -- The delivery the staff confirmed: method, details, place, zone and payment checked and the fee computed again,
 -- by the same rule as the Agent's checkout; a fee that changed since the quote refuses the order. None: as before.
 if p_fulfillment is not null and jsonb_typeof(p_fulfillment)<>'null' then
  if jsonb_typeof(p_fulfillment)<>'object' then raise exception 'invalid_fulfillment'; end if;
  ff:=order_fulfillment(p_business, jsonb_build_object('fulfillment',p_fulfillment::text), lines, total, true);
  if ff is null then raise exception 'fulfillment_changed'; end if;
  fee:=coalesce((ff->>'fee')::numeric,0);
 end if;

 -- The conversation's customer, an existing one with the same channel identity, or a new one.
 cid:=c.customer_id;
 if cid is not null then
  perform 1 from customers where id=cid and business_id=p_business;
  if not found then cid:=null; end if;
 end if;
 if cid is null and c.whatsapp_participant_id is not null then
  select id into cid from customers where business_id=p_business and whatsapp_user_id=c.whatsapp_participant_id limit 1;
 elsif cid is null and c.instagram_participant_id is not null then
  select id into cid from customers where business_id=p_business and instagram_user_id=c.instagram_participant_id limit 1;
 end if;
 if cid is null then
  insert into customers(business_id, instagram_user_id, whatsapp_user_id, username, display_name, phone)
   values(p_business, c.instagram_participant_id, c.whatsapp_participant_id, c.participant_username, v_name, v_phone) returning id into cid;
 else
  perform public.apply_order_contact(p_business, cid, v_name, v_phone);
 end if;
 update conversations set customer_id=cid, updated_at=now() where id=c.id and customer_id is distinct from cid;

 insert into orders(business_id, conversation_id, customer_id, status, currency, items_amount, discount_amount, total_amount,
   fulfillment_fee, fulfillment, delivery, payment, payload)
  values(p_business, c.id, cid, 'confirmed', currency, case when d is not null or ff is not null then total end, (d->>'amount')::numeric,
   total-coalesce((d->>'amount')::numeric,0)+fee, (ff->>'fee')::numeric, ff->'fulfillment', ff->'delivery', ff->'payment', jsonb_build_object(
   'source','manual','requestKey',p_request_key,'createdBy',p_user,
   'lines',(select jsonb_agg(jsonb_build_object('product_id',l->'product_id','product_name',l->'product_name','variant_id',l->'variant_id',
     'variant',l->'variant','quantity',l->'quantity','unit',l->'unit','extra_amount',l->'extra_amount','line_total',l->'line_total') order by n)
     from jsonb_array_elements(lines) with ordinality t(l,n)),
   'customer',jsonb_build_object('name',v_name,'phone',v_phone,
     'city',coalesce(ff#>>'{delivery,city}',nullif(btrim(p_customer->>'city'),'')),
     'address',coalesce(ff#>>'{delivery,address}',nullif(btrim(p_customer->>'address'),''))),
   'note',nullif(btrim(coalesce(p_note,'')),''))
   || case when d is not null then jsonb_build_object('discount',d-'amount') else '{}'::jsonb end
   -- One line: the earlier top-level keys too, for readers of single-product orders.
   || case when jsonb_array_length(lines)=1 then jsonb_build_object(
     'product_id',lines#>'{0,product_id}','product_name',lines#>'{0,product_name}','variant_id',lines#>'{0,variant_id}',
     'variant',lines#>'{0,variant}','quantity',lines#>'{0,quantity}','unit',lines#>'{0,unit}',
     'selection',lines#>'{0,selection}','extra_amount',lines#>'{0,extra_amount}') else '{}'::jsonb end)
  returning id into oid;
 insert into order_items(order_id, product_id, variant_id, quantity, options, unit_amount, selection, position)
  select oid, (l->>'product_id')::uuid, (l->>'variant_id')::uuid, (l->>'quantity')::numeric, l->'options', (l->>'unit_amount')::numeric,
   case when jsonb_typeof(l->'selection')='object' then l->'selection' end, n::integer
  from jsonb_array_elements(lines) with ordinality t(l,n);
 return oid;
end $function$;

revoke all on function public.create_manual_order_lines(uuid, uuid, uuid, jsonb, jsonb, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.create_manual_order_lines(uuid, uuid, uuid, jsonb, jsonb, text, text, jsonb, jsonb) to service_role;
