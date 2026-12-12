-- Testing a business's agent from the Intelligence Lab (Platform Admin → Testimi i bizneseve).
-- * agent_test_snapshots: a sanitised copy of one business's configuration. A person reads and approves exactly that
--   content (its hash) before it may be used. No customers, conversations, orders or credentials are ever in it.
-- * agent_test_runs: a test asked for from the Lab. It is executed outside production, by a separate runner that
--   claims it, with its own database and test key; only its results come back here.
-- * agent_test_results: one conversation of a run, between an invented customer and the agent.
-- Platform data, not tenant data: only the service role reaches it, after the platform-admin check in the server.
-- A paid run up to 1 USD, within 5 USD a day for the platform, starts on the asking admin's own decision (the owner's
-- choice, 12 December 2026). Above that another admin approves it, as for benchmark_run_requests, which is unchanged.

create table public.agent_test_snapshots (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete cascade,
 content_hash text not null check (content_hash ~ '^[0-9a-f]{64}$'),
 content jsonb not null check (jsonb_typeof(content) = 'object'),
 created_by uuid references auth.users(id) on delete set null,
 created_at timestamptz not null default now(),
 approved_by uuid references auth.users(id) on delete set null,
 approved_at timestamptz,
 unique (business_id, content_hash)
);

create table public.agent_test_runs (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete cascade,
 snapshot_id uuid not null references public.agent_test_snapshots(id) on delete cascade,
 requested_by uuid references auth.users(id) on delete set null,
 approved_by uuid references auth.users(id) on delete set null,
 scenario_ids text[] not null check (cardinality(scenario_ids) between 1 and 30),
 max_cost_usd numeric(6,2) not null check (max_cost_usd > 0 and max_cost_usd <= 5),
 status text not null check (status in ('awaiting_approval','queued','running','completed','failed','cancelled')),
 cancel_requested boolean not null default false,
 -- Null while unknown: the whole limit then counts as spent.
 cost_usd numeric(12,6) check (cost_usd is null or cost_usd >= 0),
 error_code text check (error_code is null or char_length(error_code) <= 80),
 runner_commit text check (runner_commit is null or char_length(runner_commit) <= 60),
 lease_token uuid,
 lease_until timestamptz,
 created_at timestamptz not null default now(),
 started_at timestamptz,
 finished_at timestamptz,
 check (approved_by is null or approved_by is distinct from requested_by)
);
create index agent_test_runs_business on public.agent_test_runs (business_id, created_at desc);
create index agent_test_runs_open on public.agent_test_runs (created_at) where status in ('awaiting_approval','queued','running');

create table public.agent_test_results (
 run_id uuid not null references public.agent_test_runs(id) on delete cascade,
 scenario_id text not null check (char_length(scenario_id) <= 80),
 position integer not null check (position between 0 and 29),
 action_outcome text not null check (action_outcome in ('passed','failed','not_judged')),
 conversation_outcome text not null check (conversation_outcome in ('passed','failed','needs_person','not_judged')),
 cost_usd numeric(12,6) not null default 0 check (cost_usd >= 0),
 detail jsonb not null check (jsonb_typeof(detail) = 'object'),
 created_at timestamptz not null default now(),
 primary key (run_id, scenario_id)
);

-- When the runner last asked for work, so the Lab can say that nothing will start while it is off.
create table public.agent_test_runner (
 singleton boolean primary key default true check (singleton),
 seen_at timestamptz not null
);

alter table public.agent_test_snapshots enable row level security;
alter table public.agent_test_runs enable row level security;
alter table public.agent_test_results enable row level security;
alter table public.agent_test_runner enable row level security;
revoke all on public.agent_test_snapshots, public.agent_test_runs, public.agent_test_results, public.agent_test_runner from public, anon, authenticated;
grant all on public.agent_test_snapshots, public.agent_test_runs, public.agent_test_results, public.agent_test_runner to service_role;

