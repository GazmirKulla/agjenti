-- Per-business model budgets: a call reserves its estimated cost before it is sent, and settles to the measured
-- cost after (or is released when nothing was sent). Same shape as message_allowance_reservations: reserve under a
-- lock, close once, expire without losing the charge. Amounts are micro-USD per Europe/Tirane day and scope
-- (one scope per capability, e.g. attention.understand). Evaluation runs keep their own run budget (AIB) and never
-- reserve here.
-- Not applied to production without approval.

create table if not exists public.ai_budget_overrides (
  business_id uuid not null references public.businesses(id) on delete cascade,
  scope text not null check (scope ~ '^[a-z][a-z0-9_.]{2,60}$'),
  daily_microusd bigint not null check (daily_microusd >= 0),
  updated_at timestamptz not null default now(),
  primary key (business_id, scope)
);

create table if not exists public.ai_budget_reservations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  scope text not null check (scope ~ '^[a-z][a-z0-9_.]{2,60}$'),
  day date not null,
  estimate_microusd bigint not null check (estimate_microusd > 0),
  actual_microusd bigint check (actual_microusd >= 0),
  -- reserved: the call may be in flight; expired: never closed in time, still charged at its estimate (a timed-out
  -- request may have been billed); settled: charged at the measured cost; released: nothing was sent.
  status text not null default 'reserved' check (status in ('reserved', 'expired', 'settled', 'released')),
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  closed_at timestamptz
);
create index if not exists ai_budget_reservations_day on public.ai_budget_reservations(business_id, scope, day);

alter table public.ai_budget_overrides enable row level security;
alter table public.ai_budget_reservations enable row level security;
revoke all on public.ai_budget_overrides, public.ai_budget_reservations from anon, authenticated;
grant all on public.ai_budget_overrides, public.ai_budget_reservations to service_role;

-- What a day already holds: settled at their cost, open and expired at their estimate, released at nothing.
create or replace function public.ai_budget_spent(p_business uuid, p_scope text, p_day date)
returns bigint language sql stable security definer set search_path = public as $$
  select coalesce(sum(case status when 'settled' then actual_microusd when 'released' then 0 else estimate_microusd end), 0)::bigint
  from public.ai_budget_reservations where business_id = p_business and scope = p_scope and day = p_day
$$;

create or replace function public.reserve_ai_budget(p_business uuid, p_scope text, p_estimate bigint, p_default_limit bigint, p_ttl_seconds integer default 120)
returns jsonb language plpgsql security definer set search_path = public as $$
declare
  v_day date := (now() at time zone 'Europe/Tirane')::date;
  v_limit bigint; v_spent bigint; v_id uuid;
begin
  if p_business is null or p_scope is null or p_scope !~ '^[a-z][a-z0-9_.]{2,60}$' or p_estimate is null or p_estimate <= 0
     or p_default_limit is null or p_default_limit < 0 or p_ttl_seconds is null or p_ttl_seconds not between 5 and 900 then
    raise exception 'ai_budget_invalid';
  end if;
  if not exists (select 1 from public.businesses where id = p_business) then raise exception 'ai_budget_unknown_business'; end if;
  -- One reservation at a time per business and scope: concurrent requests see each other's holds.
  perform pg_advisory_xact_lock(hashtextextended('ai_budget:' || p_business::text || ':' || p_scope, 0));
  update public.ai_budget_reservations set status = 'expired', closed_at = now()
    where business_id = p_business and scope = p_scope and status = 'reserved' and expires_at < now();
  select coalesce((select daily_microusd from public.ai_budget_overrides where business_id = p_business and scope = p_scope), p_default_limit) into v_limit;
  v_spent := public.ai_budget_spent(p_business, p_scope, v_day);
  if v_spent + p_estimate > v_limit then
    return jsonb_build_object('ok', false, 'reason', 'exhausted', 'limit', v_limit, 'spent', v_spent);
  end if;
  insert into public.ai_budget_reservations(business_id, scope, day, estimate_microusd, expires_at)
    values (p_business, p_scope, v_day, p_estimate, now() + make_interval(secs => p_ttl_seconds)) returning id into v_id;
  return jsonb_build_object('ok', true, 'reservation', v_id, 'limit', v_limit, 'spent', v_spent + p_estimate);
end $$;

-- Closes a reservation at the measured cost; a late settle of an expired reservation still corrects it. Once only.
create or replace function public.settle_ai_budget(p_reservation uuid, p_business uuid, p_actual bigint)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  if p_actual is null or p_actual < 0 then raise exception 'ai_budget_invalid'; end if;
  update public.ai_budget_reservations set status = 'settled', actual_microusd = p_actual, closed_at = now()
    where id = p_reservation and business_id = p_business and status in ('reserved', 'expired');
  return found;
end $$;

-- Nothing was sent (no key, refused before the request): the hold is returned.
create or replace function public.release_ai_budget(p_reservation uuid, p_business uuid)
returns boolean language plpgsql security definer set search_path = public as $$
begin
  update public.ai_budget_reservations set status = 'released', closed_at = now()
    where id = p_reservation and business_id = p_business and status in ('reserved', 'expired');
  return found;
end $$;

revoke all on function public.ai_budget_spent(uuid, text, date), public.reserve_ai_budget(uuid, text, bigint, bigint, integer),
  public.settle_ai_budget(uuid, uuid, bigint), public.release_ai_budget(uuid, uuid) from public, anon, authenticated;
grant execute on function public.ai_budget_spent(uuid, text, date), public.reserve_ai_budget(uuid, text, bigint, bigint, integer),
  public.settle_ai_budget(uuid, uuid, bigint), public.release_ai_budget(uuid, uuid) to service_role;
