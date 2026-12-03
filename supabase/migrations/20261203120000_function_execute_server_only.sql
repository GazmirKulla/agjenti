-- The app's own functions run only for the server (service_role). Production had EXECUTE for anon and
-- authenticated (and PUBLIC) on every public function, from Supabase's default privileges, although many
-- migrations revoked it. 201 of them are SECURITY DEFINER and trust their p_user/p_business arguments, so
-- the public anon key, or any signed-up user, could call them through PostgREST /rpc.
--
-- authenticated keeps only the helpers its RLS policies call; they read auth.uid() themselves.
-- Functions of extensions (owned by supabase_admin) are not touched.
-- Self-check at the end: the transaction fails if any own function is still reachable from outside.
begin;

do $$
declare f record;
begin
  for f in
    select p.oid::regprocedure as signature
    from pg_proc p
    join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public'
      and p.proowner = 'postgres'::regrole
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  loop
    execute format('revoke all on function %s from public, anon, authenticated', f.signature);
    execute format('grant execute on function %s to service_role', f.signature);
  end loop;
end $$;

-- Called by RLS policies of tables that authenticated users read.
grant execute on function public.is_business_member(uuid) to authenticated;
grant execute on function public.is_platform_admin() to authenticated;
grant execute on function public.current_user_module_allowed(uuid, text) to authenticated;
grant execute on function public.current_user_can_create_product(uuid) to authenticated;

-- Functions created later by postgres start server-only: no PUBLIC, anon or authenticated EXECUTE.
alter default privileges for role postgres revoke execute on functions from public;
alter default privileges for role postgres in schema public revoke execute on functions from anon, authenticated;
alter default privileges for role postgres in schema public grant execute on functions to service_role;

do $$
declare open_to_anon text; open_to_users text;
begin
  select string_agg(p.oid::regprocedure::text, ', ') into open_to_anon
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proowner = 'postgres'::regrole
    and has_function_privilege('anon', p.oid, 'execute');
  select string_agg(p.oid::regprocedure::text, ', ') into open_to_users
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace
  where n.nspname = 'public' and p.proowner = 'postgres'::regrole
    and has_function_privilege('authenticated', p.oid, 'execute')
    and p.proname not in ('is_business_member', 'is_platform_admin', 'current_user_module_allowed', 'current_user_can_create_product');
  if open_to_anon is not null then raise exception 'functions still open to anon: %', open_to_anon; end if;
  if open_to_users is not null then raise exception 'functions still open to authenticated: %', open_to_users; end if;
end $$;

commit;
