-- Usage attribution (20261231200000_ai_usage_attribution.sql). Only in a disposable *_test database; everything rolls back.
begin;
do $$ begin
 if current_database() not like '%\_test' escape '\' then raise exception 'Use a disposable *_test database'; end if;
end $$;
create temp table f as select gen_random_uuid() b, gen_random_uuid() other;
insert into public.businesses(id,name,slug) select b,'Usage','usage-'||b from f;
insert into public.businesses(id,name,slug) select other,'Other','usage-'||other from f;
do $$ declare b uuid:=(select b from f); o uuid:=(select other from f); d record; a record; begin
 -- Three labeled calls, one with labels the table cannot hold, one through the old function (an old instance).
 perform public.record_ai_usage_attributed(b,'gpt-x',100,10,40,'assistant','utility','assistant.turn','live');
 perform public.record_ai_usage_attributed(b,'gpt-x',50,5,0,'assistant','utility','assistant.turn','live');
 perform public.record_ai_usage_attributed(b,'gpt-x',7,1,99,'robot','gpt','DROP TABLE','sandbox');
 perform public.record_ai_usage(b,'gpt-x',3,2,0);
 perform public.record_ai_usage_attributed(o,'gpt-x',1,1,0,'customer','customer','customer.reply','isolated');

 select * into d from public.ai_usage_daily where business_id=b and model='gpt-x';
 if (d.calls,d.input_tokens,d.output_tokens,d.cached_tokens)<>(4,160,18,47) then raise exception 'daily totals %', d; end if;
 select count(*) n, sum(calls) c, sum(input_tokens) i, sum(output_tokens) o, sum(cached_tokens) k into a from public.ai_usage_attributed where business_id=b;
 if (a.n,a.c,a.i,a.o,a.k)<>(2::bigint,3::bigint,157::numeric,16::numeric,47::numeric) then raise exception 'attributed %', a; end if;
 -- Cached never above input; bad labels become unknown/none, the totals still counted.
 if not exists(select 1 from public.ai_usage_attributed where business_id=b and agent='unknown' and role='none' and workload='unknown' and execution='unknown' and cached_tokens=7)
  then raise exception 'bad labels not made unknown'; end if;
 -- Reconciliation: what the totals count beyond the attributed rows is exactly the old-function call.
 if (select (calls,input_tokens,output_tokens) from public.ai_usage_unattributed where business_id=b and model='gpt-x')<>(1::bigint,3::bigint,2::bigint)
  then raise exception 'unattributed wrong'; end if;
 if (select calls from public.ai_usage_unattributed where business_id=o)<>0 then raise exception 'other business wrong'; end if;
 raise notice 'PASS totals = attributed + unattributed; bad labels counted as unknown; old function still counts';

 -- Grants: only the service role writes; nobody else may call either function or read the view.
 if has_function_privilege('anon','public.record_ai_usage_attributed(uuid,text,bigint,bigint,bigint,text,text,text,text)','execute')
  or has_function_privilege('authenticated','public.record_ai_usage_attributed(uuid,text,bigint,bigint,bigint,text,text,text,text)','execute')
  or not has_function_privilege('service_role','public.record_ai_usage_attributed(uuid,text,bigint,bigint,bigint,text,text,text,text)','execute')
  then raise exception 'function grants'; end if;
 if has_table_privilege('authenticated','public.ai_usage_attributed','insert') or has_table_privilege('anon','public.ai_usage_attributed','select')
  or has_table_privilege('authenticated','public.ai_usage_unattributed','select') then raise exception 'table grants'; end if;
 if not (select relrowsecurity from pg_class where oid='public.ai_usage_attributed'::regclass) then raise exception 'rls off'; end if;
 raise notice 'PASS grants and row level security';

 -- Deleting a business removes its attributed rows with its totals.
 delete from public.businesses where id=o;
 if exists(select 1 from public.ai_usage_attributed where business_id=o) then raise exception 'cascade'; end if;
 raise notice 'PASS business deletion removes its rows';
end $$;
rollback;
