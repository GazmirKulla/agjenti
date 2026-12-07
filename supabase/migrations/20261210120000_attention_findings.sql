-- Phase 3: semantic discovery ("Zbulimet" on Aktiviteti). Once a week the server reads a business's recent customer
-- conversations and keeps what several customers say or experience, a connection between two things they report, or a
-- rare serious matter, each with the customer messages that show it (docs/audits/proactive-3-semantic-discovery.md).
-- Read-only: nothing here sends, changes or executes anything for the business. Off by default; a platform admin
-- switches it on per business. Not applied to production without approval.
--
-- - businesses.attention_findings: the switch; changed only through set_attention_findings.
-- - business_attention_finding_runs: one run per (business, week, pipeline, prompt), claimed by one worker at a time,
--   two attempts at most. A run below the window minimum is recorded as 'unobserved' (too little data), never as
--   "nothing found".
-- - business_attention_findings: a finding is a server id; a later run that finds it again (by shared customers, or by
--   the model's grouping that the server checked) updates it instead of adding a duplicate.
-- - Owner usefulness reuses business_attention_feedback (kind 'finding', source_id 'finding:<id>').

alter table public.businesses add column if not exists attention_findings boolean not null default false;

create or replace function public.guard_attention_findings() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon', 'service_role')
     and (case when tg_op = 'INSERT' then new.attention_findings else new.attention_findings is distinct from old.attention_findings end)
  then raise exception 'attention_findings_requires_admin_rpc'; end if;
  return new;
end $$;
drop trigger if exists attention_findings_guard on public.businesses;
create trigger attention_findings_guard before insert or update of attention_findings on public.businesses
  for each row execute function public.guard_attention_findings();

create or replace function public.set_attention_findings(p_business uuid, p_user uuid, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare previous boolean;
begin
  perform 1 from public.platform_admins where user_id = p_user for key share;
  if not found then raise exception 'unauthorized'; end if;
  if p_enabled is null then raise exception 'invalid_choice'; end if;
  select attention_findings into previous from public.businesses where id = p_business for update;
  if not found then raise exception 'unknown_business'; end if;
  if previous is distinct from p_enabled then
    update public.businesses set attention_findings = p_enabled where id = p_business;
    insert into public.capability_events(business_id, agent, capability, point, outcome, reason, ref, mode)
      values (p_business, 'system', 'system.attention_findings', 'configured', 'success', case when p_enabled then 'on' else 'off' end, p_user::text, 'live');
  end if;
  return p_enabled;
end $$;
revoke all on function public.set_attention_findings(uuid, uuid, boolean), public.guard_attention_findings() from public, anon, authenticated;
grant execute on function public.set_attention_findings(uuid, uuid, boolean) to service_role;

create table if not exists public.business_attention_finding_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  -- The Monday (UTC) the week's window ends on: one run per business per week, whatever hour the job runs.
  week date not null check (extract(isodow from week) = 1),
  pipeline text not null check (length(pipeline) between 1 and 60),
  prompt_hash text not null check (prompt_hash ~ '^[0-9a-f]{64}$'),
  status text not null default 'running' check (status in ('running', 'findings', 'none', 'unobserved', 'failed')),
  failure text check (failure is null or length(failure) between 1 and 60),
  window_from timestamptz,
  window_to timestamptz,
  -- Denominators over the whole window (never over what the model cited), and the share of customer messages read.
  customers integer check (customers >= 0),
  conversations integer check (conversations >= 0),
  customer_messages integer check (customer_messages >= 0),
  coverage numeric(4, 3) check (coverage between 0 and 1),
  -- What the server's checks kept from being shown, by reason code (counts only, no text).
  dropped jsonb not null default '{}'::jsonb check (jsonb_typeof(dropped) = 'object' and pg_column_size(dropped) <= 4096),
  attempts smallint not null default 1 check (attempts between 1 and 2),
  leased_until timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  unique (business_id, week, pipeline, prompt_hash),
  check ((status = 'failed') = (failure is not null)),
  check (status = 'running' or finished_at is not null)
);
create index if not exists business_attention_finding_runs_latest on public.business_attention_finding_runs(business_id, created_at desc);
alter table public.business_attention_finding_runs enable row level security;
revoke all on public.business_attention_finding_runs from anon, authenticated;
grant all on public.business_attention_finding_runs to service_role;

create table if not exists public.business_attention_findings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  first_run_id uuid not null references public.business_attention_finding_runs(id) on delete cascade,
  last_run_id uuid not null references public.business_attention_finding_runs(id) on delete cascade,
  level text not null check (level in ('pattern', 'association', 'hypothesis')),
  statement text not null check (length(statement) between 1 and 600),
  consequence text not null default 'normal' check (consequence in ('normal', 'safety')),
  because text check (length(because) <= 400),
  would_contradict text check (length(would_contradict) <= 400),
  test text check (length(test) <= 400),
  recommendation text check (length(recommendation) <= 400),
  -- How the finding stands against what the business has told its Agent, as the reading judged and the verifier
  -- confirmed; null when not checked. refs are "knowledge:<id>" / "product:<id>" / "service:<id>".
  knowledge_relation text check (knowledge_relation in ('not_covered', 'covered', 'contradicted')),
  knowledge_refs text[] not null default '{}' check (cardinality(knowledge_refs) <= 10),
  -- The version of the business records the relation rests on (shownContextVersion), so the display can tell, without
  -- a model, when the business has changed them since.
  context_scope jsonb check (context_scope is null or (jsonb_typeof(context_scope) = 'object' and pg_column_size(context_scope) <= 16384)),
  -- The latest run's evidence: [{message_id, conversation_id, customer_id, at, quote}], verified.
  evidence jsonb not null check (jsonb_typeof(evidence) = 'array' and jsonb_array_length(evidence) between 1 and 40 and pg_column_size(evidence) <= 65536),
  contradicting jsonb not null default '[]'::jsonb check (jsonb_typeof(contradicting) = 'array' and jsonb_array_length(contradicting) <= 20 and pg_column_size(contradicting) <= 32768),
  -- Every distinct supporting customer across the runs that observed it (a lower bound: who was cited, never a rate).
  customers uuid[] not null check (cardinality(customers) between 1 and 500),
  times_observed integer not null default 1 check (times_observed >= 1),
  newest_support_at timestamptz not null,
  -- The verifier's verdicts on the latest run's cited messages: {supports, contradicts, unrelated}.
  verifier jsonb not null check (jsonb_typeof(verifier) = 'object'),
  linked_by text not null default 'new' check (linked_by in ('new', 'evidence', 'meaning')),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check (level = 'hypothesis' or (because is null and would_contradict is null and test is null)),
  check (level <> 'hypothesis' or (would_contradict is not null and test is not null)),
  check (level <> 'association' or recommendation is null),
  check (consequence = 'normal' or level = 'hypothesis'),
  check ((knowledge_relation in ('covered', 'contradicted')) = (cardinality(knowledge_refs) > 0))
);
create index if not exists business_attention_findings_business on public.business_attention_findings(business_id, updated_at desc);
alter table public.business_attention_findings enable row level security;
revoke all on public.business_attention_findings from anon, authenticated;
grant all on public.business_attention_findings to service_role;