-- One business's configuration at one moment. The caller names the tables (src/lib/agent-testing/snapshot.ts decides
-- them and sanitises the rows); the function cannot write and reads with the caller's own rights.
create function public.agent_test_configuration(p_business uuid, p_tables text[], p_counted text[]) returns jsonb
language plpgsql stable security invoker set search_path = public, pg_temp as $$
declare v_table text; v_rows jsonb; v_count bigint; v_all jsonb := '{}'; v_counts jsonb := '{}';
begin
 foreach v_table in array p_tables loop
  execute format('select coalesce(jsonb_agg(to_jsonb(t)), ''[]'') from public.%I t where %I = $1', v_table, case when v_table = 'businesses' then 'id' else 'business_id' end) into v_rows using p_business;
  v_all := v_all || jsonb_build_object(v_table, v_rows);
 end loop;
 foreach v_table in array p_counted loop
  execute format('select count(*) from public.%I where business_id = $1', v_table) into v_count using p_business;
  v_counts := v_counts || jsonb_build_object(v_table, v_count);
 end loop;
 return jsonb_build_object('rows', v_all, 'notCopied', v_counts,
  'columns', (select coalesce(jsonb_object_agg(x.relname, x.names), '{}') from (select c.relname, jsonb_agg(a.attname) as names from pg_class c join pg_attribute a on a.attrelid = c.oid
    where c.relnamespace = 'public'::regnamespace and c.relname = any(p_tables) and a.attnum > 0 and not a.attisdropped group by c.relname) x),
  'businessTables', (select coalesce(jsonb_agg(distinct c.relname), '[]') from pg_class c join pg_attribute a on a.attrelid = c.oid
    where c.relnamespace = 'public'::regnamespace and c.relkind in ('r','p') and a.attname = 'business_id' and not a.attisdropped));
end $$;

create function public.request_agent_test(p_user uuid, p_snapshot uuid, p_scenarios text[], p_max_cost numeric) returns public.agent_test_runs
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_snapshot agent_test_snapshots; v_spent numeric; v_run agent_test_runs;
begin
 if not exists (select 1 from platform_admins where user_id = p_user) then raise exception 'agent_test_forbidden'; end if;
 select * into v_snapshot from agent_test_snapshots where id = p_snapshot;
 if not found or v_snapshot.approved_at is null then raise exception 'agent_test_snapshot_not_approved'; end if;
 -- One at a time: two requests must not both fit into the same remaining amount.
 perform pg_advisory_xact_lock(hashtext('agent_test_budget'));
 if exists (select 1 from agent_test_runs where business_id = v_snapshot.business_id and status in ('awaiting_approval','queued','running')) then raise exception 'agent_test_already_open'; end if;
 select coalesce(sum(case when status in ('awaiting_approval','cancelled') and started_at is null then 0 else coalesce(cost_usd, max_cost_usd) end), 0) into v_spent
  from agent_test_runs where (created_at at time zone 'Europe/Tirane')::date = (now() at time zone 'Europe/Tirane')::date;
 insert into agent_test_runs(business_id, snapshot_id, requested_by, scenario_ids, max_cost_usd, status)
  values (v_snapshot.business_id, p_snapshot, p_user, p_scenarios, p_max_cost, case when p_max_cost <= 1 and v_spent + p_max_cost <= 5 then 'queued' else 'awaiting_approval' end)
  returning * into v_run;
 return v_run;
end $$;

create function public.approve_agent_test(p_user uuid, p_run uuid) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
 if not exists (select 1 from platform_admins where user_id = p_user) then raise exception 'agent_test_forbidden'; end if;
 update agent_test_runs set status = 'queued', approved_by = p_user where id = p_run and status = 'awaiting_approval' and requested_by is distinct from p_user;
 return found;
end $$;

-- A run that has not started ends at once; a running one is stopped by its runner after the current conversation.
create function public.cancel_agent_test(p_run uuid) returns void
language sql security definer set search_path = public, pg_temp as $$
 update agent_test_runs set cancel_requested = true, status = case when status = 'running' then status else 'cancelled' end,
  finished_at = case when status = 'running' then null else now() end
 where id = p_run and status in ('awaiting_approval','queued','running');
