-- Workflows never book (20261202180000_refuse_booking_workflows). Synthetic fixtures, all rolled back.
-- Run as test administrator in a disposable *_test database only.
begin;
do $$
declare b uuid:=gen_random_uuid(); u uuid:=gen_random_uuid(); g jsonb; complaint jsonb; auto_id uuid:=gen_random_uuid(); owner_id uuid:=gen_random_uuid(); blocked text;
begin
 if current_database() not like '%\_test' escape '\' then raise exception 'Use an isolated database ending in _test'; end if;
 insert into auth.users(id) values(u);
 insert into public.businesses(id,name,slug) values(b,'Synthetic booking workflows',b::text);
 insert into public.business_users(business_id,user_id,role) values(b,u,'owner');
 g:='{"version":2,"name":"Owner","nodes":[{"id":"start","kind":"start","label":"S","config":{},"position":{"x":0,"y":0}},{"id":"book","kind":"booking","label":"R","config":{},"position":{"x":1,"y":0}},{"id":"end","kind":"end","label":"E","config":{},"position":{"x":2,"y":0}}],"edges":[{"id":"a","source":"start","target":"end","port":"next"},{"id":"b","source":"book","target":"end","port":"next"}],"flows":[{"id":"booking","kind":"booking","label":"Rezervim","entryNodeId":"book","nodeIds":["book"]}]}';

 -- An owner's draft or version with a booking step, a booking-change step or a booking flow is refused.
 blocked:=null; begin perform public.save_visual_workflow(b,u,0,g,'draft'); exception when raise_exception then blocked:=sqlerrm; end;
 if blocked is distinct from 'booking_workflow_not_allowed' then raise exception 'owner draft with a booking step: %', coalesce(blocked,'saved'); end if;
 blocked:=null; begin perform public.save_visual_workflow(b,u,0,jsonb_set(g,'{nodes,1,kind}','"booking_manage"'),'draft'); exception when raise_exception then blocked:=sqlerrm; end;
 if blocked is distinct from 'booking_workflow_not_allowed' then raise exception 'owner draft with a booking-change step: %', coalesce(blocked,'saved'); end if;
 blocked:=null; begin insert into public.visual_workflow_versions(id,business_id,graph) values(owner_id,b,jsonb_set(g,'{nodes,1,kind}','"knowledge"')); exception when raise_exception then blocked:=sqlerrm; end;
 if blocked is distinct from 'booking_workflow_not_allowed' then raise exception 'owner version with a booking flow: %', coalesce(blocked,'stored'); end if;

 -- A complaint procedure may look up the customer's order and hand off to staff.
 complaint:=jsonb_set(jsonb_set(g,'{nodes,1,kind}','"order_status"'),'{flows,0}','{"id":"complaint","kind":"support","label":"Ankesa","entryNodeId":"book","nodeIds":["book"]}');
 perform public.save_visual_workflow(b,u,0,complaint,'draft');

 -- The process the server builds from the services and the calendar still books.
 if public.ensure_automatic_process_version(b,auto_id,g) is distinct from auto_id then raise exception 'automatic process not stored'; end if;
 raise notice 'PASS: owner booking steps and flows refused (draft, version), order status allowed for a complaint, automatic bookings kept';
end $$;
rollback;
