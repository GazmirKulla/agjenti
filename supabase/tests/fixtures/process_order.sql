-- Synthetic fixtures only, inside the caller's disposable test transaction. Never run in an application database.
-- An agent order the customer approved and the server recorded for staff review, as the live runtime leaves it:
-- the automatic process version, a schema-4 snapshot with the product's item and its checkout, and the review row.
-- Staff then confirm it with public.submit_process_order(business, conversation, revision, action, user, null, null).
create function pg_temp.reviewed_process_order(p_business uuid, p_conversation uuid, p_product uuid, p_revision integer)
returns uuid language plpgsql as $$
declare v uuid; a uuid:=gen_random_uuid(); p public.products; snapshot jsonb;
begin
 if current_database() not like '%\_test' escape '\' then raise exception 'Use a disposable *_test database'; end if;
 select * into p from public.products where id=p_product and business_id=p_business;
 if not found then raise exception 'fixture product missing'; end if;
 select id into v from public.visual_workflow_versions where business_id=p_business and automatic order by created_at limit 1;
 if v is null then
  v:=gen_random_uuid();
  -- Stored the way ensure_automatic_process_version stores it; the guards on owner workflows are not under test here.
  perform set_config('session_replication_role','replica',true);
  insert into public.visual_workflow_versions(id,business_id,graph,automatic)
   values(v,p_business,'{"version":2,"name":"Agjenti automatik","flows":[{"id":"order","kind":"order","productIds":[]}]}',true);
  perform set_config('session_replication_role','origin',true);
 end if;
 snapshot:=jsonb_build_object('schemaVersion',4,'mode','live','revision',p_revision,'offers','{}'::jsonb,'focusId',null,
  'businessId',p_business,'conversationId',p_conversation,'instances',jsonb_build_object(
   'item1',jsonb_build_object('definitionId','order','versionId',v,'status','completed',
     'productWorkflow',jsonb_build_object('productId',p.id,'workflowId',null,'versionId',null)),
   'checkout',jsonb_build_object('definitionId','order','versionId',v,'action',jsonb_build_object(
     'id',a,'tool','order.create','toolVersion',1,'status','succeeded','output',jsonb_build_object('submissionStatus','awaiting_staff'),
     'approval',jsonb_build_object('waitId','w-'||a,'expiresAt',(extract(epoch from now())*1000+600000)::bigint),'inputDigest','d-'||a,
     'input',jsonb_build_object('lines',jsonb_build_array(jsonb_build_object('instanceId','item1','productId',p.id,'productName',p.name,
        'unitAmount',p.price_amount,'currency',p.currency,'quantity',1,'options','{}'))::text,
       'name','Synthetic customer','phone','+355690000000','address','Test only','city','Tiranë')))));
 insert into public.conversation_states(conversation_id,business_id,revision,collected) values(p_conversation,p_business,p_revision,snapshot)
  on conflict(conversation_id) do update set revision=excluded.revision,collected=excluded.collected;
 insert into public.process_order_reviews(business_id,conversation_id,action_id,confirmation)
  values(p_business,p_conversation,a,jsonb_build_object('actionId',a,'approval',snapshot#>'{instances,checkout,action,approval}','inputDigest','d-'||a));
 return a;
end $$;
