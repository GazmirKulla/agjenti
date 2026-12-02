-- The agent's behavior settings through the versioned configuration change (20261202150000_agent_orders_switch.sql).
-- Only in a disposable *_test database; everything rolls back.
begin;
do $$ begin
 if current_database() not like '%\_test' escape '\' then raise exception 'Use a disposable *_test database'; end if;
end $$;
create temp table f as select gen_random_uuid() b, gen_random_uuid() u;
insert into auth.users(id) select u from f;
insert into public.businesses(id,name,slug,agent_behavior) select b,'Behavior','behavior-'||b,'{"voice":false}' from f;
create function pg_temp.refused(change jsonb) returns void language plpgsql as $$
begin
 begin perform public.apply_agent_configuration_change((select b from f),(select u from f),change);
 exception when others then if sqlerrm<>'invalid_configuration_change' then raise; end if; return; end;
 raise exception 'accepted %', change;
end $$;
do $$ declare b uuid:=(select b from f); u uuid:=(select u from f); begin
 -- The orders switch: off, then on again; the other settings stay.
 perform public.apply_agent_configuration_change(b,u,'{"type":"behavior.set","orders":false}');
 if (select agent_behavior from public.businesses where id=b)<>'{"voice":false,"orders":false}'::jsonb then raise exception 'orders off not saved'; end if;
 perform public.apply_agent_configuration_change(b,u,'{"type":"behavior.set","orders":true}');
 -- "Kur Agjenti nuk e di përgjigjen" is saved too (the old check refused it).
 perform public.apply_agent_configuration_change(b,u,'{"type":"behavior.set","missingKnowledge":"acknowledge"}');
 if (select agent_behavior from public.businesses where id=b)<>'{"voice":false,"orders":true,"missingKnowledge":"acknowledge"}'::jsonb then raise exception 'behavior not saved'; end if;
 perform pg_temp.refused('{"type":"behavior.set","orders":"no"}');
 perform pg_temp.refused('{"type":"behavior.set","missingKnowledge":"later"}');
 perform pg_temp.refused('{"type":"behavior.set","other":true}');
 -- The table keeps its own check, also for writes outside the configuration change.
 begin update public.businesses set agent_behavior='{"orders":"yes"}' where id=b; raise exception 'check missing';
 exception when check_violation then null; end;
 raise notice 'PASS orders and missingKnowledge saved through behavior.set; wrong values and unknown keys refused';
end $$;
rollback;
