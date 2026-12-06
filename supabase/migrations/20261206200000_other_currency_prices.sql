-- Prices in other currencies (contract 2.3): a product, a variant and a linked extra may have their own price in a
-- currency other than the product's, e.g. {"EUR": 25} next to 2200 ALL. Each is the business's number: nothing is
-- converted. An order is in one currency: every line is priced in it, and a line without a price in it is refused
-- (price_currency). The Agent's line names its currency; a staff order picks one; a change keeps the order's.

create or replace function public.valid_other_prices(p jsonb) returns boolean
 language sql immutable set search_path to 'pg_catalog', 'pg_temp' as $$
 select jsonb_typeof(p)='object' and (select count(*) from jsonb_object_keys(p))<=5
  and not exists(select 1 from jsonb_each(p) e where e.key !~ '^[A-Z]{3}$' or jsonb_typeof(e.value)<>'number'
   or (e.value#>>'{}')::numeric<0 or (e.value#>>'{}')::numeric>9999999999.99)
$$;

alter table public.products add column if not exists other_prices jsonb not null default '{}'::jsonb;
alter table public.product_variants add column if not exists other_prices jsonb not null default '{}'::jsonb;
alter table public.products drop constraint if exists products_other_prices_check;
alter table public.products add constraint products_other_prices_check check (public.valid_other_prices(other_prices));
alter table public.product_variants drop constraint if exists product_variants_other_prices_check;
alter table public.product_variants add constraint product_variants_other_prices_check check (public.valid_other_prices(other_prices));

-- The unit price without extras in a currency: in the product's own, the variant's price or the product's; in another,
-- the variant's own price in it, or the product's when the variant has no price of its own. Null: none.
create or replace function public.product_price_in(p public.products, v public.product_variants, p_currency text) returns numeric
 language sql stable set search_path to 'pg_catalog', 'pg_temp' as $$
 select case when p_currency=p.currency then coalesce(v.price_amount, p.price_amount)
  else coalesce((v.other_prices->>p_currency)::numeric,
   case when v.price_amount is null and p.price_mode='fixed' then (p.other_prices->>p_currency)::numeric end) end
$$;

-- The chosen extras in a currency other than the product's: each needs its own price in it (addon.prices).
-- Called after order_addon_amount has checked the choice itself.
create or replace function public.order_addon_amount_in(p_spec jsonb, p_addons jsonb, p_currency text) returns numeric
 language plpgsql stable set search_path to 'pg_catalog', 'pg_temp' as $$
declare addon jsonb; extra numeric:=0;
begin
 for addon in select a from jsonb_array_elements(coalesce(p_spec->'addons','[]'::jsonb)) a where coalesce(p_addons,'[]'::jsonb) ? (a->>'id') loop
  if jsonb_typeof(addon#>array['prices',p_currency]) is distinct from 'number' or (addon#>>array['prices',p_currency])::numeric<0 then
   raise exception 'price_currency'; end if;
  extra:=extra+(addon#>>array['prices',p_currency])::numeric;
 end loop;
 return extra;
end $$;

CREATE OR REPLACE FUNCTION public.manual_order_line(p_business uuid, p_conversation uuid, p_index integer, p_line jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare p products; v product_variants; sel jsonb; qty numeric; unit numeric; extra numeric; cur text; chosen jsonb:='{}'::jsonb; opt jsonb;
 uuid_re constant text:='^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$';
begin
 begin
  if jsonb_typeof(p_line) is distinct from 'object' or jsonb_typeof(p_line->'productId') is distinct from 'string'
   or (p_line->>'productId') !~ uuid_re then raise exception 'invalid_lines'; end if;
  if p_line->'variantId' is not null and p_line->'variantId'<>'null'::jsonb
   and (jsonb_typeof(p_line->'variantId') is distinct from 'string' or (p_line->>'variantId') !~ uuid_re) then raise exception 'variant_unavailable'; end if;
  if jsonb_typeof(p_line->'quantity') is distinct from 'number' then raise exception 'invalid_quantity'; end if;
  qty:=(p_line->>'quantity')::numeric;
  if qty<=0 or qty>100000 then raise exception 'invalid_quantity'; end if;
  sel:=case when p_line->'selection' is null or p_line->'selection'='null'::jsonb then null else p_line->'selection' end;

  select * into p from products where id=(p_line->>'productId')::uuid and business_id=p_business for share;
  if not found or not p.is_active or p.archived_at is not null then raise exception 'product_unavailable'; end if;
  if jsonb_typeof(p_line->'variantId')='string' then
   select * into v from product_variants where id=(p_line->>'variantId')::uuid and product_id=p.id and business_id=p_business and is_active for share;
   if not found then raise exception 'variant_unavailable'; end if;
  elsif exists(select 1 from product_variants where product_id=p.id and business_id=p_business and is_active) then
   raise exception 'variant_required';
  end if;
  if v.price_amount is null and p.price_mode is distinct from 'fixed' then raise exception 'price_on_request'; end if;
  unit:=coalesce(v.price_amount, p.price_amount);
  if unit is null or unit<0 or p.currency !~ '^[A-Z]{3}$' then raise exception 'price_missing'; end if;
  extra:=check_order_selection(p_business, p_conversation, p, v, sel);
  -- The order's currency: the product's, or another it has its own price in (no conversion).
  cur:=coalesce(nullif(p_line->>'currency',''), p.currency);
  if cur !~ '^[A-Z]{3}$' then raise exception 'price_currency'; end if;
  if cur<>p.currency then
   unit:=product_price_in(p, v, cur);
   if unit is null or unit<0 then raise exception 'price_currency'; end if;
   extra:=order_addon_amount_in(p.external_spec, sel->'addons', cur);
  end if;
  unit:=unit+extra;
  -- Priced per unit (m³, m…): up to three decimals. Otherwise whole items, 1–999.
  if p.price_unit is null and (qty<>trunc(qty) or qty>999) then raise exception 'invalid_quantity'; end if;
  if p.price_unit is not null and not public.order_unit_quantity_ok(qty) then raise exception 'invalid_quantity'; end if;
  -- Readable choices on the order line, e.g. {"format": "A4", "color": "E bardhë"}.
  for opt in select value from jsonb_array_elements(coalesce(p.external_spec->'options','[]'::jsonb)) loop
   if sel#>>array['options',opt->>'key'] is not null then
    chosen:=chosen||jsonb_build_object(opt->>'key', (select x->>'name' from jsonb_array_elements(opt->'values') x where x->>'id'=sel#>>array['options',opt->>'key'] limit 1));
   end if;
  end loop;
 exception when raise_exception then
  raise exception '%:%', sqlerrm, p_index;
 end;
 return jsonb_build_object(
  'product_id',p.id,'variant_id',v.id,'variant',v.options,'product_name',p.name,'currency',cur,'unit',p.price_unit,
  'unit_amount',unit,'extra_amount',extra,'quantity',qty,'line_total',round(unit*qty,2),
  'options',coalesce(v.options,'{}'::jsonb)||chosen||coalesce(sel->'fields','{}'::jsonb),
  'selection',coalesce(nullif(sel,'{}'::jsonb),null),'price_unit',p.price_unit);
end $function$;

CREATE OR REPLACE FUNCTION public.process_order_line(p_business uuid, p_conversation uuid, p_flow jsonb, p_item jsonb, p_line jsonb, p_files jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare p public.products; v public.product_variants; variant_count integer; built jsonb; sel jsonb; unit numeric; qty numeric; opts jsonb; cur text;
begin
 if jsonb_typeof(p_line) is distinct from 'object' or jsonb_typeof(p_item) is distinct from 'object' then raise exception 'invalid_order_input'; end if;
 begin opts:=(p_line->>'options')::jsonb; exception when others then raise exception 'invalid_order_input'; end;
 if p_flow is not null and jsonb_array_length(coalesce(p_flow->'productIds','[]'::jsonb))>0 and not (p_flow->'productIds' ? (p_line->>'productId')) then raise exception 'product_changed'; end if;
 select * into p from public.products where business_id=p_business and id=(p_line->>'productId')::uuid and is_active for share;
 if not found then raise exception 'product_unavailable'; end if;
 -- The owner marked this product for information only: the agent presents it but never takes an order for it.
 if not p.agent_orders then raise exception 'product_information_only'; end if;
 -- The line's product is the one its own instance accepted; no workflow is ever pinned on it.
 if p_item#>>'{productWorkflow,productId}' is distinct from p.id::text then raise exception 'product_workflow_changed'; end if;
 if p_item#>>'{productWorkflow,workflowId}' is not null or p_item#>>'{productWorkflow,versionId}' is not null then raise exception 'product_workflow_changed'; end if;
 -- A product with variants needs the one variant the customer chose; its price wins over the product's.
 if exists(select 1 from public.product_variants where product_id=p.id and business_id=p_business and is_active) then
  if jsonb_typeof(opts) is distinct from 'object' then raise exception 'variant_required'; end if;
  select count(*) into variant_count from public.product_variants pv where pv.product_id=p.id and pv.business_id=p_business and pv.is_active
    and not exists(select 1 from jsonb_each_text(pv.options) e where opts->>('variant_'||e.key) is distinct from e.value);
  if variant_count<>1 then raise exception 'variant_required'; end if;
  select * into v from public.product_variants pv where pv.product_id=p.id and pv.business_id=p_business and pv.is_active
    and not exists(select 1 from jsonb_each_text(pv.options) e where opts->>('variant_'||e.key) is distinct from e.value) for share;
 end if;
 -- Without its own variant price, only a fixed product price can be ordered.
 if v.price_amount is null and p.price_mode is distinct from 'fixed' then raise exception 'price_on_request'; end if;
 -- Choice lists kept on the product (e.g. gjatesia: ["2","3","4"]) when it has no variant rows.
 if v.id is null and exists(select 1 from jsonb_each(p.attributes) a where jsonb_typeof(a.value)='array'
   and not (a.value ? coalesce(opts->>('variant_'||a.key),''))) then raise exception 'invalid_product_option'; end if;
 -- The answers as the item's selection; the chosen paid extras are part of the unit price, as in the owner's order.
 built:=public.agent_order_selection(p_business,p_conversation,p,v,opts,p_files);
 sel:=built->'selection';
 cur:=p_line->>'currency';
 if cur is null or cur!~'^[A-Z]{3}$' then raise exception 'commercial_terms_changed'; end if;
 -- In the product's currency, or in another it has its own prices in (the variant's and the chosen extras').
 if cur=p.currency then unit:=coalesce(v.price_amount,p.price_amount)+(built->>'extra')::numeric;
 else
  unit:=public.product_price_in(p,v,cur);
  begin unit:=unit+public.order_addon_amount_in(p.external_spec,sel->'addons',cur);
  exception when raise_exception then unit:=null; end;
 end if;
 if unit is null or unit<0 or p.currency!~'^[A-Z]{3}$'
  or p_line->>'productName' is distinct from p.name or (p_line->>'unitAmount')::numeric is distinct from unit then raise exception 'commercial_terms_changed'; end if;
 -- A product priced per unit is ordered in that unit (0.5 m³); any other product is one item.
 if p.price_unit is null then
  if p_line->>'quantity' is distinct from '1' then raise exception 'commercial_terms_changed'; end if;
  qty:=1;
 else
  if jsonb_typeof(p_line->'quantity') is distinct from 'number' then raise exception 'commercial_terms_changed'; end if;
  qty:=(p_line->>'quantity')::numeric;
  if not public.order_unit_quantity_ok(qty) then raise exception 'invalid_quantity'; end if;
 end if;
 if jsonb_typeof(opts) is distinct from 'object' then raise exception 'invalid_order_input'; end if;
 if coalesce(opts->>'quantity','1')<>'1' or coalesce(opts->>'collect_quantity','1')<>'1' then raise exception 'unsupported_order_scope'; end if;
 return jsonb_build_object('product_id',p.id,'product_name',p.name,'variant_id',v.id,'variant_sku',v.sku,'fields',opts,
  'quantity',qty,'unit',p.price_unit,'unit_amount',unit,'currency',cur,'line_total',round(unit*qty,2),
  'selection',case when p.external_spec is not null or sel->'fields'<>'{}'::jsonb or sel->'files'<>'{}'::jsonb then sel end,
  'check_selection',sel,'missing',built->>'missing','invalid',built->>'invalid');
end $function$;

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
   if m.fee_mode='zone' then
    select * into z from public.fulfillment_zones where method_id=m.id and id=(raw->>'zoneId')::uuid;
    if not found then raise exception 'fulfillment_changed'; end if;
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
   ||case when m.external_id is null then '{}'::jsonb else jsonb_build_object('external_id',m.external_id) end,
  'delivery',delivery,
  'payment',case when pm.id is null then null else jsonb_build_object('method_id',pm.id,'kind',pm.kind,'label',pm.label,'instructions',pm.instructions)
   ||case when pm.external_id is null then '{}'::jsonb else jsonb_build_object('external_id',pm.external_id) end end);
end $function$;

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
   -- A change keeps the order's currency.
   line:=manual_order_line(p_business, o.conversation_id, i::integer, line || jsonb_build_object('currency', o.currency));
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
   case when vals ? 'lines' then priced else (select coalesce(jsonb_agg(jsonb_build_object('product_id',product_id,'currency',o.currency)),'[]'::jsonb) from order_items where order_id=o.id) end,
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

CREATE OR REPLACE FUNCTION public.sync_linked_product(p_business uuid, p_user uuid, p_product uuid, p_price_mode text, p_price numeric, p_price_max numeric, p_price_unit text, p_currency text, p_variants jsonb, p_spec jsonb, p_other_prices jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
declare p products; item jsonb; found_id uuid; kept uuid[]:='{}'; i integer:=0;
begin
 perform assert_business_member(p_business, p_user);
 select * into p from products where id=p_product and business_id=p_business for update;
 if not found or p.source is distinct from 'linked' or p.external_id is null then raise exception 'product_unavailable'; end if;
 if p_price_mode not in ('fixed','from','range','request') or p_currency !~ '^[A-Z]{3}$'
  or (p_price_mode<>'request' and p_price is null) or (p_price is not null and (p_price<0 or p_price>9999999999.99))
  or (p_price_mode='range' and (p_price_max is null or p_price_max<p_price))
  or (p_price_unit is not null and char_length(p_price_unit) not between 1 and 20) then raise exception 'invalid_price'; end if;
 if jsonb_typeof(p_variants) is distinct from 'array' or jsonb_array_length(p_variants)>100 then raise exception 'invalid_variant'; end if;
 if jsonb_typeof(p_spec) is distinct from 'object' or octet_length(p_spec::text)>32768 then raise exception 'invalid_spec'; end if;
 if not valid_other_prices(coalesce(p_other_prices,'{}'::jsonb)) or coalesce(p_other_prices,'{}'::jsonb) ? p_currency then raise exception 'invalid_price'; end if;
 for item in select value from jsonb_array_elements(p_variants) loop
  i:=i+1;
  if jsonb_typeof(item->'external_id') is distinct from 'string' or char_length(item->>'external_id') not between 1 and 200 then raise exception 'invalid_variant'; end if;
  perform assert_product_variant(item);
  if not valid_other_prices(coalesce(item->'other_prices','{}'::jsonb)) or coalesce(item->'other_prices','{}'::jsonb) ? p_currency then raise exception 'invalid_variant'; end if;
  -- The website's variant, or an owner-made one with the same choices that it now takes over.
  select id into found_id from product_variants where product_id=p.id and business_id=p_business
    and (external_id=item->>'external_id' or (external_id is null and options=item->'options'))
    order by external_id nulls last limit 1;
  if found_id is null then
   insert into product_variants(business_id, product_id, options, sku, price_amount, is_active, position, external_id, other_prices)
    values(p_business, p.id, item->'options', nullif(btrim(item->>'sku'),''), (item->>'price_amount')::numeric,
     coalesce((item->>'is_active')::boolean, true), i, item->>'external_id', coalesce(item->'other_prices','{}'::jsonb)) returning id into found_id;
  else
   update product_variants set options=item->'options', sku=nullif(btrim(item->>'sku'),''), price_amount=(item->>'price_amount')::numeric,
    is_active=coalesce((item->>'is_active')::boolean, true), position=i, external_id=item->>'external_id',
    other_prices=coalesce(item->'other_prices','{}'::jsonb), updated_at=now()
    where id=found_id;
  end if;
  kept:=kept||found_id;
 end loop;
 update product_variants set is_active=false, updated_at=now()
  where product_id=p.id and business_id=p_business and external_id is not null and not (id = any(kept));
 update products set price_mode=p_price_mode, price_amount=case when p_price_mode='request' then null else p_price end,
  price_max=case when p_price_mode='range' then p_price_max else null end, price_unit=p_price_unit, currency=p_currency,
  other_prices=coalesce(p_other_prices,'{}'::jsonb), external_spec=p_spec, external_synced_at=now(), updated_at=now()
  where id=p.id;
 return coalesce(array_length(kept,1),0);
end $function$;

revoke all on function public.sync_linked_product(uuid, uuid, uuid, text, numeric, numeric, text, text, jsonb, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.sync_linked_product(uuid, uuid, uuid, text, numeric, numeric, text, text, jsonb, jsonb, jsonb) to service_role;
revoke all on function public.product_price_in(public.products, public.product_variants, text) from public, anon, authenticated;
revoke all on function public.order_addon_amount_in(jsonb, jsonb, text) from public, anon, authenticated;
