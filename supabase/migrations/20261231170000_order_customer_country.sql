-- An order keeps its delivery country with its customer from the start: the country of the place its fee was counted for.
-- Only the customer projection changes; the rest of both functions is their production definition.
CREATE OR REPLACE FUNCTION public.submit_process_order(p_business uuid, p_conversation uuid, p_revision integer, p_action uuid, p_user uuid, p_job bigint, p_token uuid, p_files jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
 c public.conversations; s public.conversation_states; b public.businesses; prior public.order_submissions;
 job public.workflow_inbound_queue; instance jsonb; action jsonb; input jsonb; graph jsonb; flow jsonb;
 review jsonb; saved_review jsonb; reviewed_at timestamptz; p_order jsonb; p_automated boolean:=p_user is null;
 cid uuid; oid uuid; tid uuid; request_payload jsonb; url text;
 raw_lines jsonb; item jsonb; line jsonb; lines jsonb:='[]'::jsonb; seen text[]:='{}'; currency text; total numeric:=0; n integer;
 lp public.products; lv public.product_variants; ff jsonb;
begin
 if p_automated then
  select * into job from public.workflow_inbound_queue where id=p_job and business_id=p_business and lease_token=p_token
    and status='processing' and leased_until>now() for update;
  if not found then raise exception 'lease_lost'; end if;
 else
  perform public.assert_order_actor(p_business,p_user);
  if p_job is not null or p_token is not null then raise exception 'invalid_order_scope'; end if;
 end if;
 -- Photos of this conversation for the items: the agent's (the customer sent them to the question) or the ones staff chose.
 -- agent_order_selection accepts only order-files paths of this conversation, within each field's limit.
 if p_files is not null and jsonb_typeof(p_files) is distinct from 'object' then raise exception 'invalid_order_scope'; end if;
 select * into c from public.conversations where id=p_conversation and business_id=p_business for update;
 if not found then raise exception 'conversation_unavailable'; end if;
 if p_automated and (c.status<>'active' or not public.workflow_conversation_matches(c,job)) then raise exception 'ownership_lost'; end if;
 select * into s from public.conversation_states where conversation_id=p_conversation and business_id=p_business for update;
 if not found or s.revision is distinct from p_revision then raise exception 'stale_state'; end if;
 if s.collected->>'schemaVersion' is distinct from '4' or s.collected->>'mode' is distinct from 'live'
   or s.collected->>'businessId' is distinct from p_business::text or s.collected->>'conversationId' is distinct from p_conversation::text
   then raise exception 'invalid_order_scope'; end if;
 select i.value into instance from jsonb_each(s.collected->'instances') i where i.value->'action'->>'id'=p_action::text;
 action:=instance->'action'; input:=action->'input';
 if action->>'tool' is distinct from 'order.create' or action->>'toolVersion' is distinct from '1'
   then raise exception 'invalid_order_scope'; end if;
 review:=jsonb_build_object('actionId',p_action,'approval',action->'approval','inputDigest',action->'inputDigest');
 select * into prior from public.order_submissions where business_id=p_business and conversation_id=p_conversation and confirmation_id=p_action;
 if found then
  if prior.confirmation is distinct from review then raise exception 'confirmation_conflict'; end if;
  return jsonb_build_object('orderId',prior.order_id,'attemptId',prior.attempt_id,'status',prior.status,'externalOrderId',prior.external_order_id,'dispatch',false);
 end if;
 if p_automated then
  select confirmation into saved_review from public.process_order_reviews
    where business_id=p_business and conversation_id=p_conversation and action_id=p_action;
  if found then
    if saved_review is distinct from review then raise exception 'confirmation_conflict'; end if;
    return jsonb_build_object('status','awaiting_staff','dispatch',false);
  end if;
 end if;
 if (p_automated and action->>'status' is distinct from 'running')
   or (not p_automated and (action->>'status' is distinct from 'succeeded' or action#>>'{output,submissionStatus}' is distinct from 'awaiting_staff'))
   or p_automated and coalesce((action#>>'{approval,expiresAt}')::numeric,0)<=extract(epoch from clock_timestamp())*1000
   or action#>>'{approval,waitId}' is null then raise exception 'confirmation_required'; end if;
 -- Staff confirm what the customer approved and the server recorded for review then, within 7 days; the terms,
 -- the variant and every line are checked against the current product below, as for any order.
 if not p_automated then
  select confirmation, created_at into saved_review, reviewed_at from public.process_order_reviews
    where business_id=p_business and conversation_id=p_conversation and action_id=p_action;
  if not found or saved_review is distinct from review or reviewed_at<=clock_timestamp()-interval '7 days' then raise exception 'confirmation_required'; end if;
 end if;
 select * into b from public.businesses where id=p_business for share;
 if p_automated and not coalesce(c.auto_reply,b.auto_reply,false) then raise exception 'ownership_lost'; end if;
 if not public.business_module_allowed(p_business,'orders') or not public.business_module_allowed(p_business,'products')
   or not public.business_module_allowed(p_business,'workflows') then raise exception 'module_disabled'; end if;
 if exists(select 1 from jsonb_array_elements(coalesce(b.agent_collection_policy->'scopes','[]'::jsonb)) scope
   where scope->>'versionId'=instance->>'versionId' and scope->>'flowId'=instance->>'definitionId' and scope->>'mode'='collection_only')
   then raise exception 'collection_effect_denied'; end if;
 -- Orders come only from the process the server builds from the products, never from a workflow of the business.
 select wv.graph into graph from public.visual_workflow_versions wv where wv.business_id=p_business and wv.id=(instance->>'versionId')::uuid and wv.automatic;
 if graph is null then raise exception 'workflow_not_ready'; end if;
 if graph->>'version'='2' then
  select f into flow from jsonb_array_elements(graph->'flows') f where f->>'id'=instance->>'definitionId';
  if flow is null then raise exception 'workflow_not_ready'; end if;
 end if;

 if input ? 'lines' then
  -- Several items: each line is one of this conversation's instances of the same order flow and version.
  begin raw_lines:=(input->>'lines')::jsonb; exception when others then raise exception 'invalid_order_input'; end;
  if jsonb_typeof(raw_lines) is distinct from 'array' or jsonb_array_length(raw_lines) not between 1 and 10 then raise exception 'invalid_lines'; end if;
  if input ? 'productId' then raise exception 'invalid_order_input'; end if;
  if p_files is not null and exists(select 1 from jsonb_each(p_files) f where jsonb_typeof(f.value) is distinct from 'object') then raise exception 'invalid_order_scope'; end if;
  for line, n in select value, ordinality from jsonb_array_elements(raw_lines) with ordinality loop
   if jsonb_typeof(line) is distinct from 'object' or line->>'instanceId' is null or line->>'instanceId'=any(seen) then raise exception 'invalid_lines'; end if;
   seen:=seen||(line->>'instanceId');
   item:=s.collected->'instances'->(line->>'instanceId');
   if item is null or item->>'definitionId' is distinct from instance->>'definitionId' or item->>'versionId' is distinct from instance->>'versionId'
     then raise exception 'invalid_lines'; end if;
   line:=public.process_order_line(p_business,p_conversation,flow,item,line,p_files->(line->>'instanceId'));
   if currency is null then currency:=line->>'currency'; elsif currency<>line->>'currency' then raise exception 'mixed_currency'; end if;
   total:=total+(line->>'line_total')::numeric;
   lines:=lines||jsonb_build_array(line);
  end loop;
 else
  -- One product, as before: the order's own instance is the line.
  line:=public.process_order_line(p_business,p_conversation,flow,instance,input,p_files);
  currency:=line->>'currency'; total:=(line->>'line_total')::numeric; lines:=jsonb_build_array(line);
 end if;

 -- Delivery and payment, when the business configured them: the method, its fields, zone and payment are checked
 -- and the fee computed again here; null keeps the four customer fields of before.
 ff:=public.order_fulfillment(p_business,input,lines,total);
 -- The name is always needed; the phone, and (without configured delivery) the address, unless the business made them optional.
 if nullif(btrim(input->>'name'),'') is null
   or nullif(btrim(input->>'phone'),'') is null and public.customer_field_required(p_business,'phone')
   or ff is null and nullif(btrim(input->>'address'),'') is null and public.customer_field_required(p_business,'address') then raise exception 'customer_required'; end if;
 if coalesce(s.cart,'[]'::jsonb)<>'[]'::jsonb then raise exception 'unsupported_order_scope'; end if;
 if p_automated then
  perform 1 from public.business_automation_policies where business_id=p_business and local_orders for share;
  if not found then
    insert into public.process_order_reviews(business_id,conversation_id,action_id,confirmation)
      values(p_business,p_conversation,p_action,review);
    return jsonb_build_object('status','awaiting_staff','dispatch',false);
  end if;
 end if;
 -- Integration payload projection only; the process snapshot remains the only writable conversation state.
 p_order:=jsonb_build_object('customer',jsonb_build_object('name',input->>'name','phone',input->>'phone',
   'city',coalesce(ff#>>'{delivery,city}',input->>'city'),'address',coalesce(ff#>>'{delivery,address}',input->>'address'))
   -- The country of the place the fee was counted for (AL, XK, MK); a website gives its own when the order is read.
   || case when ff#>>'{delivery,place,country}' is not null then jsonb_build_object('country',ff#>>'{delivery,place,country}') else '{}'::jsonb end);
 if ff is not null then p_order:=p_order||jsonb_build_object('fulfillment',ff->'fulfillment','delivery',ff->'delivery','payment',ff->'payment'); end if;
 if input ? 'lines' then
  p_order:=p_order||jsonb_build_object('lines',(select jsonb_agg(jsonb_build_object('product_id',l->'product_id','product_name',l->'product_name',
    'variant_id',l->'variant_id','variant_sku',l->'variant_sku','fields',l->'fields','quantity',l->'quantity','unit',l->'unit',
    'unit_amount',l->'unit_amount','line_total',l->'line_total') order by k) from jsonb_array_elements(lines) with ordinality t(l,k)));
 else
  p_order:=p_order||jsonb_build_object('product_id',lines#>'{0,product_id}','variant_id',lines#>'{0,variant_id}','variant_sku',lines#>'{0,variant_sku}',
    'fields',lines#>'{0,fields}','quantity',lines#>'{0,quantity}','unit',lines#>'{0,unit}');
 end if;
  cid:=c.customer_id;
  if cid is not null then
    perform 1 from public.customers where id=cid and business_id=p_business for share;
    if not found then raise exception 'customer_unavailable'; end if;
  elsif c.whatsapp_participant_id is not null then
    insert into public.customers(business_id,whatsapp_user_id,display_name,phone)
      values(p_business,c.whatsapp_participant_id,p_order#>>'{customer,name}',p_order#>>'{customer,phone}')
      on conflict(business_id,whatsapp_user_id) where whatsapp_user_id is not null
      do update set updated_at=now() returning id into cid;
  elsif c.instagram_participant_id is not null then
    insert into public.customers(business_id,instagram_user_id,username,display_name,phone)
      values(p_business,c.instagram_participant_id,c.participant_username,p_order#>>'{customer,name}',p_order#>>'{customer,phone}')
      on conflict(business_id,instagram_user_id) where instagram_user_id is not null
      do update set updated_at=now() returning id into cid;
  else
    insert into public.customers(business_id,display_name,phone)
      values(p_business,p_order#>>'{customer,name}',p_order#>>'{customer,phone}') returning id into cid;
  end if;
  perform public.apply_order_contact(p_business,cid,p_order#>>'{customer,name}',p_order#>>'{customer,phone}');
  update public.conversations set customer_id=cid,updated_at=now() where id=c.id;
  insert into public.orders(business_id,conversation_id,customer_id,status,currency,total_amount,payload,items_amount,fulfillment_fee,fulfillment,delivery,payment)
    values(p_business,c.id,cid,'pending_reconciliation',currency,total+coalesce((ff->>'fee')::numeric,0),p_order,
      case when ff is not null then total end,(ff->>'fee')::numeric,ff->'fulfillment',ff->'delivery',ff->'payment') returning id into oid;
  -- Each item's selection in the product's own keys, the same shape as the owner's order.
  insert into public.order_items(order_id,product_id,variant_id,quantity,options,unit_amount,selection,position)
    select oid,(l->>'product_id')::uuid,(l->>'variant_id')::uuid,(l->>'quantity')::numeric,coalesce(l->'fields','{}'),(l->>'unit_amount')::numeric,
      case when jsonb_typeof(l->'selection')='object' then l->'selection' end,k::integer
    from jsonb_array_elements(lines) with ordinality t(l,k);
  insert into public.order_submissions(order_id,business_id,conversation_id,confirmation_id,confirmation,state_revision,created_by,executor_kind)
    values(oid,p_business,c.id,p_action,review,s.revision,p_user,case when p_automated then 'customer_agent' else 'owner' end) returning attempt_id into tid;
  if p_automated then
    update public.orders set status='confirmed' where id=oid and business_id=p_business;
    update public.order_submissions set status='local_only' where order_id=oid and business_id=p_business;
    return jsonb_build_object('orderId',oid,'attemptId',tid,'status','local_only','dispatch',false);
  end if;
  -- No orders URL: the order stays here.
  select nullif(btrim(orders_url),'') into url from public.integrations where business_id=p_business and kind='http';
  if url is null then return public.finish_order_submission(p_business,oid,tid,'local_only',null); end if;
  -- Something the website needs is missing or not one of its values: kept here, never sent incomplete.
  for line, n in select value, ordinality from jsonb_array_elements(lines) with ordinality loop
   if line->>'missing' is not null then
     return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason','missing_field','field',line->>'missing','line',n);
   end if;
   if line->>'invalid' is not null then
     return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason','invalid_field','field',line->>'invalid','line',n);
   end if;
   select * into lp from public.products where id=(line->>'product_id')::uuid and business_id=p_business;
   lv:=null;
   if line->>'variant_id' is not null then select * into lv from public.product_variants where id=(line->>'variant_id')::uuid and business_id=p_business; end if;
   begin
     perform public.check_order_selection(p_business,p_conversation,lp,lv,line->'check_selection');
   exception when raise_exception then
     return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason',sqlerrm,'line',n);
   end;
  end loop;
  -- The same request as the owner's order (contract v2). A product the website does not know stays here.
  request_payload:=public.order_dispatch_payload(p_business,oid,'agent');
  if request_payload ? 'reason' then
    return public.finish_order_submission(p_business,oid,tid,'local_only',null)||(request_payload-'dispatch');
  end if;
  -- Only the transaction winner gets permission to dispatch. Losing this response
  -- also loses permission: a retry reads the ledger and requires reconciliation.
  return jsonb_build_object('orderId',oid,'attemptId',tid,'status','pending_reconciliation','dispatch',true,'payload',request_payload);
end $function$;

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
     'address',coalesce(ff#>>'{delivery,address}',nullif(btrim(p_customer->>'address'),'')))
     -- The country of the place the fee was counted for (AL, XK, MK); a website gives its own when the order is read.
     || case when ff#>>'{delivery,place,country}' is not null then jsonb_build_object('country',ff#>>'{delivery,place,country}') else '{}'::jsonb end,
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
