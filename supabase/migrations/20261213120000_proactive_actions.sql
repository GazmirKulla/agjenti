-- Phase 4: proactive actions (docs/audits/proactive-4-actions.md). From a grounded recommendation (a Phase 2 reading or
-- a Phase 3 finding) the owner may ask the Assistant to prepare ONE proposed action: an existing registry operation with
-- its input, prepared by the existing operation coordinator (prepareOperation) into the same preview the owner confirms
-- anywhere else. Nothing executes without the owner's approval; execution is executeOperation with its receipt
-- (business_operation_receipts) and its once-only claim. Additive: no existing table, flag or job changes.
--
-- - businesses.proactive_actions: the switch, off by default; changed only through set_proactive_actions (admin).
-- - business_proposed_actions: one row per proposed action, with its state:
--     proposed  -> prepared and shown, waiting for the owner
--     executing -> approved by the owner and claimed for execution (one claim; a second click finds it taken)
--     executed  -> the operation ran; receipt_id is the operation receipt
--     failed / uncertain -> the operation failed, or its result is not known (check before retrying)
--     rejected / expired -> the owner declined it, or nobody decided in time
--   Whether the situation then changed (the verified outcome) is read from the source's own measure, not stored here.

alter table public.businesses add column if not exists proactive_actions boolean not null default false;

create or replace function public.guard_proactive_actions() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon', 'service_role')
     and (case when tg_op = 'INSERT' then new.proactive_actions else new.proactive_actions is distinct from old.proactive_actions end)
  then raise exception 'proactive_actions_requires_admin_rpc'; end if;
  return new;
end $$;
drop trigger if exists proactive_actions_guard on public.businesses;
create trigger proactive_actions_guard before insert or update of proactive_actions on public.businesses
  for each row execute function public.guard_proactive_actions();

create or replace function public.set_proactive_actions(p_business uuid, p_user uuid, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare previous boolean;
begin
  perform 1 from public.platform_admins where user_id = p_user for key share;
  if not found then raise exception 'unauthorized'; end if;
  if p_enabled is null then raise exception 'invalid_choice'; end if;
  select proactive_actions into previous from public.businesses where id = p_business for update;
  if not found then raise exception 'unknown_business'; end if;
  if previous is distinct from p_enabled then
    update public.businesses set proactive_actions = p_enabled where id = p_business;
    insert into public.capability_events(business_id, agent, capability, point, outcome, reason, ref, mode)
      values (p_business, 'system', 'system.proactive_actions', 'configured', 'success', case when p_enabled then 'on' else 'off' end, p_user::text, 'live');
  end if;
  return p_enabled;
end $$;
revoke all on function public.set_proactive_actions(uuid, uuid, boolean), public.guard_proactive_actions() from public, anon, authenticated;
grant execute on function public.set_proactive_actions(uuid, uuid, boolean) to service_role;

create table if not exists public.business_proposed_actions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  source_kind text not null check (source_kind in ('finding', 'reading')),
  source_id uuid not null,
  requested_by uuid not null,
  operation text not null check (operation ~ '^[a-z_]+(\.[a-z_]+)+$' and length(operation) <= 60),
  input jsonb not null check (jsonb_typeof(input) = 'object' and pg_column_size(input) <= 24576),
  preview jsonb not null check (jsonb_typeof(preview) = 'object' and pg_column_size(preview) <= 32768),
  preview_hash text not null check (preview_hash ~ '^[0-9a-f]{64}$'),
  rationale text not null check (length(rationale) between 1 and 600),
  basis text[] not null check (cardinality(basis) between 1 and 10),
  prompt_hash text not null check (prompt_hash ~ '^[0-9a-f]{64}$'),
  state text not null default 'proposed' check (state in ('proposed', 'executing', 'executed', 'failed', 'uncertain', 'rejected', 'expired')),
  failure text check (failure is null or (failure ~ '^[a-z_]+$' and length(failure) <= 60)),
  receipt_id uuid,
  decided_by uuid,
  decided_at timestamptz,
  executed_at timestamptz,
  expires_at timestamptz not null,
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  check ((state = 'executed') = (receipt_id is not null and executed_at is not null)),
  check ((state in ('executing', 'executed', 'failed', 'uncertain', 'rejected')) = (decided_by is not null and decided_at is not null)),
  check ((state = 'failed') = (failure is not null))
);
-- One open proposal per source: preparing again while one waits returns that one (the server reads it first).
create unique index if not exists business_proposed_actions_open on public.business_proposed_actions(business_id, source_kind, source_id)
  where state in ('proposed', 'executing');
create index if not exists business_proposed_actions_recent on public.business_proposed_actions(business_id, created_at desc);
alter table public.business_proposed_actions enable row level security;
revoke all on public.business_proposed_actions from public, anon, authenticated;
grant select, insert, update on public.business_proposed_actions to service_role;
