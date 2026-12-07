-- Phase 2B: the 2A reading ("Kupto rastin") made by the server, before the owner opens the item, for the detector
-- kinds a platform admin switched on for the business (off by default, and only where 2A itself is on).
-- - businesses.attention_auto_reading: the kinds read automatically; changed only through set_attention_auto_reading.
-- - business_attention_understandings: an automatic reading has no user (origin 'automatic'); an owner's has one.
-- - business_attention_reading_claims: one claim per (business, item, fingerprint, newest message, contract, prompt),
--   so the same situation is read at most once, by one worker at a time, with at most two attempts.
-- Nothing here notifies anyone or executes anything. Not applied to production without approval.

alter table public.businesses add column if not exists attention_auto_reading text[] not null default '{}';
alter table public.businesses drop constraint if exists attention_auto_reading_kinds;
alter table public.businesses add constraint attention_auto_reading_kinds check (array_position(attention_auto_reading, null) is null
  and attention_auto_reading <@ array['waiting_lead','unanswered_customer','stalled_order'] and cardinality(attention_auto_reading) <= 3);

create or replace function public.guard_attention_auto_reading() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon', 'service_role')
     and (case when tg_op = 'INSERT' then cardinality(new.attention_auto_reading) > 0 else new.attention_auto_reading is distinct from old.attention_auto_reading end)
  then raise exception 'attention_auto_reading_requires_admin_rpc'; end if;
  return new;
end $$;
drop trigger if exists attention_auto_reading_guard on public.businesses;
create trigger attention_auto_reading_guard before insert or update of attention_auto_reading on public.businesses
  for each row execute function public.guard_attention_auto_reading();

create or replace function public.set_attention_auto_reading(p_business uuid, p_user uuid, p_kinds text[])
returns text[] language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare selected text[]; previous text[];
begin
  perform 1 from public.platform_admins where user_id = p_user for key share;
  if not found then raise exception 'unauthorized'; end if;
  if p_kinds is null or array_position(p_kinds, null) is not null or not p_kinds <@ array['waiting_lead','unanswered_customer','stalled_order']
  then raise exception 'invalid_kinds'; end if;
  select array(select distinct k from unnest(p_kinds) k order by k) into selected;
  select attention_auto_reading into previous from public.businesses where id = p_business for update;
  if not found then raise exception 'unknown_business'; end if;
  if previous is distinct from selected then
    update public.businesses set attention_auto_reading = selected where id = p_business;
    insert into public.capability_events(business_id, agent, capability, point, outcome, reason, ref, mode)
      values (p_business, 'system', 'system.attention_auto_reading', 'configured', 'success', coalesce(array_to_string(selected, ','), ''), p_user::text, 'live');
  end if;
  return selected;
end $$;
revoke all on function public.set_attention_auto_reading(uuid, uuid, text[]), public.guard_attention_auto_reading() from public, anon, authenticated;
grant execute on function public.set_attention_auto_reading(uuid, uuid, text[]) to service_role;

-- An automatic reading belongs to the business, not to a person.
alter table public.business_attention_understandings alter column user_id drop not null;
alter table public.business_attention_understandings add column if not exists origin text not null default 'owner';
alter table public.business_attention_understandings drop constraint if exists business_attention_understandings_origin;
alter table public.business_attention_understandings add constraint business_attention_understandings_origin
  check (origin in ('owner', 'automatic') and (origin = 'automatic') = (user_id is null));
