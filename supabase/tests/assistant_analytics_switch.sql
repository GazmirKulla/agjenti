-- Step 1b migration on the real schema: who may run the function, how the switch is administered, and that existing
-- switch and business-creation behaviour is unchanged. Run as a superuser in an isolated database that has the
-- production schema and 20261218120000_assistant_analytics.sql; everything is rolled back.
begin;
create temp table results(name text, ok boolean, detail text);
grant insert on results to anon, authenticated, service_role;
create function pg_temp.check(p_name text, p_ok boolean, p_detail text default null) returns void language sql as $$ insert into results values (p_name, coalesce(p_ok, false), p_detail) $$;
create function pg_temp.fails(p_name text, p_sql text, p_pattern text) returns void language plpgsql as $$
begin
  begin execute p_sql; insert into results values (p_name, false, 'no error, expected ' || p_pattern);
  exception when others then insert into results values (p_name, sqlerrm ~ p_pattern, sqlerrm); end;
end $$;
grant execute on function pg_temp.check(text, boolean, text), pg_temp.fails(text, text, text) to anon, authenticated, service_role;

-- Fixture rows only, with the tables' own triggers off (their other dependencies are outside this check).
set local session_replication_role = replica;
create temp table ids as select gen_random_uuid() business, gen_random_uuid() other, gen_random_uuid() admin, gen_random_uuid() member;
grant select on ids to anon, authenticated, service_role;
insert into public.businesses(id, name, slug, timezone) select business, 'Switch A', 'switch-a-' || left(business::text, 8), 'Europe/Tirane' from ids;
insert into public.businesses(id, name, slug, timezone) select other, 'Switch B', 'switch-b-' || left(other::text, 8), 'Europe/Tirane' from ids;
insert into public.platform_admins(user_id) select admin from ids;
set local session_replication_role = origin;

-- 1. Default off, for existing and new rows; the column is not null.
select pg_temp.check('existing business off', (select not assistant_analytics from public.businesses, ids where id = ids.business));
select pg_temp.check('column not null default false', (select is_nullable = 'NO' and column_default = 'false' from information_schema.columns where table_schema = 'public' and table_name = 'businesses' and column_name = 'assistant_analytics'));

