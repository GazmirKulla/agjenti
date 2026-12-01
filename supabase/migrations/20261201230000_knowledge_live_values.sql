-- Live sources, step 2: each read keeps the value the owner described, verified on the page, for customer replies.
--
-- * knowledge_live_reads.value / evidence / source_date: the value, the passage it was found in (the value is inside
--   it) and the date the page gives it. Kept only after the server found the passage in the page; customer replies
--   read only these, never the page text.
-- * record_live_source_read: replaced with the value parameters. A read without a verified value (page unreadable,
--   value not found or not verified) is a failure and keeps the last good text and value.
--
-- Deploy: apply before the release that reads values (it changes the function's signature; the release before it
-- calls the old one). Rollback: drop the three columns and recreate record_live_source_read from 20261201210000.
begin;

alter table public.knowledge_live_reads
 add column value text check (value is null or length(value) between 1 and 200),
 add column evidence text check (evidence is null or length(evidence) between 1 and 300),
 add column source_date text check (source_date is null or length(source_date)<=80);

drop function public.record_live_source_read(uuid,uuid,text,boolean,text,text);
create function public.record_live_source_read(p_entry uuid, p_token uuid, p_url text, p_ok boolean, p_content text,
  p_value text, p_evidence text, p_date text, p_error text)
returns void language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 if p_ok and (p_content is null or length(p_content) not between 1 and 200000 or p_value is null or p_evidence is null
  or position(p_value in p_evidence)=0) then raise exception 'invalid_live_read'; end if;
 update public.knowledge_live_reads set
  status=case when p_ok then 'ok' else 'failed' end,
  content=case when p_ok then p_content else content end,
  content_digest=case when p_ok then md5(p_content) else content_digest end,
  value=case when p_ok then p_value else value end,
  evidence=case when p_ok then p_evidence else evidence end,
  source_date=case when p_ok then nullif(btrim(p_date),'') else source_date end,
  read_at=case when p_ok then clock_timestamp() else read_at end,
  error_code=case when p_ok then null else left(coalesce(p_error,'unknown'),80) end,
  failures=case when p_ok then 0 else failures+1 end,
  lease_token=null, leased_until=null
 where knowledge_entry_id=p_entry and lease_token=p_token and url=p_url;
 if not found then raise exception 'live_read_lease_lost'; end if;
end $$;
revoke all on function public.record_live_source_read(uuid,uuid,text,boolean,text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.record_live_source_read(uuid,uuid,text,boolean,text,text,text,text,text) to service_role;

-- Reads stored before values existed are read again on the next claim (they have no value to give).
update public.knowledge_live_reads set read_at='epoch' where status='ok' and value is null;

-- A pure check, but only the server uses it.
revoke all on function public.valid_live_source(jsonb) from public,anon,authenticated;

notify pgrst, 'reload schema';
commit;
