-- Every SECURITY DEFINER function in public names pg_temp last in its search_path.
--
-- When pg_temp is not listed, PostgreSQL searches the caller's temporary schema FIRST for tables and views, so a
-- temporary table named like a real one (orders, products, business_users, ...) would take its place inside a
-- function that runs with its owner's rights. On 2 December 2026, 107 functions in production had
-- search_path=public (104) or an empty search_path (3). None of them creates or reads temporary tables, so for every
-- normal call the result is the same; only a caller's temporary table can no longer stand in for a real one.
--
-- search_path=public      -> public, pg_temp
-- search_path='' or none  -> pg_catalog, pg_temp (these functions already qualify every name)
-- Other settings of each function stay as they are. Functions that belong to an extension are not touched.
-- supabase/tests/security_definer_paths.sql fails if a new function is added without pg_temp last.
--
-- Rollback: for each function, `alter function ... set search_path = public` (or `= ''` for admin_list_users,
-- claim_account_deletions and schedule_account_deletion); the list is in the notice this migration raises.
begin;

do $$
declare f record; target text; changed text[]:='{}';
begin
 for f in
  select p.oid::regprocedure as fn,
   (select substring(x from 'search_path=(.*)') from unnest(p.proconfig) c(x) where x like 'search_path=%') as path
  from pg_proc p
  where p.pronamespace='public'::regnamespace and p.prosecdef
   and not exists(select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')
   and not coalesce(array_to_string(p.proconfig,';') ~ 'search_path=[^;]*pg_temp',false)
  order by 1::text
 loop
  if f.path is null or f.path in ('', '""') then target:='pg_catalog, pg_temp';
  elsif f.path='public' then target:='public, pg_temp';
  else target:=f.path||', pg_temp';
  end if;
  execute format('alter function %s set search_path = %s', f.fn, target);
  changed:=changed||format('%s: %s -> %s', f.fn, coalesce(nullif(f.path,''),'<empty>'), target);
 end loop;
 raise notice 'search_path set on % functions: %', cardinality(changed), array_to_string(changed, '; ');
end $$;

commit;