-- The run for this business and week: a new id when never run, or when the one earlier attempt ended unfinished (its
-- lease ran out) or failed in a way a retry can change; null otherwise (done, held by another worker, or out of
-- attempts). Under a per-business lock, so overlapping job calls never read the same week twice at once.
create or replace function public.claim_attention_findings_run(p_business uuid, p_week date, p_pipeline text, p_prompt_hash text,
  p_lease_seconds integer default 900)
returns uuid language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare run uuid;
begin
  if p_lease_seconds is null or p_lease_seconds not between 60 and 3600 then raise exception 'invalid_lease'; end if;
  perform 1 from public.businesses where id = p_business and attention_findings;
  if not found then return null; end if;
  perform pg_advisory_xact_lock(hashtextextended('attention_findings:' || p_business::text, 0));
  insert into public.business_attention_finding_runs(business_id, week, pipeline, prompt_hash, leased_until)
    values (p_business, p_week, p_pipeline, p_prompt_hash, clock_timestamp() + make_interval(secs => p_lease_seconds))
  on conflict (business_id, week, pipeline, prompt_hash) do update
    set attempts = business_attention_finding_runs.attempts + 1, status = 'running', failure = null, finished_at = null,
        leased_until = clock_timestamp() + make_interval(secs => p_lease_seconds)
    where business_attention_finding_runs.attempts < 2
      and ((business_attention_finding_runs.status = 'running' and business_attention_finding_runs.leased_until < clock_timestamp())
        or (business_attention_finding_runs.status = 'failed' and business_attention_finding_runs.failure in ('timeout', 'provider', 'incomplete')))
  returning id into run;
  return run;
end $$;

-- Ends a run and stores its findings in one transaction. p_findings: [{link (finding id or null), linked_by, level,
-- statement, consequence, because, would_contradict, test, recommendation, knowledge_relation, knowledge_refs,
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
    dropped = coalesce(p_summary->'dropped', '{}'::jsonb), finished_at = clock_timestamp()
    where id = p_run and business_id = p_business and status = 'running';
  if not found then raise exception 'run_not_running'; end if;
  for f in select * from jsonb_array_elements(coalesce(p_findings, '[]'::jsonb)) loop
    linked := nullif(f->>'link', '')::uuid;
    if linked is not null then
      update public.business_attention_findings set last_run_id = p_run, statement = f->>'statement', consequence = f->>'consequence',
        because = f->>'because', would_contradict = f->>'would_contradict', test = f->>'test', recommendation = f->>'recommendation',
        knowledge_relation = f->>'knowledge_relation', knowledge_refs = array(select jsonb_array_elements_text(f->'knowledge_refs')),
        context_scope = nullif(f->'context_scope', 'null'::jsonb), evidence = f->'evidence', contradicting = f->'contradicting',
        customers = array(select distinct c from unnest(customers || array(select (jsonb_array_elements_text(f->'customers'))::uuid)) c order by c),
        times_observed = times_observed + case when last_run_id = p_run then 0 else 1 end,
        newest_support_at = greatest(newest_support_at, (f->>'newest_support_at')::timestamptz), verifier = f->'verifier',
        linked_by = f->>'linked_by', updated_at = clock_timestamp()
        where id = linked and business_id = p_business and level = f->>'level';
      if not found then raise exception 'invalid_link'; end if;
    else
      insert into public.business_attention_findings(business_id, first_run_id, last_run_id, level, statement, consequence, because,
        would_contradict, test, recommendation, knowledge_relation, knowledge_refs, context_scope, evidence, contradicting, customers,
        newest_support_at, verifier)
      values (p_business, p_run, p_run, f->>'level', f->>'statement', coalesce(f->>'consequence', 'normal'), f->>'because',
        f->>'would_contradict', f->>'test', f->>'recommendation', f->>'knowledge_relation',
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
