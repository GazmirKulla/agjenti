-- Delivery phase 3 (first part): staff change an order's delivery after it was placed.
--
-- * order_change_values accepts "fulfillment": {methodId, zoneId?, paymentId?, fields?} (never a fee).
-- * begin_order_change checks it with order_fulfillment (now with p_reviewed: false computes the fee instead of
--   comparing it with a customer's review) and stores the full snapshot and fee; an identical delivery is no change.
-- * finish_order_change writes the new delivery, payment and fee and keeps total = items + fee.
-- * order_change_apply sets the payload's delivery snapshot and the customer's city and address.
-- * order_change_request sends the website fulfillment, payment, shipping and total (contract 2.1).
--
-- Deploy: apply before the release that offers the change; the current release never sends "fulfillment".
-- Rollback: recreate these functions from 20261203200000 (order_fulfillment, finish_order_change) and from their
-- latest earlier migrations (order_change_values, order_change_apply, begin_order_change, order_change_request).
begin;

CREATE OR REPLACE FUNCTION public.order_change_values(p_changes jsonb, p_optional text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare out jsonb:='{}'::jsonb; c jsonb; k text; v text; limits jsonb:='{"name":120,"phone":40,"city":120,"address":300}';
begin
 if jsonb_typeof(p_changes) is distinct from 'object' or octet_length(p_changes::text) > 40000
   or exists(select 1 from jsonb_object_keys(p_changes) x where x not in ('customer','note','lines','fulfillment')) then raise exception 'invalid_change'; end if;
 if p_changes ? 'customer' then
  c:=p_changes->'customer';
  if jsonb_typeof(c) is distinct from 'object' or exists(select 1 from jsonb_object_keys(c) x where not limits ? x) then raise exception 'invalid_change'; end if;
  for k in select jsonb_object_keys(c) loop
   if jsonb_typeof(c->k) not in ('string','null') then raise exception 'invalid_change'; end if;
   v:=nullif(btrim(c->>k),'');
   if v is not null and char_length(v) > (limits->>k)::int then raise exception 'invalid_change'; end if;
   -- The website needs a name and a phone to deliver.
   if v is null and (k='name' or k='phone' and not 'phone'=any(p_optional)) then raise exception 'customer_required'; end if;
   if k='name' and char_length(v) < 2 then raise exception 'customer_required'; end if;
   out:=jsonb_set(out, array['customer'], coalesce(out->'customer','{}'::jsonb) || jsonb_build_object(k, v));
  end loop;
 end if;
 if p_changes ? 'note' then
  if jsonb_typeof(p_changes->'note') not in ('string','null') then raise exception 'invalid_change'; end if;
  v:=nullif(btrim(p_changes->>'note'),'');
  if v is not null and char_length(v) > 1000 then raise exception 'invalid_change'; end if;
  out:=out || jsonb_build_object('note', v);
 end if;
 -- A new delivery: {methodId, zoneId?, paymentId?, fields?}; order_fulfillment checks it against the configuration.
 if p_changes ? 'fulfillment' then
  c:=p_changes->'fulfillment';
  if jsonb_typeof(c) is distinct from 'object' or exists(select 1 from jsonb_object_keys(c) x where x not in ('methodId','zoneId','paymentId','fields'))
    or jsonb_typeof(c->'methodId') is distinct from 'string' or jsonb_typeof(coalesce(c->'fields','{}'::jsonb)) is distinct from 'object'
    then raise exception 'invalid_change'; end if;
  out:=out || jsonb_build_object('fulfillment', c - 'fee');
 end if;
 if p_changes ? 'lines' then
  if jsonb_typeof(p_changes->'lines') is distinct from 'array' or jsonb_array_length(p_changes->'lines') not between 1 and 10 then raise exception 'invalid_lines'; end if;
  out:=out || jsonb_build_object('lines', p_changes->'lines');
 end if;
 return out;
end $function$;

drop function public.order_fulfillment(uuid,jsonb,jsonb,numeric);
-- p_reviewed false: a staff change of an order's delivery, whose fee is computed here rather than checked against a review.
CREATE FUNCTION public.order_fulfillment(p_business uuid, p_input jsonb, p_lines jsonb, p_items numeric, p_reviewed boolean DEFAULT true)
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
  if m.fee_mode='zone' then
   select * into z from public.fulfillment_zones where method_id=m.id and id=(raw->>'zoneId')::uuid;
   if not found then raise exception 'fulfillment_changed'; end if;
   fee:=z.fee;
  elsif m.fee_mode='flat' then fee:=m.flat_fee;
  else fee:=0; end if;
  if m.free_above is not null and p_items>=m.free_above then fee:=0; end if;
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
  'fulfillment',jsonb_build_object('method_id',m.id,'kind',m.kind,'label',m.label,'zone_id',z.id,'zone',z.label,'eta',coalesce(z.eta,m.eta)),
  'delivery',delivery,
  'payment',case when pm.id is null then null else jsonb_build_object('method_id',pm.id,'kind',pm.kind,'label',pm.label,'instructions',pm.instructions) end);
end $function$;
revoke all on function public.order_fulfillment(uuid,jsonb,jsonb,numeric,boolean) from public, anon, authenticated;
grant execute on function public.order_fulfillment(uuid,jsonb,jsonb,numeric,boolean) to service_role;

CREATE OR REPLACE FUNCTION public.order_change_apply(p_payload jsonb, p_changes jsonb)
 RETURNS jsonb
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
 -- A delivery change also sets the order's delivery snapshot and the customer's city and address the website reads.
 select case when p_changes ? 'fulfillment' then
   jsonb_set(x || jsonb_build_object('fulfillment',p_changes#>'{fulfillment,fulfillment}','delivery',p_changes#>'{fulfillment,delivery}','payment',p_changes#>'{fulfillment,payment}'),
    '{customer}', coalesce(x->'customer','{}'::jsonb) || jsonb_build_object('city',p_changes#>>'{fulfillment,delivery,city}','address',p_changes#>>'{fulfillment,delivery,address}'))
  else x end
 from (select (
  (
   (case when p_changes ? 'customer'
     then jsonb_set(coalesce(p_payload,'{}'::jsonb), '{customer}', coalesce(p_payload->'customer','{}'::jsonb) || (p_changes->'customer'))
     else coalesce(p_payload,'{}'::jsonb) end)
   || (case when p_changes ? 'note' then jsonb_build_object('note', p_changes->'note') else '{}'::jsonb end)
   || (case when p_changes ? 'lines' then jsonb_build_object('lines',
       (select jsonb_agg(jsonb_build_object('product_id',l->'product_id','product_name',l->'product_name','variant_id',l->'variant_id',
         'variant',l->'variant','quantity',l->'quantity','unit',l->'unit','extra_amount',l->'extra_amount','line_total',l->'line_total') order by n)
        from jsonb_array_elements(p_changes->'lines') with ordinality t(l,n))) else '{}'::jsonb end)
  )
  - (case when p_changes ? 'lines' and jsonb_array_length(p_changes->'lines')<>1
      then array['product_id','product_name','variant_id','variant','quantity','unit','selection','extra_amount'] else array[]::text[] end)
 )
 || (case when p_changes ? 'lines' and jsonb_array_length(p_changes->'lines')=1 then jsonb_build_object(
     'product_id',p_changes#>'{lines,0,product_id}','product_name',p_changes#>'{lines,0,product_name}','variant_id',p_changes#>'{lines,0,variant_id}',
     'variant',p_changes#>'{lines,0,variant}','quantity',p_changes#>'{lines,0,quantity}','unit',p_changes#>'{lines,0,unit}',
     'selection',p_changes#>'{lines,0,selection}','extra_amount',p_changes#>'{lines,0,extra_amount}') else '{}'::jsonb end) as x) t
$function$;

CREATE OR REPLACE FUNCTION public.begin_order_change(p_business uuid, p_user uuid, p_order uuid, p_change uuid, p_changes jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare o orders; ch order_changes; open_change order_changes; vals jsonb; before jsonb; is_external boolean;
 line jsonb; i integer; priced jsonb:='[]'::jsonb; ff jsonb; items numeric; currency text; total numeric:=0; now_items jsonb; new_items jsonb; request jsonb;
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
   -- The new delivery and its fee; the total is the items (new or as they were) and the order's delivery fee.
   fulfillment=case when ch.changes ? 'fulfillment' then ch.changes#>'{fulfillment,fulfillment}' else fulfillment end,
   delivery=case when ch.changes ? 'fulfillment' then ch.changes#>'{fulfillment,delivery}' else delivery end,
   payment=case when ch.changes ? 'fulfillment' then ch.changes#>'{fulfillment,payment}' else payment end,
   fulfillment_fee=case when ch.changes ? 'fulfillment' then (ch.changes#>>'{fulfillment,fee}')::numeric else fulfillment_fee end,
   items_amount=case when ch.changes ? 'fulfillment' or items_amount is not null
     then case when ch.changes ? 'lines' then (ch.changes->>'total')::numeric else coalesce(items_amount,total_amount) end else items_amount end,
   total_amount=case when ch.changes ? 'lines' or ch.changes ? 'fulfillment'
     then case when ch.changes ? 'lines' then (ch.changes->>'total')::numeric else coalesce(items_amount,total_amount) end
       + coalesce(case when ch.changes ? 'fulfillment' then (ch.changes#>>'{fulfillment,fee}')::numeric else fulfillment_fee end,0)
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

CREATE OR REPLACE FUNCTION public.order_change_request(p_business uuid, p_change uuid)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare ch order_changes; o orders; l jsonb; n integer; item jsonb; items jsonb:='[]'::jsonb; out jsonb:='{}'::jsonb;
begin
 select * into ch from order_changes where change_id=p_change and business_id=p_business;
 if not found then raise exception 'change_not_found'; end if;
 select * into o from orders where id=ch.order_id and business_id=p_business;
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
   'total',case when ch.changes ? 'lines' then (ch.changes->>'total')::numeric else coalesce(o.items_amount,o.total_amount) end+(ch.changes#>>'{fulfillment,fee}')::numeric,
   'customer',coalesce(out->'customer','{}'::jsonb)||jsonb_strip_nulls(jsonb_build_object('city',ch.changes#>>'{fulfillment,delivery,city}','address',ch.changes#>>'{fulfillment,delivery,address}')));
 end if;
 return out;
end $function$;

commit;
