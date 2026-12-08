-- Phase 5: outcome history of proactive actions (docs/audits/proactive-5-outcomes.md). Additive: one table and one
-- function; no existing table, flag or job changes. The evaluation is code (src/lib/business-assistant/action-outcomes.ts)
-- over stored facts, with no model call; this table keeps what it concluded, when, and from how much observation.
--
-- - business_action_outcomes: append-only. A row is written only when an evaluation differs from the action's
--   latest one (its signature), so the history is the sequence of changes: pending -> improved -> no_change ...
-- - record_action_outcome: the only writer. Locks the action, checks it belongs to the business and was executed
--   (or is uncertain), compares the signature with the latest row and inserts. Server only.
-- Rollback: drop function public.record_action_outcome(uuid, uuid, jsonb); drop table public.business_action_outcomes.

create table if not exists public.business_action_outcomes (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  action_id uuid not null references public.business_proposed_actions(id) on delete cascade,
  evaluator text not null check (evaluator ~ '^[a-z0-9-]{1,40}$'),
  execution text not null check (execution in ('confirmed', 'uncertain', 'missing')),
  effect text not null check (effect in ('persisted', 'changed', 'removed', 'unknown', 'not_checked')),
  situation text not null check (situation in ('resolved', 'persisting', 'not_observed', 'not_observable', 'not_checked')),
  verdict text not null check (verdict in ('improved', 'no_change', 'pending', 'inconclusive', 'execution_uncertain', 'not_measurable')),
  sufficient boolean not null,
  coverage jsonb not null check (jsonb_typeof(coverage) = 'object' and pg_column_size(coverage) <= 2048),
  reasons text[] not null default '{}' check (cardinality(reasons) <= 12 and array_to_string(reasons, ',') ~ '^([a-z_]{1,40}(,[a-z_]{1,40})*)?$'),
  signature text not null check (signature ~ '^[0-9a-f]{64}$'),
  evaluated_at timestamptz not null default clock_timestamp()
);
create index if not exists business_action_outcomes_action on public.business_action_outcomes(action_id, evaluated_at desc, id desc);
create index if not exists business_action_outcomes_business on public.business_action_outcomes(business_id, evaluated_at desc);
alter table public.business_action_outcomes enable row level security;
revoke all on public.business_action_outcomes from public, anon, authenticated;
grant select on public.business_action_outcomes to service_role;

create or replace function public.record_action_outcome(p_business uuid, p_action uuid, p_outcome jsonb)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare latest text;
begin
  perform 1 from public.business_proposed_actions where id = p_action and business_id = p_business and state in ('executed', 'uncertain') for update;
  if not found then raise exception 'unknown_action'; end if;
  select signature into latest from public.business_action_outcomes where action_id = p_action order by evaluated_at desc, id desc limit 1;
  if latest is not distinct from p_outcome->>'signature' then return false; end if;
  insert into public.business_action_outcomes(business_id, action_id, evaluator, execution, effect, situation, verdict, sufficient, coverage, reasons, signature)
    values (p_business, p_action, p_outcome->>'evaluator', p_outcome->>'execution', p_outcome->>'effect', p_outcome->>'situation', p_outcome->>'verdict',
      (p_outcome->>'sufficient')::boolean, coalesce(p_outcome->'coverage', '{}'::jsonb),
      coalesce(array(select jsonb_array_elements_text(p_outcome->'reasons')), '{}'), p_outcome->>'signature');
  return true;
end $$;
revoke all on function public.record_action_outcome(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_action_outcome(uuid, uuid, jsonb) to service_role;
