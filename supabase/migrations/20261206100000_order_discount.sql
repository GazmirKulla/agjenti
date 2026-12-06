-- A discount on an order the owner records from a conversation ("Krijo porosi"): the form reads the offer
-- made to the customer in the conversation (with its quote) or the owner types it, and confirms it on saving.
-- * orders.discount_amount: what comes off; items_amount keeps the items at catalog prices, and
--   total_amount = items_amount + fulfillment_fee - discount_amount (checked).
-- * payload.discount {kind, value, evidence}: per_item (value off each item, times the quantity), order (value off
--   the whole order) or percent (of the items). order_discount computes it; it never exceeds the items.
-- * Not on an order sent to the business website (a linked product while orders go there): the website prices it (discount_website).
-- * Changing the items of a discounted order recomputes its discount by kind (begin/finish_order_change).
-- Rollback: restore the previous create_manual_order_lines (7 arguments), begin_order_change and finish_order_change,
-- drop function order_discount, restore orders_total_with_fee and drop column orders.discount_amount (only with no discounted orders).
begin;
set local lock_timeout='5s';

alter table public.orders add column if not exists discount_amount numeric check (discount_amount is null or discount_amount > 0);
alter table public.orders drop constraint if exists orders_total_with_fee;
alter table public.orders add constraint orders_total_parts check (
 (fulfillment_fee is null and discount_amount is null)
 or (items_amount is not null and total_amount = items_amount + coalesce(fulfillment_fee,0) - coalesce(discount_amount,0)));

create or replace function public.order_discount(p_discount jsonb, p_items numeric, p_quantity numeric) returns jsonb
language plpgsql immutable set search_path=pg_catalog,pg_temp as $$
declare kind text:=p_discount->>'kind'; v numeric; amount numeric; evidence text:=nullif(btrim(coalesce(p_discount->>'evidence','')),'');
begin
 if jsonb_typeof(p_discount) is distinct from 'object' or kind is null or kind not in ('per_item','order','percent')
  or jsonb_typeof(p_discount->'value') is distinct from 'number' then raise exception 'invalid_discount'; end if;
 v:=(p_discount->>'value')::numeric;
 if v<=0 or v>9999999999 or kind='percent' and v>100 or char_length(coalesce(evidence,''))>200 then raise exception 'invalid_discount'; end if;
 amount:=round(case kind when 'per_item' then v*p_quantity when 'order' then v else p_items*v/100 end, 2);
 -- A discount never takes the order below zero.
 if amount<=0 or amount>p_items then raise exception 'invalid_discount'; end if;
 return jsonb_build_object('kind',kind,'value',v,'amount',amount)||case when evidence is not null then jsonb_build_object('evidence',evidence) else '{}'::jsonb end;
end $$;
revoke all on function public.order_discount(jsonb,numeric,numeric) from public,anon,authenticated;
grant execute on function public.order_discount(jsonb,numeric,numeric) to service_role;

