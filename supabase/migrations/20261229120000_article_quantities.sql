-- Several of a product without a price unit: until now the agent could order more than one only of a product with a unit,
-- so owners wrote "copë" there and the agent told customers "3500 Lek për copë". process_order_line now takes whole
-- articles, 1 to 999, the same rule as the owner's own order (manual_order_line). Nothing else in it changes.
-- Apply before the code that sends such quantities; the old code sends 1 and keeps working.
-- Rollback: recreate process_order_line from 20261206200000_other_currency_prices.sql.
begin;
set local lock_timeout='5s';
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
 -- A product priced per unit is ordered in that unit (0.5 m³); any other product as whole articles, as the owner's own order.
 if jsonb_typeof(p_line->'quantity') is distinct from 'number' then raise exception 'commercial_terms_changed'; end if;
 qty:=(p_line->>'quantity')::numeric;
 if p.price_unit is null then
  if qty<1 or qty<>trunc(qty) or qty>999 then raise exception 'invalid_quantity'; end if;
 elsif not public.order_unit_quantity_ok(qty) then raise exception 'invalid_quantity'; end if;
 if jsonb_typeof(opts) is distinct from 'object' then raise exception 'invalid_order_input'; end if;
 if coalesce(opts->>'quantity','1')<>'1' or coalesce(opts->>'collect_quantity','1')<>'1' then raise exception 'unsupported_order_scope'; end if;
 return jsonb_build_object('product_id',p.id,'product_name',p.name,'variant_id',v.id,'variant_sku',v.sku,'fields',opts,
  'quantity',qty,'unit',p.price_unit,'unit_amount',unit,'currency',cur,'line_total',round(unit*qty,2),
  'selection',case when p.external_spec is not null or sel->'fields'<>'{}'::jsonb or sel->'files'<>'{}'::jsonb then sel end,
  'check_selection',sel,'missing',built->>'missing','invalid',built->>'invalid');
end $function$;
commit;
