-- Only in a disposable socket-only *_w4_test database. All data rolls back.
-- The owner's automation policy (business_automation_policies), which decides whether the agent registers its
-- orders itself (local_orders) or staff confirm them. The agent's orders are tested in agent_order_lines.sql.
begin;
do $$ begin
 if current_database() not like '%\_w4\_test' escape '\' or inet_server_addr() is not null then raise exception 'isolated database required'; end if;
 if has_table_privilege('authenticated','public.business_automation_policies','update')
 or has_function_privilege('authenticated','public.configure_business_automation(uuid,uuid,boolean,integer)','execute')
 then raise exception 'unexpected privilege'; end if;
end $$;
create temp table config_fixture as select gen_random_uuid() b,gen_random_uuid() actor,gen_random_uuid() outsider;
grant select on config_fixture to service_role;
do $$ declare f record; begin
 select * into f from config_fixture;
 insert into auth.users(id,email) values(f.actor,f.actor||'@test.invalid'),(f.outsider,f.outsider||'@test.invalid');
 insert into public.businesses(id,name,slug,auto_reply) values(f.b,'Synthetic configuration','configuration-'||f.b,true);
 insert into public.business_users(business_id,user_id,role) values(f.b,f.actor,'owner');
end $$;
set local role service_role;
do $$ declare f record; blocked boolean; begin
 select * into f from config_fixture;
 blocked:=false;
 begin perform public.configure_business_automation(f.b,f.outsider,true,0);
 exception when others then if sqlerrm<>'unauthorized' then raise; end if; blocked:=true; end;
 if not blocked then raise exception 'outsider configured'; end if;
 perform public.configure_business_automation(f.b,f.actor,true,0);
 if not (select local_orders from public.business_automation_policies where business_id=f.b) then raise exception 'policy not saved'; end if;
 blocked:=false;
 begin perform public.configure_business_automation(f.b,f.actor,false,0);
 exception when others then if sqlerrm<>'stale_policy' then raise; end if; blocked:=true; end;
 if not blocked then raise exception 'stale configuration accepted'; end if;
 perform public.configure_business_automation(f.b,f.actor,false,1);
 if (select local_orders from public.business_automation_policies where business_id=f.b) then raise exception 'policy not revoked'; end if;
 raise notice 'PASS owner automation policy: outsider refused, revision fence, enable and revoke';
end $$;
rollback;
