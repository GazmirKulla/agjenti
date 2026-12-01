-- Several items in one agent order (20261130220000_agent_order_several_lines.sql).
-- Run only in an isolated test database after all migrations; everything is rolled back.
begin;
create temp table ids as select gen_random_uuid() as business, gen_random_uuid() as owner, gen_random_uuid() as conversation,
  gen_random_uuid() as puzzle, gen_random_uuid() as cup, gen_random_uuid() as plain, gen_random_uuid() as euro, gen_random_uuid() as a4, gen_random_uuid() as version;
insert into auth.users(id) select owner from ids;
insert into public.businesses(id,name,slug) select business,'Lines Test','lines-test-agent' from ids;
insert into public.business_users(business_id,user_id,role) select business,owner,'owner' from ids;
insert into public.conversations(id,business_id) select conversation,business from ids;
-- Two products linked to the website (one with a variant, a choice and a photo), one manual product and one in euro.
insert into public.products(id,business_id,name,price_amount,currency,is_active,source,external_id,external_spec)
 select puzzle,business,'Puzzle me foto',null,'ALL',true,'linked','web-puzzle',jsonb_build_object('version',2,'addons','[]'::jsonb,
  'options',jsonb_build_array(
   jsonb_build_object('key','format','label','Formati','required',true,'affectsPrice',true,'values',jsonb_build_array(jsonb_build_object('id','fmt-a4','name','A4'))),
   jsonb_build_object('key','color','label','Ngjyra','required',true,'affectsPrice',false,'values',jsonb_build_array(jsonb_build_object('id','col-red','name','E kuqe')))),
  'fields',jsonb_build_array(jsonb_build_object('key','photo','label','Fotoja','type','photo','appliesTo','item','required',true,'max',2)))
 from ids;
insert into public.product_variants(id,business_id,product_id,options,price_amount,external_id)
 select a4,business,puzzle,'{"format":"A4"}',1500,'web-a4' from ids;
insert into public.products(id,business_id,name,price_amount,currency,is_active,source,external_id,external_spec)
 select cup,business,'Filxhan',500,'ALL',true,'linked','web-cup','{"version":2,"addons":[],"options":[],"fields":[]}' from ids;
insert into public.products(id,business_id,name,price_amount,currency,is_active) select plain,business,'Kuti',300,'ALL',true from ids;
insert into public.products(id,business_id,name,price_amount,currency,is_active) select euro,business,'Libër',10,'EUR',true from ids;
set local session_replication_role=replica;
insert into public.visual_workflow_versions(id,business_id,graph,automatic) select version,business,'{"version":2,"flows":[{"id":"order","productIds":[]}]}',true from ids;
set local session_replication_role=origin;

create function pg_temp.fails(sql text, code text) returns void language plpgsql as $$
begin
 begin execute sql; exception when others then
  if sqlerrm<>code then raise exception 'expected % got %',code,sqlerrm; end if; return; end;
 raise exception 'expected % but it succeeded: %',code,sql;
end $$;
-- An item: the conversation's instance of one product in the order flow.
create function pg_temp.item(p_product uuid, definition text default 'order') returns jsonb language sql as $$
 select jsonb_build_object('definitionId',definition,'versionId',i.version,'status','completed','productWorkflow',jsonb_build_object('productId',p_product,'workflowId',null,'versionId',null)) from ids i
$$;
create function pg_temp.line(instance text, p_product uuid, p_name text, unit numeric, answers jsonb, currency text default 'ALL') returns jsonb language sql as $$
 select jsonb_build_object('instanceId',instance,'productId',p_product,'productName',p_name,'unitAmount',unit,'currency',currency,'quantity',1,'options',answers::text)
