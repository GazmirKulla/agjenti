-- Rollback of 20261231200000_ai_usage_attribution.sql as its header writes it: the totals are exactly as before.
-- Only in a disposable *_test database that has the migration applied; this one commits (run on a throwaway copy).
do $$ begin
 if current_database() not like '%\_test' escape '\' then raise exception 'Use a disposable *_test database'; end if;
end $$;
create temp table before as select business_id, day, model, calls, input_tokens, output_tokens, cached_tokens from public.ai_usage_daily;
begin;
drop view public.ai_usage_unattributed;
drop function public.record_ai_usage_attributed(uuid,text,bigint,bigint,bigint,text,text,text,text);
drop table public.ai_usage_attributed;
commit;
do $$ begin
 if exists(select * from before except select business_id, day, model, calls, input_tokens, output_tokens, cached_tokens from public.ai_usage_daily)
  or exists(select business_id, day, model, calls, input_tokens, output_tokens, cached_tokens from public.ai_usage_daily except select * from before)
  then raise exception 'totals changed by the rollback'; end if;
 perform public.record_ai_usage(gen_random_uuid(),'x',1,1,0);
exception when foreign_key_violation then
 raise notice 'PASS rollback: totals identical, record_ai_usage still the writer';
end $$;
