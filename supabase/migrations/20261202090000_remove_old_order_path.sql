-- Remove the old order path. Since 20261130160000_remove_order_workflows an order comes only from the process the
-- server builds from the products and is written by submit_process_order. The old writers read a schema-3 state
-- pinned to an owner's order workflow, which can no longer be published, so every call ended in workflow_not_ready;
-- the application stopped calling them before that migration.
--
-- Dropped: submit_confirmed_order, submit_agent_confirmed_order (both wrappers of the internal writer),
-- submit_confirmed_order_internal and assert_order_workflow_ready (used only by the internal writer).
-- Kept, because submit_process_order and the staff screens use them: assert_order_actor, finish_order_submission,
-- reconcile_order_submission, protect_managed_order, configure_business_automation and the order tables.
-- Existing orders, items and order_submissions rows are not touched.
--
-- Rollback: recreate assert_order_workflow_ready from 20261130180000_drop_order_workflow_tables.sql,
-- submit_confirmed_order_internal from 20261129120000_remove_global_product_types.sql, and the two wrappers with
-- their grants from 20261104235729_assistant_configuration_execution.sql.
begin;

drop function public.submit_agent_confirmed_order(uuid,uuid,integer,jsonb,jsonb);
drop function public.submit_confirmed_order(uuid,uuid,uuid,integer,jsonb,jsonb,boolean);
drop function public.submit_confirmed_order_internal(uuid,uuid,uuid,integer,jsonb,jsonb,boolean,boolean);
drop function public.assert_order_workflow_ready(uuid,uuid,jsonb,jsonb);

-- The stock functions run inside the order writer (triggers on orders, order_items and order_submissions). Without
-- pg_temp named last, PostgreSQL looks in the caller's temporary tables first, so a temporary "products" or
-- "orders" table would take the place of the real one. The other functions of the writer already name it last.
alter function public.sync_order_stock(uuid) set search_path = public, pg_temp;
alter function public.order_stock_trigger() set search_path = public, pg_temp;

notify pgrst, 'reload schema';
commit;