$$;
-- The reviewed order with its lines, awaiting staff; `items` are the conversation's item instances.
create function pg_temp.review(items jsonb, lines jsonb, rev integer, extra jsonb default '{}') returns uuid language plpgsql as $$
declare a uuid:=gen_random_uuid(); i ids;
begin
 select * into i from ids;
 insert into public.conversation_states(conversation_id,business_id,revision,collected) values(i.conversation,i.business,rev,jsonb_build_object(
  'schemaVersion',4,'mode','live','revision',rev,'offers','{}'::jsonb,'focusId',null,'businessId',i.business,'conversationId',i.conversation,
  'instances',items||jsonb_build_object('checkout',jsonb_build_object('definitionId','order','versionId',i.version,
   'action',jsonb_build_object('id',a,'tool','order.create','toolVersion',1,'status','succeeded','output',jsonb_build_object('submissionStatus','awaiting_staff'),
    'approval',jsonb_build_object('waitId','w','expiresAt',(extract(epoch from now())*1000+600000)::bigint),'inputDigest','d',
    'input',jsonb_build_object('lines',lines::text,'name','Ana Test','phone','+355690000000','address','Rruga 1','city','Tiranë')||extra)))))
 on conflict(conversation_id) do update set revision=excluded.revision,collected=excluded.collected;
 -- What the server records when the customer approves a request that staff review (awaiting_staff).
 insert into public.process_order_reviews(business_id,conversation_id,action_id,confirmation)
  select i.business,i.conversation,a,jsonb_build_object('actionId',a,'approval',x.value#>'{action,approval}','inputDigest',x.value#>'{action,inputDigest}')
  from public.conversation_states s, jsonb_each(s.collected->'instances') x where s.conversation_id=i.conversation and x.value#>>'{action,id}'=a::text;
 return a;
end $$;
create function pg_temp.submit(a uuid, rev integer, files jsonb default null) returns jsonb language sql as $$
 select public.submit_process_order(i.business,i.conversation,rev,a,i.owner,null,null,files) from ids i
$$;
create function pg_temp.items() returns jsonb language sql as $$
 select jsonb_build_object('item1',pg_temp.item(i.puzzle),'item2',pg_temp.item(i.plain),'item3',pg_temp.item(i.cup),'item4',pg_temp.item(i.euro),'other',pg_temp.item(i.plain,'booking')) from ids i
$$;
create function pg_temp.two() returns jsonb language sql as $$
 select jsonb_build_array(pg_temp.line('item1',i.puzzle,'Puzzle me foto',1500,'{"variant_format":"A4","color":"E kuqe"}'),pg_temp.line('item2',i.plain,'Kuti',300,'{}')) from ids i
$$;

-- One confirmation, one order with both items in their order, the total of both, and the payload's lines.
do $$ declare r jsonb; again jsonb; o uuid; begin
 r:=pg_temp.submit(pg_temp.review(pg_temp.items(),pg_temp.two(),1),1);
 if r->>'status'<>'local_only' or (r->>'dispatch')::boolean then raise exception 'two lines %',r; end if;
 o:=(r->>'orderId')::uuid;
 if (select total_amount from public.orders where id=o)<>1800 or (select currency from public.orders where id=o)<>'ALL' then raise exception 'total'; end if;
 if (select string_agg(product_id::text||':'||position||':'||unit_amount,',' order by position) from public.order_items where order_id=o)
   <>(select puzzle||':1:1500,'||plain||':2:300' from ids) then raise exception 'items %',(select jsonb_agg(to_jsonb(x)) from public.order_items x where order_id=o); end if;
 if jsonb_array_length((select payload->'lines' from public.orders where id=o))<>2 or (select payload ? 'product_id' from public.orders where id=o)
   or (select payload#>>'{lines,1,product_name}' from public.orders where id=o)<>'Kuti' then raise exception 'payload %',(select payload from public.orders where id=o); end if;
 if (select selection->'options' from public.order_items where order_id=o and position=1)<>'{"color":"col-red"}'::jsonb then raise exception 'selection'; end if;
 -- Retrying the same confirmation returns the same order and creates nothing.
 again:=pg_temp.submit((select (collected#>>'{instances,checkout,action,id}')::uuid from public.conversation_states where conversation_id=(select conversation from ids)),1);
 if again->>'orderId'<>o::text or (select count(*) from public.orders where business_id=(select business from ids))<>1 then raise exception 'retry %',again; end if;
end $$;

-- Lines must be the conversation's own items of this order flow and version, each once, one to ten.
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),jsonb_build_array(pg_temp.line('missing',(select plain from ids),'Kuti',300,'{}')),2),2)$$,'invalid_lines');
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),jsonb_build_array(pg_temp.line('other',(select plain from ids),'Kuti',300,'{}')),3),3)$$,'invalid_lines');
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),pg_temp.two()||jsonb_build_array(pg_temp.line('item2',(select plain from ids),'Kuti',300,'{}')),4),4)$$,'invalid_lines');
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),'[]',5),5)$$,'invalid_lines');
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),(select jsonb_agg(pg_temp.line('x'||n,(select plain from ids),'Kuti',300,'{}')) from generate_series(1,11) n),6),6)$$,'invalid_lines');
-- A line names the product its own instance accepted.
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),jsonb_build_array(pg_temp.line('item1',(select plain from ids),'Kuti',300,'{}')),7),7)$$,'product_workflow_changed');
-- Each line's terms are the product's current ones; one wrong line stops the whole order and nothing is saved.
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),jsonb_build_array(pg_temp.line('item1',(select puzzle from ids),'Puzzle me foto',1500,'{"variant_format":"A4","color":"E kuqe"}'),pg_temp.line('item2',(select plain from ids),'Kuti',250,'{}')),8),8)$$,'commercial_terms_changed');
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),jsonb_build_array(pg_temp.line('item1',(select puzzle from ids),'Puzzle me foto',1500,'{"color":"E kuqe"}')),9),9)$$,'variant_required');
do $$ begin if (select count(*) from public.orders where business_id=(select business from ids))<>1 then raise exception 'a refused order was saved'; end if; end $$;
-- One currency per order.
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),jsonb_build_array(pg_temp.line('item2',(select plain from ids),'Kuti',300,'{}'),pg_temp.line('item4',(select euro from ids),'Libër',10,'{}','EUR')),10),10)$$,'mixed_currency');
-- Lines or a single product, never both.
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),pg_temp.two(),11,jsonb_build_object('productId',(select plain from ids))),11)$$,'invalid_order_input');
-- The customer's name is still required for the whole order.
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),pg_temp.two(),12,'{"name":" "}'),12)$$,'customer_required');

