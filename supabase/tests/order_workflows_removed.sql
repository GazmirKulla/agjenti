-- Workflows never create orders (20261130160000_remove_order_workflows). Synthetic fixtures, all rolled back.
-- Run as test administrator in a disposable *_test database only.
begin;
do $$
declare b uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); product uuid:=gen_random_uuid(); g jsonb; auto_id uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid(); blocked text;
begin
 if current_database() not like '%\_test' escape '\' then raise exception 'Use an isolated database ending in _test'; end if;
 insert into auth.users(id) values(u);
 insert into public.businesses(id,name,slug) values(b,'Synthetic order workflows',b::text);
 insert into public.business_users(business_id,user_id,role) values(b,u,'owner');
 insert into public.products(id,business_id,name,price_amount,currency,is_active) values(product,b,'Synthetic product',10,'EUR',true);
 g:='{"version":2,"name":"Owner","nodes":[{"id":"start","kind":"start","label":"S","config":{},"position":{"x":0,"y":0}},{"id":"product","kind":"product","label":"P","config":{},"position":{"x":1,"y":0}},{"id":"end","kind":"end","label":"E","config":{},"position":{"x":2,"y":0}}],"edges":[{"id":"a","source":"start","target":"product","port":"next"},{"id":"b","source":"product","target":"end","port":"next"}],"flows":[{"id":"order","kind":"order","label":"Porosi","entryNodeId":"product","nodeIds":["product"]}]}';

 -- An owner's draft or version with a product step, an order flow or a flow linked to products is refused.
 blocked:=null; begin perform public.save_visual_workflow(b,u,0,g,'draft'); exception when raise_exception then blocked:=sqlerrm; end;
 if blocked is distinct from 'order_workflow_not_allowed' then raise exception 'owner draft with an order flow: %', coalesce(blocked,'saved'); end if;
 blocked:=null; begin insert into public.visual_workflow_versions(id,business_id,graph) values(owner_id,b,g); exception when raise_exception then blocked:=sqlerrm; end;
 if blocked is distinct from 'order_workflow_not_allowed' then raise exception 'owner version with an order flow: %', coalesce(blocked,'stored'); end if;
 blocked:=null; begin perform public.save_visual_workflow(b,u,0,
   jsonb_set(jsonb_set(g,'{nodes,1,kind}','"knowledge"'),'{flows,0}','{"id":"info","kind":"information","label":"Info","entryNodeId":"product","nodeIds":["product"],"productIds":[]}'::jsonb || jsonb_build_object('productIds',jsonb_build_array(product))),'draft');
 exception when raise_exception then blocked:=sqlerrm; end;
 if blocked is distinct from 'order_workflow_not_allowed' then raise exception 'owner flow linked to products: %', coalesce(blocked,'saved'); end if;

 -- The process the server builds from the products still takes orders.
 if public.ensure_automatic_process_version(b,auto_id,g) is distinct from auto_id then raise exception 'automatic process not stored'; end if;

 -- Products are no longer linked to a workflow, and the old writers are gone.
 if to_regprocedure('public.save_products_with_visual_flow(uuid,uuid,integer,text,text,jsonb)') is not null
  or to_regprocedure('public.save_product_workflow(uuid,uuid,uuid,integer,jsonb,text,text,uuid,jsonb)') is not null
  or to_regprocedure('public.apply_assistant_orderflow(uuid,uuid,uuid,text,jsonb,jsonb)') is not null then raise exception 'order workflow writer still present'; end if;
 if exists(select 1 from information_schema.columns where table_schema='public' and table_name='products' and column_name='workflow_id')
  or to_regclass('public.workflows') is not null or to_regclass('public.workflow_steps') is not null
  or to_regclass('public.linear_workflow_versions') is not null or to_regclass('public.product_workflow_drafts') is not null then raise exception 'order workflow tables still present'; end if;
 raise notice 'PASS: owner order flows refused (draft, version, product links), automatic process kept, writers and tables dropped';
end $$;
rollback;
