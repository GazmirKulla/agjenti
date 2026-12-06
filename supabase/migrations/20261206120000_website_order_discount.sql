-- Contract 2.2: an order's discount goes to the business website when the website declares it accepts discounts.
-- * integrations.website_discounts: set by the catalog sync from the catalog's "orders": {"discounts": true}.
-- * create_manual_order_lines: a discount on an order sent to the website is refused (discount_website) only
--   when the website has not declared it.
-- * order_dispatch_payload / order_change_request: send "discount" {kind, value, amount, reason} next to the
--   unchanged expectedTotal (the items at catalog prices) and "total" = expectedTotal + shipping - amount.
-- Rollback: restore the three functions from 20261206100000_order_discount.sql / their previous migrations and
-- drop column integrations.website_discounts.
begin;
set local lock_timeout='5s';

alter table public.integrations add column if not exists website_discounts boolean not null default false;

CREATE OR REPLACE FUNCTION public.create_manual_order_lines(p_business uuid, p_user uuid, p_conversation uuid, p_lines jsonb, p_customer jsonb, p_note text, p_request_key text, p_discount jsonb DEFAULT NULL::jsonb)
 RETURNS uuid
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare c public.conversations; cid uuid; oid uuid; v_name text; v_phone text; line jsonb; lines jsonb:='[]'::jsonb;
 currency text; total numeric:=0; i integer; quantity numeric:=0; d jsonb;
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

 insert into orders(business_id, conversation_id, customer_id, status, currency, items_amount, discount_amount, total_amount, payload)
  values(p_business, c.id, cid, 'confirmed', currency, case when d is not null then total end, (d->>'amount')::numeric, total-coalesce((d->>'amount')::numeric,0), jsonb_build_object(
   'source','manual','requestKey',p_request_key,'createdBy',p_user,
   'lines',(select jsonb_agg(jsonb_build_object('product_id',l->'product_id','product_name',l->'product_name','variant_id',l->'variant_id',
     'variant',l->'variant','quantity',l->'quantity','unit',l->'unit','extra_amount',l->'extra_amount','line_total',l->'line_total') order by n)
     from jsonb_array_elements(lines) with ordinality t(l,n)),
   'customer',jsonb_build_object('name',v_name,'phone',v_phone,
     'city',nullif(btrim(p_customer->>'city'),''),'address',nullif(btrim(p_customer->>'address'),'')),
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
  -- Contract 2.2: the discount the owner confirmed, with how it was computed and why; total is what the customer pays.
  || case when o.discount_amount is null then '{}'::jsonb else jsonb_build_object(
   'discount',jsonb_build_object('kind',o.payload#>>'{discount,kind}','value',(o.payload#>>'{discount,value}')::numeric,
     'amount',o.discount_amount,'reason',o.payload#>>'{discount,evidence}'),
   'total',o.total_amount) end
  -- Contract 2.1: the delivery and payment the customer confirmed. expectedTotal stays the items total (as in v2);
  -- shipping is the fee and total what the customer pays.
  || case when o.fulfillment is null then '{}'::jsonb else jsonb_build_object(
   'fulfillment',jsonb_build_object('methodId',coalesce(o.fulfillment->>'external_id',o.fulfillment->>'method_id'),'kind',o.fulfillment->>'kind','label',o.fulfillment->>'label',
     'zone',o.fulfillment->>'zone','fee',o.fulfillment_fee,'fields',coalesce(o.delivery,'{}'::jsonb)),
   'payment',case when o.payment is null then null else jsonb_build_object('methodId',coalesce(o.payment->>'external_id',o.payment->>'method_id'),'kind',o.payment->>'kind','label',o.payment->>'label') end,
   'shipping',o.fulfillment_fee,'total',o.total_amount) end;
end $function$;

CREATE OR REPLACE FUNCTION public.order_change_request(p_business uuid, p_change uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ch order_changes; o orders; l jsonb; n integer; item jsonb; items jsonb:='[]'::jsonb; out jsonb:='{}'::jsonb; d numeric;
begin
 select * into ch from order_changes where change_id=p_change and business_id=p_business;
 if not found then raise exception 'change_not_found'; end if;
 select * into o from orders where id=ch.order_id and business_id=p_business;
 -- The order's discount: recomputed when the items change (begin_order_change), otherwise as it was.
 d:=case when ch.changes ? 'discount_amount' then (ch.changes->>'discount_amount')::numeric else o.discount_amount end;
 if ch.changes ? 'customer' then out:=out || jsonb_build_object('customer', ch.changes->'customer'); end if;
 if ch.changes ? 'note' then out:=out || jsonb_build_object('note', ch.changes->'note'); end if;
 if ch.changes ? 'lines' then
  for l, n in select value, ordinality from jsonb_array_elements(ch.changes->'lines') with ordinality loop
   item:=order_dispatch_item(p_business, (l->>'product_id')::uuid, (l->>'variant_id')::uuid, (l->>'quantity')::numeric,
    (l->>'unit_amount')::numeric, l->'selection', ch.changes->>'currency');
   if item ? 'reason' then return item || jsonb_build_object('line',n); end if;
   items:=items||jsonb_build_array(item);
  end loop;
  out:=out || jsonb_build_object('items', items, 'currency', ch.changes->'currency', 'expectedTotal', ch.changes->'total');
  -- Contract 2.2: the discount for the new items and what the customer now pays.
  if d is not null then
   out:=out || jsonb_build_object('discount',jsonb_build_object('kind',o.payload#>>'{discount,kind}','value',(o.payload#>>'{discount,value}')::numeric,
     'amount',d,'reason',o.payload#>>'{discount,evidence}'),
    'total',(ch.changes->>'total')::numeric+coalesce(o.fulfillment_fee,0)-d);
  end if;
 end if;
 -- Contract 2.1: the new delivery, payment and fee, and what the customer now pays.
 if ch.changes ? 'fulfillment' then
  out:=out || jsonb_build_object(
   'fulfillment',jsonb_build_object('methodId',ch.changes#>>'{fulfillment,fulfillment,method_id}','kind',ch.changes#>>'{fulfillment,fulfillment,kind}',
     'label',ch.changes#>>'{fulfillment,fulfillment,label}','zone',ch.changes#>>'{fulfillment,fulfillment,zone}','fee',(ch.changes#>>'{fulfillment,fee}')::numeric,
     'fields',coalesce(ch.changes#>'{fulfillment,delivery}','{}'::jsonb)),
   'payment',case when jsonb_typeof(ch.changes#>'{fulfillment,payment}')='object' then jsonb_build_object('methodId',ch.changes#>>'{fulfillment,payment,method_id}',
     'kind',ch.changes#>>'{fulfillment,payment,kind}','label',ch.changes#>>'{fulfillment,payment,label}') end,
   'shipping',(ch.changes#>>'{fulfillment,fee}')::numeric,
   'total',case when ch.changes ? 'lines' then (ch.changes->>'total')::numeric else coalesce(o.items_amount,o.total_amount) end+(ch.changes#>>'{fulfillment,fee}')::numeric-coalesce(d,0),
   'customer',coalesce(out->'customer','{}'::jsonb)||jsonb_strip_nulls(jsonb_build_object('city',ch.changes#>>'{fulfillment,delivery,city}','address',ch.changes#>>'{fulfillment,delivery,address}')));
 end if;
 return out;
end $function$;

commit;
