-- Phase 3 refinement (P3-R2), additive: 20261210120000 is applied in production and stays as it is.
-- 1. A record relation names its aspect: knowledge (does a record answer it), offering (is the requested variant
--    offered; a "not_covered" offering cites the record that lacks it), experience (what customers report against a
--    record). Existing rows with a relation are knowledge relations.
-- 2. A run stores the state of the business context it read (unavailable, empty, partial, complete) and at most one
--    consolidated note when customers asked what a business with no readable records has not written down.
-- 3. finish_attention_findings_run writes both; same signature, same grants.
alter table public.business_attention_findings add column if not exists record_aspect text
  check (record_aspect in ('knowledge', 'offering', 'experience'));
update public.business_attention_findings set record_aspect = 'knowledge' where knowledge_relation is not null and record_aspect is null;
do $$ declare c record; begin
  for c in select conname from pg_constraint where conrelid = 'public.business_attention_findings'::regclass and contype = 'c'
    and pg_get_constraintdef(oid) like '%cardinality(knowledge_refs) > 0%' loop
    execute format('alter table public.business_attention_findings drop constraint %I', c.conname);
  end loop;
end $$;
alter table public.business_attention_findings drop constraint if exists business_attention_findings_relation_refs;
alter table public.business_attention_findings add constraint business_attention_findings_relation_refs check (
  (knowledge_relation is null) = (record_aspect is null)
  and (knowledge_relation is distinct from 'not_covered' or record_aspect = 'offering' or cardinality(knowledge_refs) = 0)
  and (knowledge_relation not in ('covered', 'contradicted') or cardinality(knowledge_refs) > 0)
  and not (record_aspect = 'offering' and knowledge_relation = 'contradicted')
  and not (record_aspect = 'experience' and knowledge_relation = 'not_covered'));
alter table public.business_attention_finding_runs add column if not exists context_state text
  check (context_state in ('unavailable', 'empty', 'partial', 'complete'));
alter table public.business_attention_finding_runs add column if not exists knowledge_note jsonb
  check (knowledge_note is null or (jsonb_typeof(knowledge_note) = 'object' and pg_column_size(knowledge_note) <= 4096));

-- Ends a run and stores its findings in one transaction. p_findings: [{link (finding id or null), linked_by, level,
-- statement, consequence, because, would_contradict, test, recommendation, record_aspect, knowledge_relation, knowledge_refs,
-- context_scope, evidence, contradicting, customers, newest_support_at, verifier}]. A link must name a finding of this
-- business at the same level; a finding seen again keeps its id and first run, gains the new customers, and counts
-- the observation once per run.
create or replace function public.finish_attention_findings_run(p_business uuid, p_run uuid, p_status text, p_failure text,
  p_summary jsonb, p_findings jsonb)
returns integer language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare f jsonb; stored integer := 0; linked uuid;
begin
  if p_status not in ('findings', 'none', 'unobserved', 'failed') then raise exception 'invalid_status'; end if;
  if jsonb_typeof(coalesce(p_findings, '[]'::jsonb)) <> 'array' or jsonb_array_length(coalesce(p_findings, '[]'::jsonb)) > 30 then raise exception 'invalid_findings'; end if;
  if (p_status = 'findings') <> (jsonb_array_length(coalesce(p_findings, '[]'::jsonb)) > 0) then raise exception 'status_mismatch'; end if;
  perform pg_advisory_xact_lock(hashtextextended('attention_findings:' || p_business::text, 0));
  update public.business_attention_finding_runs set status = p_status, failure = case when p_status = 'failed' then coalesce(p_failure, 'unknown') end,
    window_from = (p_summary->>'window_from')::timestamptz, window_to = (p_summary->>'window_to')::timestamptz,
    customers = (p_summary->>'customers')::integer, conversations = (p_summary->>'conversations')::integer,
    customer_messages = (p_summary->>'customer_messages')::integer, coverage = (p_summary->>'coverage')::numeric,
    dropped = coalesce(p_summary->'dropped', '{}'::jsonb), context_state = p_summary->>'context_state',
    knowledge_note = nullif(p_summary->'knowledge_note', 'null'::jsonb), finished_at = clock_timestamp()
    where id = p_run and business_id = p_business and status = 'running';
  if not found then raise exception 'run_not_running'; end if;
  for f in select * from jsonb_array_elements(coalesce(p_findings, '[]'::jsonb)) loop
    linked := nullif(f->>'link', '')::uuid;
    if linked is not null then
      update public.business_attention_findings set last_run_id = p_run, statement = f->>'statement', consequence = f->>'consequence',
        because = f->>'because', would_contradict = f->>'would_contradict', test = f->>'test', recommendation = f->>'recommendation',
        record_aspect = f->>'record_aspect', knowledge_relation = f->>'knowledge_relation', knowledge_refs = array(select jsonb_array_elements_text(f->'knowledge_refs')),
        context_scope = nullif(f->'context_scope', 'null'::jsonb), evidence = f->'evidence', contradicting = f->'contradicting',
        customers = array(select distinct c from unnest(customers || array(select (jsonb_array_elements_text(f->'customers'))::uuid)) c order by c),
        times_observed = times_observed + case when last_run_id = p_run then 0 else 1 end,
        newest_support_at = greatest(newest_support_at, (f->>'newest_support_at')::timestamptz), verifier = f->'verifier',
        linked_by = f->>'linked_by', updated_at = clock_timestamp()
        where id = linked and business_id = p_business and level = f->>'level';
      if not found then raise exception 'invalid_link'; end if;
    else
      insert into public.business_attention_findings(business_id, first_run_id, last_run_id, level, statement, consequence, because,
        would_contradict, test, recommendation, record_aspect, knowledge_relation, knowledge_refs, context_scope, evidence, contradicting, customers,
        newest_support_at, verifier)
      values (p_business, p_run, p_run, f->>'level', f->>'statement', coalesce(f->>'consequence', 'normal'), f->>'because',
        f->>'would_contradict', f->>'test', f->>'recommendation', f->>'record_aspect', f->>'knowledge_relation',
        array(select jsonb_array_elements_text(coalesce(f->'knowledge_refs', '[]'::jsonb))), nullif(f->'context_scope', 'null'::jsonb), f->'evidence',
        coalesce(f->'contradicting', '[]'::jsonb), array(select distinct (jsonb_array_elements_text(f->'customers'))::uuid),
        (f->>'newest_support_at')::timestamptz, f->'verifier');
    end if;
    stored := stored + 1;
  end loop;
  return stored;
end $$;
revoke all on function public.claim_attention_findings_run(uuid, date, text, text, integer),
  public.finish_attention_findings_run(uuid, uuid, text, text, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.claim_attention_findings_run(uuid, date, text, text, integer),
  public.finish_attention_findings_run(uuid, uuid, text, text, jsonb, jsonb) to service_role;