-- Staff confirm what the customer approved within 7 days, even after the approval's own 15 minutes; not later,
-- not without the recorded review, and not a request that differs from it.
do $$ declare a uuid; r jsonb; begin
 a:=pg_temp.review(pg_temp.items(),pg_temp.two(),20);
 update public.conversation_states set collected=jsonb_set(collected,'{instances,checkout,action,approval,expiresAt}',to_jsonb((extract(epoch from now())*1000-3600000)::bigint))
  where conversation_id=(select conversation from ids);
 update public.process_order_reviews set confirmation=jsonb_set(confirmation,'{approval,expiresAt}',to_jsonb((extract(epoch from now())*1000-3600000)::bigint)) where action_id=a;
 update public.process_order_reviews set created_at=now()-interval '6 days' where action_id=a;
 r:=pg_temp.submit(a,20);
 if r->>'status'<>'local_only' or r->>'orderId' is null then raise exception 'staff within 7 days %',r; end if;
end $$;
do $$ declare a uuid; refused text; begin
 -- Older than 7 days.
 a:=pg_temp.review(pg_temp.items(),pg_temp.two(),21);
 update public.process_order_reviews set created_at=now()-interval '8 days' where action_id=a;
 refused:=null; begin perform pg_temp.submit(a,21); exception when raise_exception then refused:=sqlerrm; end;
 if refused is distinct from 'confirmation_required' then raise exception 'review older than 7 days: %',coalesce(refused,'accepted'); end if;
 -- No recorded review.
 a:=pg_temp.review(pg_temp.items(),pg_temp.two(),22);
 delete from public.process_order_reviews where action_id=a;
 refused:=null; begin perform pg_temp.submit(a,22); exception when raise_exception then refused:=sqlerrm; end;
 if refused is distinct from 'confirmation_required' then raise exception 'without a review: %',coalesce(refused,'accepted'); end if;
 -- A review of a different request.
 a:=pg_temp.review(pg_temp.items(),pg_temp.two(),23);
 update public.process_order_reviews set confirmation=jsonb_set(confirmation,'{inputDigest}','"other"') where action_id=a;
 refused:=null; begin perform pg_temp.submit(a,23); exception when raise_exception then refused:=sqlerrm; end;
 if refused is distinct from 'confirmation_required' then raise exception 'different review: %',coalesce(refused,'accepted'); end if;
end $$;
insert into public.integrations(business_id,kind,orders_url) select business,'http','https://web.example.test/orders' from ids;
-- With the website: the photo of the second line is missing, so the order stays here and names that line.
do $$ declare r jsonb; begin
 r:=pg_temp.submit(pg_temp.review(pg_temp.items(),jsonb_build_array(pg_temp.line('item3',(select cup from ids),'Filxhan',500,'{}'),
   pg_temp.line('item1',(select puzzle from ids),'Puzzle me foto',1500,'{"variant_format":"A4","color":"E kuqe"}')),13),13);
 if r->>'status'<>'local_only' or r->>'reason'<>'missing_field' or r->>'field'<>'photo' or r->>'line'<>'2' then raise exception 'missing photo line 2 %',r; end if;
end $$;
-- Both linked products with their photo: one request to the website with both items and the total.
do $$ declare r jsonb; i ids; begin
 select * into i from ids;
 r:=pg_temp.submit(pg_temp.review(pg_temp.items(),jsonb_build_array(pg_temp.line('item3',i.cup,'Filxhan',500,'{}'),
   pg_temp.line('item1',i.puzzle,'Puzzle me foto',1500,'{"variant_format":"A4","color":"E kuqe"}')),14),14,
   jsonb_build_object('item1',jsonb_build_object('photo',jsonb_build_array(i.business||'/'||i.conversation||'/'||gen_random_uuid()||'.jpg'))));
 if r->>'status'<>'pending_reconciliation' or not (r->>'dispatch')::boolean then raise exception 'dispatch %',r; end if;
 if jsonb_array_length(r#>'{payload,items}')<>2 or (r#>>'{payload,expectedTotal}')::numeric<>2000
   or r#>>'{payload,items,0,productId}'<>'web-cup' or r#>>'{payload,items,1,productId}'<>'web-puzzle' or jsonb_array_length(r#>'{payload,items,1,files}')<>1
   then raise exception 'payload %',r->'payload'; end if;
end $$;
-- Photos for several lines are keyed by the line's instance.
select pg_temp.fails($$select pg_temp.submit(pg_temp.review(pg_temp.items(),pg_temp.two(),15),15,'{"item1":[]}')$$,'invalid_order_scope');
select 'agent_order_lines ok';
rollback;
