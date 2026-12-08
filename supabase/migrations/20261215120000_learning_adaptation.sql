-- Phase 6: learning and adaptation (docs/audits/proactive-6-learning.md). Additive: new columns default off, new tables,
-- new functions, one trigger on knowledge_requests that only touches the new table, and one widened check (a new
-- source kind for proposals). No existing row, flag or job changes.
--
-- 1. Knowledge continuation (Phase 5 §8). When a proposed action cannot be grounded because the business has not said
--    something, the Assistant asks the owner through the existing Knowledge Requests (a question in Kreu / Mëso
--    Agjentin, answered by the existing answer path). knowledge_request_continuations remembers which recommendation
--    waits on which question:
--      waiting    the question is open
--      ready      answered as business knowledge: the recommendation may be prepared again (claimable)
--      resuming   claimed by one worker, with a lease and an attempt number (the fencing token)
--      resumed    a NEW proposal was stored (result_action_id); the owner approves it as any other
--      concluded  prepared again and no proposal followed (result_code says why: no_action, unchanged, source_gone ...)
--      superseded answered only for the customers who asked (not business knowledge); cancelled: dismissed
--      failed     retries exhausted (result_code is the last cause)
--    The trigger moves waiting rows when the request closes, in the same transaction as the answer, whatever path
--    answered it. finish_action_continuation is the only way out of resuming, and "resumed" requires the stored proposal.
-- 2. Reflection. A bounded weekly job (off by default) reads the business's own experience and writes typed notes
--    (fact, observation, hypothesis, lesson, proposed_change) with evidence refs. Notes change nothing; a proposed
--    change becomes a Phase 4 proposal (source_kind 'learning') only when the owner asks, and runs only when approved.
-- 3. Switches: businesses.action_continuations and businesses.learning_reflection, off by default, changed only through
--    set_learning_feature (platform admin), like proactive_actions.
-- Rollback: drop the functions and trigger below, drop tables business_learning_notes, business_learning_runs,
-- knowledge_request_continuations, drop column business_proposed_actions.continuation_id and .learning_note_id, restore the
-- source_kind check to ('finding','reading') once no 'learning' rows exist, drop the two business columns.

alter table public.businesses add column if not exists action_continuations boolean not null default false;
alter table public.businesses add column if not exists learning_reflection boolean not null default false;

create or replace function public.guard_learning_features() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon', 'service_role') and (case when tg_op = 'INSERT'
      then new.action_continuations or new.learning_reflection
      else new.action_continuations is distinct from old.action_continuations or new.learning_reflection is distinct from old.learning_reflection end)
  then raise exception 'learning_features_require_admin_rpc'; end if;
  return new;
end $$;
drop trigger if exists learning_features_guard on public.businesses;
create trigger learning_features_guard before insert or update of action_continuations, learning_reflection on public.businesses
  for each row execute function public.guard_learning_features();

