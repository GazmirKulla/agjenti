-- What in the database is open beyond what the app allows, read every day by the capability-health job and
-- recorded in Shëndeti i Agjentit. On 2026-12-03 production had drifted from the migrations (201 SECURITY
-- DEFINER functions callable by anon) and nothing noticed; see 20261203120000_function_execute_server_only.sql.
--
-- The app allows: own functions only for service_role, except the RLS policy helpers below for authenticated;
-- RLS on every public table; no policy for anon or PUBLIC; new functions not granted to anon/authenticated.
-- Granting a function to authenticated on purpose means adding it to the list here, in the same migration.
begin;

create or replace function public.privilege_drift() returns jsonb
language sql stable security invoker set search_path = pg_catalog, pg_temp as $$
  with own as (
    select p.oid, p.proname
    from pg_proc p join pg_namespace n on n.oid = p.pronamespace
    where n.nspname = 'public' and p.proowner = 'postgres'::regrole
      and not exists (select 1 from pg_depend d where d.classid = 'pg_proc'::regclass and d.objid = p.oid and d.deptype = 'e')
  )
  select jsonb_build_object(
    'functionsOpenToAnon', coalesce((select jsonb_agg(proname order by proname) from own
      where has_function_privilege('anon', oid, 'execute')), '[]'),
    'functionsOpenToUsers', coalesce((select jsonb_agg(proname order by proname) from own
      where has_function_privilege('authenticated', oid, 'execute')
        and proname not in ('is_business_member', 'is_platform_admin', 'current_user_module_allowed', 'current_user_can_create_product')), '[]'),
    'tablesWithoutRls', coalesce((select jsonb_agg(c.relname order by c.relname)
      from pg_class c join pg_namespace n on n.oid = c.relnamespace
      where n.nspname = 'public' and c.relkind in ('r', 'p') and not c.relrowsecurity), '[]'),
    'anonPolicies', coalesce((select jsonb_agg(tablename || '.' || policyname order by tablename, policyname)
      from pg_policies where schemaname = 'public' and roles && array['anon', 'public']::name[]), '[]'),
    'defaultFunctionGrants', exists (
      select 1 from pg_default_acl d join pg_namespace n on n.oid = d.defaclnamespace,
        aclexplode(d.defaclacl) a
      where n.nspname = 'public' and d.defaclrole = 'postgres'::regrole and d.defaclobjtype = 'f'
        and a.grantee in ('anon'::regrole, 'authenticated'::regrole))
  );
$$;

revoke all on function public.privilege_drift() from public, anon, authenticated;
grant execute on function public.privilege_drift() to service_role;

commit;