-- What an automatic reading was shown (conversation hash, fixed business parts, each shown record's version), so its
-- display can tell, without a model, whether it still rests on the same facts. Written only by automatic readings.
alter table public.business_attention_understandings add column if not exists context_scope jsonb;
alter table public.business_attention_understandings drop constraint if exists business_attention_understandings_scope;
alter table public.business_attention_understandings add constraint business_attention_understandings_scope
  check (context_scope is null or (jsonb_typeof(context_scope) = 'object' and pg_column_size(context_scope) <= 16384));
create index if not exists business_attention_understandings_automatic
  on public.business_attention_understandings(business_id, source_id, created_at desc) where origin = 'automatic';

create table if not exists public.business_attention_reading_claims (
  business_id uuid not null references public.businesses(id) on delete cascade,
  source_id text not null check (source_id ~ '^(lead|unanswered|order):[0-9a-f-]{36}$'),
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{32}$'),
  based_on uuid not null,
  contract text not null check (length(contract) between 1 and 60),
  prompt_hash text not null check (prompt_hash ~ '^[0-9a-f]{64}$'),
  attempts smallint not null default 1 check (attempts between 1 and 2),
  leased_until timestamptz not null,
  done boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (business_id, source_id, fingerprint, based_on, contract, prompt_hash)
);
create index if not exists business_attention_reading_claims_day on public.business_attention_reading_claims(business_id, created_at);
alter table public.business_attention_reading_claims enable row level security;
revoke all on public.business_attention_reading_claims from anon, authenticated;
grant all on public.business_attention_reading_claims to service_role;

-- True when this worker may read the situation now: never read before, or an earlier attempt failed in a way worth
-- one retry and its lease ran out; and the business has room left today. Done claims are final. Every attempt (first
-- or retry) counts toward p_daily_limit for the UTC day the claim was made, checked under a per-business lock, so
-- overlapping runs (the hourly pg_cron call and the daily Vercel one) can never read more than the limit together.
drop function if exists public.claim_attention_reading(uuid, text, text, uuid, text, text, integer);
create or replace function public.claim_attention_reading(p_business uuid, p_source text, p_fingerprint text, p_based_on uuid,
  p_contract text, p_prompt_hash text, p_lease_seconds integer default 600, p_daily_limit integer default 5)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare claimed boolean; used bigint;
begin
  if p_lease_seconds is null or p_lease_seconds not between 30 and 3600 then raise exception 'invalid_lease'; end if;
  if p_daily_limit is null or p_daily_limit not between 1 and 50 then raise exception 'invalid_daily_limit'; end if;
  perform pg_advisory_xact_lock(hashtextextended('attention_auto_reading:' || p_business::text, 0));
  select coalesce(sum(attempts), 0) into used from public.business_attention_reading_claims
    where business_id = p_business and created_at >= (date_trunc('day', clock_timestamp() at time zone 'UTC') at time zone 'UTC');
  if used >= p_daily_limit then return false; end if;
  insert into public.business_attention_reading_claims(business_id, source_id, fingerprint, based_on, contract, prompt_hash, leased_until)
    values (p_business, p_source, p_fingerprint, p_based_on, p_contract, p_prompt_hash, clock_timestamp() + make_interval(secs => p_lease_seconds))
  on conflict (business_id, source_id, fingerprint, based_on, contract, prompt_hash) do update
    set attempts = business_attention_reading_claims.attempts + 1, leased_until = clock_timestamp() + make_interval(secs => p_lease_seconds)
    where not business_attention_reading_claims.done and business_attention_reading_claims.attempts < 2
      and business_attention_reading_claims.leased_until < clock_timestamp()
  returning true into claimed;
  return coalesce(claimed, false);
end $$;

-- p_final: the outcome stands (a reading, or a failure a retry cannot change); otherwise the lease ends now.
create or replace function public.finish_attention_reading(p_business uuid, p_source text, p_fingerprint text, p_based_on uuid,
  p_contract text, p_prompt_hash text, p_final boolean)
returns void language sql security definer set search_path = pg_catalog, pg_temp as $$
  update public.business_attention_reading_claims
    set done = p_final, leased_until = case when p_final then leased_until else clock_timestamp() end
    where business_id = p_business and source_id = p_source and fingerprint = p_fingerprint and based_on = p_based_on
      and contract = p_contract and prompt_hash = p_prompt_hash;
$$;
revoke all on function public.claim_attention_reading(uuid, text, text, uuid, text, text, integer, integer),
  public.finish_attention_reading(uuid, text, text, uuid, text, text, boolean) from public, anon, authenticated;
grant execute on function public.claim_attention_reading(uuid, text, text, uuid, text, text, integer, integer),
  public.finish_attention_reading(uuid, text, text, uuid, text, text, boolean) to service_role;
