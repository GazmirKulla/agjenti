-- Phase 2A: the owner's on-demand understanding of an attention item ("Kupto rastin").
-- A per-business switch, off by default and changed only by a platform admin through set_attention_understanding,
-- and the stored readings: the server reuses one only for the same person, item, newest message, contract, prompt and
-- context hash, for a limited time (the service decides). Failures are kept for tracking but never reused.
-- conversation_id is null for an order that has no conversation (stored as failed/no_conversation).
-- The item's own lifecycle (episodes, feedback, impressions) is unchanged and is joined by source_id + fingerprint.
-- Not applied to production without approval.

alter table public.businesses add column if not exists attention_understanding boolean not null default false;

create or replace function public.guard_attention_understanding() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon', 'service_role')
     and (case when tg_op = 'INSERT' then new.attention_understanding else new.attention_understanding is distinct from old.attention_understanding end)
  then raise exception 'attention_understanding_requires_admin_rpc'; end if;
  return new;
end $$;
drop trigger if exists attention_understanding_guard on public.businesses;
create trigger attention_understanding_guard before insert or update of attention_understanding on public.businesses
  for each row execute function public.guard_attention_understanding();

create or replace function public.set_attention_understanding(p_business uuid, p_user uuid, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  perform 1 from public.platform_admins where user_id = p_user for key share;
  if not found then raise exception 'unauthorized'; end if;
  if p_enabled is null then raise exception 'invalid_switch'; end if;
  update public.businesses set attention_understanding = p_enabled where id = p_business;
  if not found then raise exception 'unknown_business'; end if;
  return p_enabled;
end $$;
revoke all on function public.set_attention_understanding(uuid, uuid, boolean), public.guard_attention_understanding() from public, anon, authenticated;
grant execute on function public.set_attention_understanding(uuid, uuid, boolean) to service_role;

create table if not exists public.business_attention_understandings (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null,
  source_id text not null check (source_id ~ '^(lead|unanswered|order):[0-9a-f-]{36}$'),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{32}$'),
  conversation_id uuid,
  based_on uuid,
  contract text not null check (length(contract) between 1 and 60),
  prompt_hash text not null check (prompt_hash ~ '^[0-9a-f]{64}$'),
  -- What the reading depended on beyond the messages; null when it failed before the context was read.
  context_hash text check (context_hash ~ '^[0-9a-f]{64}$'),
  outcome text not null check (outcome in ('action_recommended', 'no_action_needed', 'insufficient_evidence', 'unsupported_action', 'failed')),
  action_id text check (length(action_id) <= 120),
  action_label text check (length(action_label) <= 200),
  action_href text check (length(action_href) <= 500),
  reason text check (length(reason) <= 400),
  evidence text check (length(evidence) <= 300),
  need text check (length(need) <= 300),
  missing text check (length(missing) <= 300),
  failure text check (failure ~ '^[a-z_]{2,40}$'),
  -- The business records the reason rests on, as the owner sees them: [{ref, kind, title}], at most five.
  basis jsonb not null default '[]'::jsonb check (jsonb_typeof(basis) = 'array' and jsonb_array_length(basis) <= 5 and length(basis::text) <= 2000),
  created_at timestamptz not null default now(),
  check ((outcome = 'failed') = (failure is not null)),
  check ((outcome = 'action_recommended') = (action_id is not null)),
  check (outcome = 'failed' or (context_hash is not null and conversation_id is not null))
);
create index if not exists business_attention_understandings_reuse
  on public.business_attention_understandings(business_id, user_id, source_id, context_hash, created_at desc)
  where outcome <> 'failed';
create index if not exists business_attention_understandings_recent on public.business_attention_understandings(business_id, source_id, created_at desc);

alter table public.business_attention_understandings enable row level security;
revoke all on public.business_attention_understandings from anon, authenticated;
grant all on public.business_attention_understandings to service_role;