$$;

-- The oldest waiting run, for one runner. A run whose runner disappeared is closed, never started again: it was paid for.
create function public.claim_agent_test(p_commit text) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_run agent_test_runs; v_lost jsonb;
begin
 insert into agent_test_runner(seen_at) values (now()) on conflict (singleton) do update set seen_at = excluded.seen_at;
 with lost as (update agent_test_runs set status = 'failed', error_code = 'runner_lost', finished_at = now(), lease_token = null where status = 'running' and lease_until < now() returning id, business_id)
  select coalesce(jsonb_agg(to_jsonb(lost)), '[]') into v_lost from lost;
 if not exists (select 1 from agent_test_runs where status = 'running') then
  update agent_test_runs set status = 'running', started_at = now(), runner_commit = p_commit, lease_token = gen_random_uuid(), lease_until = now() + interval '15 minutes'
   where id = (select id from agent_test_runs where status = 'queued' order by created_at for update skip locked limit 1) returning * into v_run;
 end if;
 return jsonb_build_object('lost', v_lost, 'run', case when v_run.id is null then null else jsonb_build_object('id', v_run.id, 'token', v_run.lease_token, 'scenarioIds', v_run.scenario_ids,
  'maxCostUsd', v_run.max_cost_usd, 'snapshot', (select content from agent_test_snapshots where id = v_run.snapshot_id)) end);
end $$;

-- Keeps the run with its runner, optionally with one more result, and says whether to go on.
create function public.report_agent_test(p_run uuid, p_token uuid, p_result jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_run agent_test_runs;
begin
 update agent_test_runs set lease_until = now() + interval '15 minutes' where id = p_run and status = 'running' and lease_token = p_token returning * into v_run;
 if not found then return jsonb_build_object('held', false, 'cancel', true); end if;
 update agent_test_runner set seen_at = now();
 if p_result is not null then
  if not (p_result->>'scenarioId' = any(v_run.scenario_ids)) then raise exception 'agent_test_unknown_scenario'; end if;
  insert into agent_test_results(run_id, scenario_id, position, action_outcome, conversation_outcome, cost_usd, detail)
   values (p_run, p_result->>'scenarioId', array_position(v_run.scenario_ids, p_result->>'scenarioId') - 1, p_result->>'action', p_result->>'conversation', (p_result->>'costUsd')::numeric, p_result->'detail')
   on conflict (run_id, scenario_id) do nothing;
 end if;
 return jsonb_build_object('held', true, 'cancel', v_run.cancel_requested);
end $$;

create function public.finish_agent_test(p_run uuid, p_token uuid, p_cost numeric, p_error text default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_run agent_test_runs;
begin
 update agent_test_runs set finished_at = now(), lease_token = null, cost_usd = p_cost, error_code = left(p_error, 80),
  status = case when p_error is not null then 'failed' when cancel_requested then 'cancelled' else 'completed' end
  where id = p_run and status = 'running' and lease_token = p_token returning * into v_run;
 return case when v_run.id is null then null else jsonb_build_object('businessId', v_run.business_id, 'status', v_run.status) end;
end $$;

revoke all on function public.agent_test_configuration(uuid, text[], text[]), public.request_agent_test(uuid, uuid, text[], numeric), public.approve_agent_test(uuid, uuid),
 public.cancel_agent_test(uuid), public.claim_agent_test(text), public.report_agent_test(uuid, uuid, jsonb), public.finish_agent_test(uuid, uuid, numeric, text) from public, anon, authenticated;
grant execute on function public.agent_test_configuration(uuid, text[], text[]), public.request_agent_test(uuid, uuid, text[], numeric), public.approve_agent_test(uuid, uuid),
 public.cancel_agent_test(uuid), public.claim_agent_test(text), public.report_agent_test(uuid, uuid, jsonb), public.finish_agent_test(uuid, uuid, numeric, text) to service_role;
