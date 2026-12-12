-- One line per object of the application schema, without oids, so two databases built from the same
-- migrations give the same text. Covers ACLs, policies and function bodies: a manual grant is drift too.
with lines as (
  select format('table %s rls=%s acl=%s', c.relname, c.relrowsecurity, (select string_agg(a::text, ',' order by a::text) from unnest(c.relacl) a)) as line
    from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'S', 'p')
  union all
  select format('column %s.%s %s null=%s default=%s acl=%s', c.relname, a.attname, format_type(a.atttypid, a.atttypmod), not a.attnotnull, pg_get_expr(d.adbin, d.adrelid), a.attacl)
    from pg_attribute a join pg_class c on c.oid = a.attrelid left join pg_attrdef d on d.adrelid = a.attrelid and d.adnum = a.attnum
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r', 'v', 'm', 'p') and a.attnum > 0 and not a.attisdropped
  union all
  select format('constraint %s.%s %s', conrelid::regclass, conname, pg_get_constraintdef(oid)) from pg_constraint where connamespace = 'public'::regnamespace
  union all
  select format('index %s', indexdef) from pg_indexes where schemaname = 'public'
  union all
  select format('policy %s.%s.%s %s %s %s using=%s check=%s', schemaname, tablename, policyname, permissive, cmd, roles, qual, with_check) from pg_policies
  union all
  select format('trigger %s enabled=%s', pg_get_triggerdef(t.oid), t.tgenabled) from pg_trigger t join pg_class c on c.oid = t.tgrelid
    where c.relnamespace = 'public'::regnamespace and not t.tgisinternal
  union all
  select format('function %s owner=%s acl=%s %s', p.oid::regprocedure, p.proowner::regrole, (select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a),
      case when p.prokind in ('f', 'p') then md5(pg_get_functiondef(p.oid)) end)
    from pg_proc p where p.pronamespace = 'public'::regnamespace
)
select encode(sha256(convert_to(string_agg(line, E'\n' order by line collate "C"), 'UTF8')), 'hex') from lines;