-- 2. Execution: service_role only; the function is security definer with a fixed search_path.
select pg_temp.check('function security definer, fixed search_path', (select prosecdef and proconfig @> array['search_path=pg_catalog, pg_temp'] from pg_proc where proname = 'assistant_analytics'));
select pg_temp.check('public has no execute', not exists (select 1 from pg_proc p, aclexplode(coalesce(p.proacl, acldefault('f', p.proowner))) a where p.proname = 'assistant_analytics' and a.grantee = 0));
set local role anon;
select pg_temp.fails('anon cannot execute', format('select public.assistant_analytics(%L, ''orders.count'', now() - interval ''1 day'', now(), ''Europe/Tirane'', null, ''{}'', null, 10)', (select business from ids)), 'permission denied');
reset role;
set local role authenticated;
select pg_temp.fails('authenticated cannot execute', format('select public.assistant_analytics(%L, ''orders.count'', now() - interval ''1 day'', now(), ''Europe/Tirane'', null, ''{}'', null, 10)', (select business from ids)), 'permission denied');
select pg_temp.fails('authenticated cannot administer the switch', format('select public.set_assistant_feature(%L, %L, ''assistant_analytics'', true)', (select business from ids), (select admin from ids)), 'permission denied');
reset role;
set local role service_role;
select pg_temp.check('service_role executes, scoped to the business it names', (select public.assistant_analytics(business, 'orders.count', now() - interval '1 day', now(), 'Europe/Tirane', null, '{}', null, 10)->'totals' = '[]'::jsonb from ids));
-- 3. The switch: only through the admin function; direct writes refused for app roles, for both switches.
select pg_temp.fails('service_role cannot set analytics directly', format('update public.businesses set assistant_analytics = true where id = %L', (select business from ids)), 'assistant_features_require_admin_rpc');
select pg_temp.fails('service_role cannot set surfaces directly (unchanged)', format('update public.businesses set assistant_surfaces = true where id = %L', (select business from ids)), 'assistant_features_require_admin_rpc');
select pg_temp.fails('non-admin refused', format('select public.set_assistant_feature(%L, %L, ''assistant_analytics'', true)', (select business from ids), (select member from ids)), 'unauthorized');
select pg_temp.fails('unknown feature refused', format('select public.set_assistant_feature(%L, %L, ''assistant_everything'', true)', (select business from ids), (select admin from ids)), 'invalid_choice');
select pg_temp.fails('null refused', format('select public.set_assistant_feature(%L, %L, ''assistant_analytics'', null)', (select business from ids), (select admin from ids)), 'invalid_choice');
select pg_temp.fails('unknown business refused', format('select public.set_assistant_feature(%L, %L, ''assistant_analytics'', true)', gen_random_uuid(), (select admin from ids)), 'unknown_business');
select pg_temp.check('admin turns analytics on', (select public.set_assistant_feature(business, admin, 'assistant_analytics', true) from ids));
select pg_temp.check('only that business, only that switch', (select a.assistant_analytics and not a.assistant_surfaces and not b.assistant_analytics from public.businesses a, public.businesses b, ids where a.id = ids.business and b.id = ids.other));
select pg_temp.check('surfaces still administered as before', (select public.set_assistant_feature(business, admin, 'assistant_surfaces', true) from ids));
select pg_temp.check('surfaces on, analytics kept', (select assistant_surfaces and assistant_analytics from public.businesses, ids where id = ids.business));
select pg_temp.check('admin turns analytics off', (select not public.set_assistant_feature(business, admin, 'assistant_analytics', false) from ids));
select pg_temp.check('surfaces untouched by analytics off', (select assistant_surfaces and not assistant_analytics from public.businesses, ids where id = ids.business));
select pg_temp.check('a repeat of the same value records nothing', (select count(*) = 3 from public.capability_events, ids where business_id = ids.business and capability = 'system.assistant_features')
  and (select public.set_assistant_feature(business, admin, 'assistant_surfaces', true) from ids) and (select count(*) = 3 from public.capability_events, ids where business_id = ids.business and capability = 'system.assistant_features'));
select pg_temp.check('changes recorded with the admin id', (select array_agg(reason order by id) = array['assistant_analytics:on', 'assistant_surfaces:on', 'assistant_analytics:off'] and bool_and(ref = (select admin::text from ids))
  from public.capability_events, ids where business_id = ids.business and capability = 'system.assistant_features'));
reset role;

-- 4. Creating a business is unchanged: the guard lets a new row in with both switches off and refuses one that sets either.
alter table public.businesses disable trigger user;
alter table public.businesses enable trigger assistant_features_guard;
set local role service_role;
insert into public.businesses(name, slug, timezone) values ('New', 'switch-new-check', 'Europe/Tirane');
select pg_temp.check('service_role creates a business with defaults', (select not assistant_analytics and not assistant_surfaces from public.businesses where slug = 'switch-new-check'));
select pg_temp.fails('service_role cannot create a business with analytics on', 'insert into public.businesses(name, slug, timezone, assistant_analytics) values (''X'', ''switch-x-' || left(gen_random_uuid()::text, 8) || ''', ''Europe/Tirane'', true)', 'assistant_features_require_admin_rpc');
select pg_temp.fails('service_role cannot create a business with surfaces on (unchanged)', 'insert into public.businesses(name, slug, timezone, assistant_surfaces) values (''Y'', ''switch-y-' || left(gen_random_uuid()::text, 8) || ''', ''Europe/Tirane'', true)', 'assistant_features_require_admin_rpc');
reset role;
alter table public.businesses enable trigger user;

do $$ declare bad int; total int; r record;
begin
  for r in select name, detail from results where not ok order by name loop raise notice 'FAIL %: %', r.name, r.detail; end loop;
  select count(*) filter (where not ok), count(*) into bad, total from results;
  raise notice 'assistant_analytics switch: % of % checks passed', total - bad, total;
  if bad > 0 then raise exception 'assistant_analytics switch: % checks failed', bad; end if; end $$;
rollback;
