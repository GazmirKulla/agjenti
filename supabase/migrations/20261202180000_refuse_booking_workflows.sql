-- Workflows no longer book: the agent takes, moves and cancels bookings only from the services and the calendar,
-- through the process the server builds (visual_workflow_versions.automatic), next to an owner's process too.
-- An owner's workflow keeps custom procedures (a complaint with the order number, a photo, a handoff to staff);
-- order status stays allowed as a step, so such a procedure can look up the customer's order.
--
-- 1. A workflow of the owner's may not contain a booking or booking-change step, or a booking flow: refused on
--    every write of visual_workflows.draft and of a non-automatic visual_workflow_versions row, like orders
--    (refuse_order_workflow, 20261130160000). Binding a flow to services stays allowed.
-- 2. Data: on 2 December 2026 no draft and no version of an owner's workflow in production had such a step, and no
--    conversation was inside an owner's process, so nothing is moved. If one is found, the migration stops and
--    names the business instead of changing it.
-- Existing versions are never rewritten; a conversation pinned to one would still finish.
-- Rollback: drop the two triggers and the two functions.
begin;

create or replace function public.visual_graph_creates_bookings(p_graph jsonb) returns boolean language sql immutable
 set search_path = pg_catalog, pg_temp as $$
 select exists(select 1 from jsonb_array_elements(coalesce(p_graph->'nodes','[]'::jsonb)) n where n->>'kind' in ('booking','booking_manage'))
  or exists(select 1 from jsonb_array_elements(coalesce(p_graph->'flows','[]'::jsonb)) f where f->>'kind'='booking')
$$;
revoke all on function public.visual_graph_creates_bookings(jsonb) from public, anon, authenticated;

do $$ declare names text; begin
 select string_agg(distinct b.name, ', ') into names from public.businesses b where exists(select 1 from public.visual_workflows w
  where w.business_id=b.id and public.visual_graph_creates_bookings(w.draft))
  or exists(select 1 from public.visual_workflow_versions v where v.business_id=b.id and not v.automatic and public.visual_graph_creates_bookings(v.graph));
 if names is not null then raise exception 'booking_workflows_in_use: %', names; end if;
end $$;

create or replace function public.refuse_booking_workflow() returns trigger language plpgsql set search_path = public, pg_temp as $$
begin
 -- Each table has its own column: read only the one this row has.
 if tg_table_name='visual_workflows' then
  if public.visual_graph_creates_bookings(new.draft) then raise exception 'booking_workflow_not_allowed'; end if;
 elsif not new.automatic and public.visual_graph_creates_bookings(new.graph) then raise exception 'booking_workflow_not_allowed'; end if;
 return new;
end $$;
drop trigger if exists refuse_booking_workflow on public.visual_workflows;
create trigger refuse_booking_workflow before insert or update of draft on public.visual_workflows
 for each row execute function public.refuse_booking_workflow();
drop trigger if exists refuse_booking_workflow on public.visual_workflow_versions;
create trigger refuse_booking_workflow before insert on public.visual_workflow_versions
 for each row execute function public.refuse_booking_workflow();

commit;
