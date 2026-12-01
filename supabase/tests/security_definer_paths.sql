-- Read-only. Every SECURITY DEFINER function in public names pg_temp last in its search_path, so a caller's
-- temporary table cannot take the place of a real one (20261202120000_security_definer_pg_temp_last.sql).
-- A new function needs `set search_path = public, pg_temp` (or `pg_catalog, pg_temp`).
do $$
declare missing text;
begin
 select string_agg(p.oid::regprocedure::text||' '||coalesce(array_to_string(p.proconfig,';'),'<no settings>'), E'\n' order by p.proname)
 into missing
 from pg_proc p
 where p.pronamespace='public'::regnamespace and p.prosecdef
  and not exists(select 1 from pg_depend d where d.objid=p.oid and d.deptype='e')
  and not coalesce(array_to_string(p.proconfig,';') ~ 'search_path=[^;]*pg_temp$|search_path=[^;]*pg_temp;',false);
 if missing is not null then raise exception E'SECURITY DEFINER functions without pg_temp last:\n%', missing; end if;
 raise notice 'PASS every SECURITY DEFINER function in public names pg_temp last';
end $$;