drop function if exists public.create_manual_order_lines(uuid,uuid,uuid,jsonb,jsonb,text,text);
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
  -- An order with a product linked to the business website is sent there and the website prices it: it would not
  -- apply this discount (the same products the order form marks as sent to the website).
  if exists(select 1 from integrations where business_id=p_business and kind='http' and nullif(btrim(orders_url),'') is not null)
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
revoke all on function public.create_manual_order_lines(uuid,uuid,uuid,jsonb,jsonb,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.create_manual_order_lines(uuid,uuid,uuid,jsonb,jsonb,text,text,jsonb) to service_role;

CREATE OR REPLACE FUNCTION public.begin_order_change(p_business uuid, p_user uuid, p_order uuid, p_change uuid, p_changes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare o orders; ch order_changes; open_change order_changes; vals jsonb; before jsonb; is_external boolean;
 line jsonb; i integer; priced jsonb:='[]'::jsonb; ff jsonb; items numeric; currency text; total numeric:=0; quantity numeric:=0; now_items jsonb; new_items jsonb; request jsonb;
begin
 if not exists(select 1 from business_users where business_id=p_business and user_id=p_user)
  and not exists(select 1 from platform_admins where user_id=p_user) then raise exception 'unauthorized'; end if;
 if p_change is null then raise exception 'invalid_change'; end if;
 select * into ch from order_changes where change_id=p_change;
 if found then
  if ch.business_id<>p_business or ch.order_id<>p_order then raise exception 'change_conflict'; end if;
  -- The same request again: an uncertain (or long-pending) change is sent again with the same id.
  if ch.status='uncertain' or ch.status='pending' and ch.updated_at < now()-interval '2 minutes' then
   update order_changes set status='pending', updated_at=now() where id=ch.id returning * into ch;
   select * into o from orders where id=ch.order_id and business_id=p_business;
   return to_jsonb(ch) || jsonb_build_object('send', true, 'externalOrderId', o.external_order_id, 'request', order_change_request(p_business, p_change));
  end if;
  return to_jsonb(ch) || jsonb_build_object('send', false);
 end if;
 vals:=order_change_values(p_changes, (select optional_customer_fields from businesses where id=p_business));
 select * into o from orders where id=p_order and business_id=p_business for update;
 if not found then raise exception 'order_not_found'; end if;
 -- An order whose sending is still unverified is not changed until staff settle it.
 if o.status='pending_reconciliation' then raise exception 'order_unsettled'; end if;
 select * into open_change from order_changes where order_id=o.id and status in ('pending','uncertain') limit 1;
 if found then raise exception 'change_in_progress'; end if;
 before:=jsonb_build_object('customer', coalesce(o.payload->'customer','{}'::jsonb), 'note', o.payload->'note');

 if vals ? 'lines' then
  -- The files of an item belong to the order's conversation, as for a new order.
  if o.conversation_id is null then raise exception 'invalid_change'; end if;
  for line, i in select value, ordinality from jsonb_array_elements(vals->'lines') with ordinality loop
   line:=manual_order_line(p_business, o.conversation_id, i::integer, line);
   if currency is null then currency:=line->>'currency';
   elsif currency<>line->>'currency' then raise exception 'mixed_currency'; end if;
   total:=total+(line->>'line_total')::numeric;
   quantity:=quantity+(line->>'quantity')::numeric;
   priced:=priced||jsonb_build_array(line);
  end loop;
  now_items:=(select coalesce(jsonb_agg(jsonb_build_array(product_id, variant_id, quantity, coalesce(selection,'{}'::jsonb)) order by position nulls first, id), '[]'::jsonb)
   from order_items where order_id=o.id);
  -- An empty selection is JSON null in a priced line and SQL null on order_items: both compare as {}.
  new_items:=(select coalesce(jsonb_agg(jsonb_build_array(l->'product_id', l->'variant_id', (l->>'quantity')::numeric,
    case when jsonb_typeof(l->'selection')='object' then l->'selection' else '{}'::jsonb end) order by n), '[]'::jsonb)
   from jsonb_array_elements(priced) with ordinality t(l,n));
  if now_items = new_items then vals:=vals-'lines';
  else
   vals:=vals || jsonb_build_object('lines', priced, 'total', round(total,2), 'currency', currency);
   -- The order's discount follows its kind: per item with the new quantities, a percentage of the new items.
   if o.payload ? 'discount' then
    vals:=vals || jsonb_build_object('discount_amount', order_discount(o.payload->'discount', round(total,2), quantity)->'amount');
   end if;
   before:=before || jsonb_build_object('lines', coalesce(o.payload->'lines', '[]'::jsonb), 'total', o.total_amount, 'currency', o.currency);
  end if;
 end if;
 if vals ? 'fulfillment' then
  -- The new delivery is checked against the business's configuration and its fee computed for the order's items.
  items:=case when vals ? 'lines' then round(total,2) else coalesce(o.items_amount,o.total_amount) end;
  ff:=order_fulfillment(p_business, jsonb_build_object('fulfillment',(vals->'fulfillment')::text),
   case when vals ? 'lines' then priced else (select coalesce(jsonb_agg(jsonb_build_object('product_id',product_id)),'[]'::jsonb) from order_items where order_id=o.id) end,
   items, false);
  if ff is null then raise exception 'fulfillment_unavailable'; end if;
  if ff->'fulfillment' is not distinct from o.fulfillment and ff->'delivery' is not distinct from o.delivery and ff->'payment' is not distinct from o.payment
    and (ff->>'fee')::numeric is not distinct from o.fulfillment_fee then vals:=vals-'fulfillment';
  else
   vals:=vals || jsonb_build_object('fulfillment', ff);
   before:=before || jsonb_build_object('fulfillment', jsonb_build_object('fulfillment',o.fulfillment,'delivery',o.delivery,'payment',o.payment,'fee',o.fulfillment_fee),
    'total', o.total_amount, 'currency', o.currency);
  end if;
 end if;
 if not vals ? 'lines' and not vals ? 'fulfillment' and order_change_apply(o.payload, vals) = o.payload then raise exception 'no_change'; end if;
 is_external:=o.external_system='external' and o.external_order_id is not null;
 insert into order_changes(business_id, order_id, change_id, source, requested_by, external, before, changes)
  values(p_business, o.id, p_change, 'owner', p_user, is_external, before, vals) returning * into ch;
 if not is_external then
  return finish_order_change(p_business, p_change, 'accepted') || jsonb_build_object('send', false);
 end if;
 request:=order_change_request(p_business, p_change);
 -- An item the website can't take (not linked or never synced): nothing is asked or changed.
 if request ? 'reason' then raise exception '%:%', request->>'reason', request->>'line'; end if;
 return to_jsonb(ch) || jsonb_build_object('send', true, 'externalOrderId', o.external_order_id, 'request', request);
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
   -- The new delivery and its fee; the total is the items (new or as they were), the order's delivery fee, minus its discount.
   fulfillment=case when ch.changes ? 'fulfillment' then ch.changes#>'{fulfillment,fulfillment}' else fulfillment end,
   delivery=case when ch.changes ? 'fulfillment' then ch.changes#>'{fulfillment,delivery}' else delivery end,
   payment=case when ch.changes ? 'fulfillment' then ch.changes#>'{fulfillment,payment}' else payment end,
   fulfillment_fee=case when ch.changes ? 'fulfillment' then (ch.changes#>>'{fulfillment,fee}')::numeric else fulfillment_fee end,
   items_amount=case when ch.changes ? 'fulfillment' or items_amount is not null
     then case when ch.changes ? 'lines' then (ch.changes->>'total')::numeric else coalesce(items_amount,total_amount) end else items_amount end,
   discount_amount=case when ch.changes ? 'discount_amount' then (ch.changes->>'discount_amount')::numeric else discount_amount end,
   total_amount=case when ch.changes ? 'lines' or ch.changes ? 'fulfillment'
     then case when ch.changes ? 'lines' then (ch.changes->>'total')::numeric else coalesce(items_amount,total_amount) end
       + coalesce(case when ch.changes ? 'fulfillment' then (ch.changes#>>'{fulfillment,fee}')::numeric else fulfillment_fee end,0)
       - coalesce(case when ch.changes ? 'discount_amount' then (ch.changes->>'discount_amount')::numeric else discount_amount end,0)
     else total_amount end,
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
