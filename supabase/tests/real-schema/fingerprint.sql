select 'columns' k, md5(string_agg(c.relname||'.'||a.attname||':'||format_type(a.atttypid,a.atttypmod)||':'||a.attnotnull||':'||coalesce(pg_get_expr(d.adbin,d.adrelid),''), '|' order by c.relname, a.attname)) v
  from pg_attribute a join pg_class c on c.oid=a.attrelid join pg_namespace n on n.oid=c.relnamespace left join pg_attrdef d on d.adrelid=a.attrelid and d.adnum=a.attnum
  where n.nspname='public' and c.relname in (:list) and a.attnum>0 and not a.attisdropped
union all select 'checks_unique_pk', md5(string_agg(c.relname||'.'||con.conname||':'||pg_get_constraintdef(con.oid), '|' order by c.relname, con.conname))
  from pg_constraint con join pg_class c on c.oid=con.conrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (:list) and con.contype in ('p','u','c')
union all select 'triggers', md5(string_agg(pg_get_triggerdef(tg.oid), '|' order by c.relname, tg.tgname))
  from pg_trigger tg join pg_class c on c.oid=tg.tgrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (:list) and not tg.tgisinternal
union all select 'functions', md5(string_agg(p.proname||':'||md5(pg_get_functiondef(p.oid)), '|' order by p.proname))
  from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.proname in ('set_assistant_feature','guard_assistant_features','current_user_module_allowed','business_module_allowed','business_report')
union all select 'policies', md5(string_agg(tablename||'.'||policyname||':'||cmd||':'||coalesce(qual,'')||':'||coalesce(with_check,''), '|' order by tablename, policyname)) from pg_policies where schemaname='public' and tablename in (:list)
union all select 'table_grants', md5(string_agg(table_name||':'||grantee||':'||privilege_type, '|' order by table_name, grantee, privilege_type)) from information_schema.role_table_grants where table_schema='public' and table_name in (:list) and grantee in ('anon','authenticated','service_role')
union all select 'indexes', md5(string_agg(pg_get_indexdef(i.indexrelid), '|' order by pg_get_indexdef(i.indexrelid))) from pg_index i join pg_class c on c.oid=i.indrelid join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relname in (:list)