create or replace function public.set_learning_feature(p_business uuid, p_user uuid, p_feature text, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare previous boolean;
begin
  perform 1 from public.platform_admins where user_id = p_user for key share;
  if not found then raise exception 'unauthorized'; end if;
  if p_enabled is null or p_feature not in ('action_continuations', 'learning_reflection') then raise exception 'invalid_choice'; end if;
  if p_feature = 'action_continuations' then
    select action_continuations into previous from public.businesses where id = p_business for update;
  else
    select learning_reflection into previous from public.businesses where id = p_business for update;
  end if;
  if not found then raise exception 'unknown_business'; end if;
  if previous is distinct from p_enabled then
    if p_feature = 'action_continuations' then update public.businesses set action_continuations = p_enabled where id = p_business;
    else update public.businesses set learning_reflection = p_enabled where id = p_business; end if;
    insert into public.capability_events(business_id, agent, capability, point, outcome, reason, ref, mode)
      values (p_business, 'system', 'system.learning_features', 'configured', 'success',
        p_feature || ':' || case when p_enabled then 'on' else 'off' end, p_user::text, 'live');
  end if;
  return p_enabled;
end $$;
revoke all on function public.set_learning_feature(uuid, uuid, text, boolean), public.guard_learning_features() from public, anon, authenticated;
grant execute on function public.set_learning_feature(uuid, uuid, text, boolean) to service_role;

-- Proposals may now come from an accepted learning note; continuation_id / learning_note_id say where a proposal came from.
alter table public.business_proposed_actions drop constraint if exists business_proposed_actions_source_kind_check;
alter table public.business_proposed_actions add constraint business_proposed_actions_source_kind_check
  check (source_kind in ('finding', 'reading', 'learning'));
alter table public.business_proposed_actions add column if not exists continuation_id uuid;
alter table public.business_proposed_actions add column if not exists learning_note_id uuid;

-- 1. Knowledge continuation --------------------------------------------------------------------------------------------
create table if not exists public.knowledge_request_continuations (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  request_id uuid not null references public.knowledge_requests(id) on delete cascade,
  source_kind text not null check (source_kind in ('finding', 'reading')),
  source_id uuid not null,
  requested_by uuid not null,
  state text not null default 'waiting'
    check (state in ('waiting', 'ready', 'resuming', 'resumed', 'concluded', 'superseded', 'cancelled', 'failed')),
  attempts integer not null default 0 check (attempts between 0 and 20),
  next_attempt_at timestamptz,
  leased_until timestamptz,
  result_action_id uuid,
  result_code text check (result_code is null or result_code ~ '^[a-z_]{1,40}$'),
  created_at timestamptz not null default clock_timestamp(),
  updated_at timestamptz not null default clock_timestamp(),
  resolved_at timestamptz,
  check ((state = 'resumed') = (result_action_id is not null)),
  check ((state = 'resuming') = (leased_until is not null)),
  check (state not in ('concluded', 'superseded', 'cancelled', 'failed') or result_code is not null),
  check ((state in ('resumed', 'concluded', 'superseded', 'cancelled', 'failed')) = (resolved_at is not null))
);
-- One live continuation per recommendation: asking again returns the one that waits.
create unique index if not exists knowledge_request_continuations_live on public.knowledge_request_continuations(business_id, source_kind, source_id)
  where state in ('waiting', 'ready', 'resuming');
create index if not exists knowledge_request_continuations_request on public.knowledge_request_continuations(request_id) where state = 'waiting';
create index if not exists knowledge_request_continuations_due on public.knowledge_request_continuations(next_attempt_at) where state in ('ready', 'resuming');
alter table public.knowledge_request_continuations enable row level security;
-- Supabase gives service_role every privilege on a new table by default: narrowed here (writes go through functions).
revoke all on public.knowledge_request_continuations from public, anon, authenticated;
revoke all on public.knowledge_request_continuations from service_role;
grant select on public.knowledge_request_continuations to service_role;

-- The owner (through the server) asks for the missing information: a new open request, or one of the open requests the
-- server offered. The switches and the source are checked here again; one live continuation per source.
create or replace function public.ask_owner_for_action(p_business uuid, p_user uuid, p_source_kind text, p_source_id uuid, p_question text, p_request uuid)
returns jsonb language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare v_request uuid; v_id uuid; v_question text := btrim(coalesce(p_question, '')); v_created boolean := false; live record;
begin
  perform 1 from public.businesses where id = p_business and proactive_actions and action_continuations for key share;
  if not found then raise exception 'continuations_disabled'; end if;
  if p_source_kind = 'finding' then perform 1 from public.business_attention_findings where id = p_source_id and business_id = p_business;
  elsif p_source_kind = 'reading' then perform 1 from public.business_attention_understandings where id = p_source_id and business_id = p_business;
  else raise exception 'invalid_continuation'; end if;
  if not found then raise exception 'unknown_source'; end if;
  select id, request_id into live from public.knowledge_request_continuations
    where business_id = p_business and source_kind = p_source_kind and source_id = p_source_id and state in ('waiting', 'ready', 'resuming');
  if found then return jsonb_build_object('continuationId', live.id, 'requestId', live.request_id, 'created', false); end if;
  if p_request is not null then
    perform 1 from public.knowledge_requests where id = p_request and business_id = p_business and status = 'open' for update;
    if found then v_request := p_request; end if;
  end if;
  if v_request is null then
    if length(v_question) not between 1 and 500 then raise exception 'invalid_continuation'; end if;
    insert into public.knowledge_requests(business_id, question) values (p_business, v_question) returning id into v_request;
    v_created := true;
  end if;
  insert into public.knowledge_request_continuations(business_id, request_id, source_kind, source_id, requested_by)
    values (p_business, v_request, p_source_kind, p_source_id, p_user) returning id into v_id;
  return jsonb_build_object('continuationId', v_id, 'requestId', v_request, 'created', true, 'requestCreated', v_created);
end $$;
revoke all on function public.ask_owner_for_action(uuid, uuid, text, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.ask_owner_for_action(uuid, uuid, text, uuid, text, uuid) to service_role;

-- When the question closes, in the same transaction as the answer: business knowledge makes the recommendation ready to be
-- prepared again; an answer only for the customers who asked is not business knowledge; a dismissal cancels.
create or replace function public.knowledge_request_continuations_on_close() returns trigger
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare ready boolean := new.status = 'answered' and new.scope = 'business' and new.knowledge_entry_id is not null;
begin
  if old.status = 'open' and new.status <> 'open' then
    update public.knowledge_request_continuations set
      state = case when ready then 'ready' when new.status = 'answered' then 'superseded' else 'cancelled' end,
      next_attempt_at = case when ready then clock_timestamp() end,
      result_code = case when ready then null when new.status = 'answered' then 'answered_for_customers' else 'dismissed' end,
      resolved_at = case when ready then null else clock_timestamp() end,
      updated_at = clock_timestamp()
    where request_id = new.id and state = 'waiting';
  end if;
  return new;
end $$;
revoke all on function public.knowledge_request_continuations_on_close() from public, anon, authenticated;
drop trigger if exists knowledge_request_continuations_on_close on public.knowledge_requests;
create trigger knowledge_request_continuations_on_close after update of status on public.knowledge_requests
  for each row execute function public.knowledge_request_continuations_on_close();

-- Claims due continuations of one business whose switches are on. Preparing a preview needs the owner's authority, so a
-- continuation resumes in an owner's request (right after the answer, or when Aktiviteti is next opened), never in a
-- background job holding no session. A lease that ran out is claimed again (the request ended); past p_max attempts it
-- fails instead. The returned attempt number fences the finish.
create or replace function public.claim_action_continuations(p_business uuid, p_limit integer, p_lease_seconds integer, p_max integer)
returns setof public.knowledge_request_continuations language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if p_limit not between 1 and 10 or p_lease_seconds not between 30 and 3600 or p_max not between 1 and 20 then raise exception 'invalid_claim'; end if;
  update public.knowledge_request_continuations set state = 'failed', result_code = 'lease_expired', leased_until = null,
      resolved_at = clock_timestamp(), updated_at = clock_timestamp()
    where business_id = p_business and state = 'resuming' and leased_until < clock_timestamp() and attempts >= p_max;
  return query
  update public.knowledge_request_continuations c set state = 'resuming', attempts = c.attempts + 1,
      leased_until = clock_timestamp() + make_interval(secs => p_lease_seconds), updated_at = clock_timestamp()
    where c.id in (
      select k.id from public.knowledge_request_continuations k join public.businesses b on b.id = k.business_id
      where k.business_id = p_business and b.proactive_actions and b.action_continuations
        and ((k.state = 'ready' and k.next_attempt_at <= clock_timestamp()) or (k.state = 'resuming' and k.leased_until < clock_timestamp()))
      order by k.next_attempt_at nulls first limit p_limit for update of k skip locked)
  returning c.*;
end $$;
revoke all on function public.claim_action_continuations(uuid, integer, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_action_continuations(uuid, integer, integer, integer) to service_role;

-- The only way out of resuming. p_result: {"status":"resumed","actionId":uuid} | {"status":"concluded","code":text} |
-- {"status":"retry","code":text}. "resumed" requires the proposal to be stored for this continuation; a finish for an
-- attempt that is no longer the current one returns the state it found (idempotent) or 'stale'.
create or replace function public.finish_action_continuation(p_business uuid, p_id uuid, p_attempt integer, p_result jsonb, p_max integer)
returns text language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare row public.knowledge_request_continuations; v_code text := p_result->>'code'; v_action uuid;
begin
  select * into row from public.knowledge_request_continuations where id = p_id and business_id = p_business for update;
  if not found then raise exception 'unknown_continuation'; end if;
  if row.state <> 'resuming' or row.attempts <> p_attempt then
    return case when row.attempts = p_attempt then row.state else 'stale' end;
  end if;
  if p_result->>'status' = 'resumed' then
    begin v_action := (p_result->>'actionId')::uuid; exception when others then raise exception 'invalid_result'; end;
    perform 1 from public.business_proposed_actions where id = v_action and business_id = p_business and continuation_id = p_id
      and source_kind = row.source_kind and source_id = row.source_id;
    if not found then raise exception 'result_not_stored'; end if;
    update public.knowledge_request_continuations set state = 'resumed', result_action_id = v_action, result_code = 'proposed', leased_until = null,
      resolved_at = clock_timestamp(), updated_at = clock_timestamp() where id = p_id;
    return 'resumed';
  end if;
  if v_code is null or v_code !~ '^[a-z_]{1,40}$' then raise exception 'invalid_result'; end if;
  if p_result->>'status' = 'concluded' then
    update public.knowledge_request_continuations set state = 'concluded', result_code = v_code, leased_until = null,
      resolved_at = clock_timestamp(), updated_at = clock_timestamp() where id = p_id;
    return 'concluded';
  elsif p_result->>'status' = 'retry' then
    if row.attempts >= p_max then
      update public.knowledge_request_continuations set state = 'failed', result_code = v_code, leased_until = null,
        resolved_at = clock_timestamp(), updated_at = clock_timestamp() where id = p_id;
      return 'failed';
    end if;
    -- Backoff: 5, 10, 20, 40 ... minutes, at most 6 hours.
    update public.knowledge_request_continuations set state = 'ready', result_code = v_code, leased_until = null,
      next_attempt_at = clock_timestamp() + least(interval '6 hours', make_interval(mins => 5 * power(2, row.attempts - 1)::integer)),
      updated_at = clock_timestamp() where id = p_id;
    return 'ready';
  end if;
  raise exception 'invalid_result';
end $$;
revoke all on function public.finish_action_continuation(uuid, uuid, integer, jsonb, integer) from public, anon, authenticated;
grant execute on function public.finish_action_continuation(uuid, uuid, integer, jsonb, integer) to service_role;

-- 2. Reflection --------------------------------------------------------------------------------------------------------
create table if not exists public.business_learning_runs (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  week date not null,
  status text not null default 'running' check (status in ('running', 'done', 'failed', 'skipped')),
  failure text check (failure is null or failure ~ '^[a-z_]{1,40}$'),
  facts_hash text check (facts_hash is null or facts_hash ~ '^[0-9a-f]{64}$'),
  prompt_hash text check (prompt_hash is null or prompt_hash ~ '^[0-9a-f]{64}$'),
  notes integer not null default 0 check (notes between 0 and 40),
  attempts integer not null default 0 check (attempts between 0 and 10),
  leased_until timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  finished_at timestamptz,
  unique (business_id, week),
  check ((status = 'failed') = (failure is not null))
);
alter table public.business_learning_runs enable row level security;
revoke all on public.business_learning_runs from public, anon, authenticated;
revoke all on public.business_learning_runs from service_role;
grant select on public.business_learning_runs to service_role;

create table if not exists public.business_learning_notes (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  run_id uuid not null references public.business_learning_runs(id) on delete cascade,
  kind text not null check (kind in ('fact', 'observation', 'hypothesis', 'lesson', 'proposed_change')),
  statement text not null check (length(btrim(statement)) between 1 and 600),
  evidence text[] not null check (cardinality(evidence) between 1 and 12
    and array_to_string(evidence, ',') ~ '^[a-z_]{1,20}:[0-9A-Za-z_.-]{1,80}(,[a-z_]{1,20}:[0-9A-Za-z_.-]{1,80})*$'),
  uncertainty text check (uncertainty is null or length(uncertainty) <= 400),
  change jsonb check (change is null or (jsonb_typeof(change) = 'object' and pg_column_size(change) <= 16384)),
  signature text not null check (signature ~ '^[0-9a-f]{64}$'),
  state text not null default 'open' check (state in ('open', 'accepted', 'dismissed', 'superseded')),
  action_id uuid,
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default clock_timestamp(),
  check ((kind = 'proposed_change') = (change is not null)),
  check ((state in ('accepted', 'dismissed')) = (decided_by is not null and decided_at is not null)),
  check (state <> 'accepted' or action_id is not null)
);
create unique index if not exists business_learning_notes_open on public.business_learning_notes(business_id, signature) where state = 'open';
create index if not exists business_learning_notes_recent on public.business_learning_notes(business_id, created_at desc);
alter table public.business_learning_notes enable row level security;
revoke all on public.business_learning_notes from public, anon, authenticated;
revoke all on public.business_learning_notes from service_role;
grant select on public.business_learning_notes to service_role;

-- One run per business per week, for businesses with reflection on. A running claim past its lease is taken again.
create or replace function public.claim_learning_runs(p_week date, p_limit integer, p_lease_seconds integer)
returns setof public.business_learning_runs language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
begin
  if p_week is null or p_limit not between 1 and 50 or p_lease_seconds not between 60 and 3600 then raise exception 'invalid_claim'; end if;
  insert into public.business_learning_runs(business_id, week)
    select id, p_week from public.businesses where learning_reflection on conflict (business_id, week) do nothing;
  return query
  update public.business_learning_runs r set attempts = r.attempts + 1, leased_until = clock_timestamp() + make_interval(secs => p_lease_seconds)
    where r.id in (
      select x.id from public.business_learning_runs x join public.businesses b on b.id = x.business_id
      where b.learning_reflection and x.week = p_week and x.status = 'running' and x.attempts < 3
        and (x.leased_until is null or x.leased_until < clock_timestamp())
      order by x.created_at limit p_limit for update of x skip locked)
  returning r.*;
end $$;
revoke all on function public.claim_learning_runs(date, integer, integer) from public, anon, authenticated;
grant execute on function public.claim_learning_runs(date, integer, integer) to service_role;

-- Finishes a claimed run: its notes (already checked by the server) in one transaction. A note equal to an open one
-- (same signature) keeps the open one; open notes the new run did not restate are superseded.
-- p_result: {"status":"done","factsHash","promptHash","notes":[{kind,statement,evidence[],uncertainty,change,signature}]}
--         | {"status":"skipped"|"failed","code"}
create or replace function public.finish_learning_run(p_business uuid, p_run uuid, p_attempt integer, p_result jsonb)
returns text language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare run public.business_learning_runs; note jsonb; kept integer := 0; signatures text[] := '{}';
begin
  select * into run from public.business_learning_runs where id = p_run and business_id = p_business for update;
  if not found then raise exception 'unknown_run'; end if;
  if run.status <> 'running' or run.attempts <> p_attempt then return 'stale'; end if;
  if p_result->>'status' in ('skipped', 'failed') then
    if coalesce(p_result->>'code', '') !~ '^[a-z_]{1,40}$' then raise exception 'invalid_result'; end if;
    update public.business_learning_runs set status = p_result->>'status', failure = case when p_result->>'status' = 'failed' then p_result->>'code' end,
      leased_until = null, finished_at = clock_timestamp() where id = p_run;
    return p_result->>'status';
  end if;
  if p_result->>'status' <> 'done' or jsonb_typeof(p_result->'notes') <> 'array' or jsonb_array_length(p_result->'notes') > 40 then raise exception 'invalid_result'; end if;
  for note in select * from jsonb_array_elements(p_result->'notes') loop
    signatures := signatures || (note->>'signature');
    insert into public.business_learning_notes(business_id, run_id, kind, statement, evidence, uncertainty, change, signature)
      values (p_business, p_run, note->>'kind', note->>'statement', array(select jsonb_array_elements_text(note->'evidence')),
        nullif(note->>'uncertainty', ''), case when jsonb_typeof(note->'change') = 'object' then note->'change' end, note->>'signature')
      on conflict (business_id, signature) where state = 'open' do nothing;
    kept := kept + 1;
  end loop;
  update public.business_learning_notes set state = 'superseded'
    where business_id = p_business and state = 'open' and run_id <> p_run and not (signature = any(signatures));
  update public.business_learning_runs set status = 'done', facts_hash = p_result->>'factsHash', prompt_hash = p_result->>'promptHash', notes = kept,
    leased_until = null, finished_at = clock_timestamp() where id = p_run;
  return 'done';
end $$;
revoke all on function public.finish_learning_run(uuid, uuid, integer, jsonb) from public, anon, authenticated;
grant execute on function public.finish_learning_run(uuid, uuid, integer, jsonb) to service_role;

-- The owner's decision on one open note. Accepting a proposed change requires the Phase 4 proposal stored from it;
-- other kinds may only be dismissed (they change nothing).
create or replace function public.decide_learning_note(p_business uuid, p_note uuid, p_user uuid, p_decision text, p_action uuid)
returns text language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare n public.business_learning_notes;
begin
  select * into n from public.business_learning_notes where id = p_note and business_id = p_business for update;
  if not found then raise exception 'unknown_note'; end if;
  if n.state <> 'open' then return n.state; end if;
  if p_decision = 'dismiss' then
    update public.business_learning_notes set state = 'dismissed', decided_by = p_user, decided_at = clock_timestamp() where id = p_note;
    return 'dismissed';
  end if;
  if p_decision <> 'accept' or n.kind <> 'proposed_change' then raise exception 'invalid_decision'; end if;
  perform 1 from public.business_proposed_actions where id = p_action and business_id = p_business and source_kind = 'learning' and learning_note_id = p_note;
  if not found then raise exception 'result_not_stored'; end if;
  update public.business_learning_notes set state = 'accepted', action_id = p_action, decided_by = p_user, decided_at = clock_timestamp() where id = p_note;
  return 'accepted';
end $$;
revoke all on function public.decide_learning_note(uuid, uuid, uuid, text, uuid) from public, anon, authenticated;
grant execute on function public.decide_learning_note(uuid, uuid, uuid, text, uuid) to service_role;
