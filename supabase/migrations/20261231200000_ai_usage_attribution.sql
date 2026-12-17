-- Usage attribution (E1): who and what each OpenAI request served, beside the existing per-day totals.
--
-- ai_usage_daily (business, day, model) is unchanged: its key, its rows, record_ai_usage and every reader (platform
-- usage, budgets, ai_usage_month) stay as they are. A new table holds the same counts split by
--   agent      customer | assistant | system | unknown  (from the capability registry, never from the model role)
--   role       customer | assistant | utility | none    (the model group the request asked for; utility serves both agents)
--   workload   a capability code (customer.reply, assistant.planning, …) or unknown
--   execution  live | isolated | unknown                (Chat Lab, agent tests and reply suggestions are isolated)
-- record_ai_usage_attributed adds to both tables in one statement, so from the day it is used the attributed rows of a
-- (business, day, model) add up to that day's increment in ai_usage_daily. Rows from before have no attribution and are
-- reported as unattributed (ai_usage_unattributed), never guessed.
--
-- A label the table cannot hold becomes 'unknown' instead of failing: attribution can never stop the totals from being
-- counted.
--
-- Deploy: the code calls record_ai_usage_attributed and falls back to record_ai_usage while this function does not
-- exist, so the order of migration and deploy does not lose usage. Old instances keep calling record_ai_usage.
-- Rollback: revert the code (it calls record_ai_usage again); then
--   drop view public.ai_usage_unattributed; drop function public.record_ai_usage_attributed(uuid,text,bigint,bigint,bigint,text,text,text,text);
--   drop table public.ai_usage_attributed;
-- ai_usage_daily is never written differently, so nothing in it needs restoring.
begin;

create table if not exists public.ai_usage_attributed (
  business_id uuid not null references public.businesses(id) on delete cascade,
  day date not null,
  model text not null,
  agent text not null check (agent in ('customer', 'assistant', 'system', 'unknown')),
  role text not null check (role in ('customer', 'assistant', 'utility', 'none')),
  workload text not null check (workload ~ '^[a-z][a-z0-9_.]{0,63}$'),
  execution text not null check (execution in ('live', 'isolated', 'unknown')),
  calls integer not null default 0 check (calls >= 0),
  input_tokens bigint not null default 0 check (input_tokens >= 0),
  cached_tokens bigint not null default 0 check (cached_tokens >= 0),
  output_tokens bigint not null default 0 check (output_tokens >= 0),
  updated_at timestamptz not null default now(),
  primary key (business_id, day, model, agent, role, workload, execution)
);

alter table public.ai_usage_attributed enable row level security;
revoke all on table public.ai_usage_attributed from public, anon, authenticated;
grant select on table public.ai_usage_attributed to authenticated;
grant all on table public.ai_usage_attributed to service_role;

drop policy if exists ai_usage_attributed_owner_read on public.ai_usage_attributed;
create policy ai_usage_attributed_owner_read on public.ai_usage_attributed
  for select to authenticated
  using (
    public.is_platform_admin()
    or exists (
      select 1 from public.business_users
      where business_id = ai_usage_attributed.business_id
        and user_id = auth.uid()
        and role = 'owner'
    )
  );

create or replace function public.record_ai_usage_attributed(
  p_business uuid,
  p_model text,
  p_input bigint,
  p_output bigint,
  p_cached bigint default 0,
  p_agent text default null,
  p_role text default null,
  p_workload text default null,
  p_execution text default null
) returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  with v as (
    select
      (now() at time zone 'Europe/Tirane')::date as day,
      left(coalesce(nullif(p_model, ''), 'unknown'), 120) as model,
      greatest(coalesce(p_input, 0), 0) as input,
      greatest(coalesce(p_output, 0), 0) as output,
      least(greatest(coalesce(p_cached, 0), 0), greatest(coalesce(p_input, 0), 0)) as cached,
      case when p_agent in ('customer', 'assistant', 'system') then p_agent else 'unknown' end as agent,
      case when p_role in ('customer', 'assistant', 'utility') then p_role else 'none' end as role,
      case when p_workload ~ '^[a-z][a-z0-9_.]{0,63}$' then p_workload else 'unknown' end as workload,
      case when p_execution in ('live', 'isolated') then p_execution else 'unknown' end as execution
  ),
  daily as (
    insert into public.ai_usage_daily as usage (business_id, day, model, calls, input_tokens, output_tokens, cached_tokens)
    select p_business, v.day, v.model, 1, v.input, v.output, v.cached from v
    on conflict (business_id, day, model) do update set
      calls = usage.calls + 1,
      input_tokens = usage.input_tokens + excluded.input_tokens,
      output_tokens = usage.output_tokens + excluded.output_tokens,
      cached_tokens = usage.cached_tokens + excluded.cached_tokens,
      updated_at = now()
    returning 1
  )
  insert into public.ai_usage_attributed as a (business_id, day, model, agent, role, workload, execution, calls, input_tokens, cached_tokens, output_tokens)
  select p_business, v.day, v.model, v.agent, v.role, v.workload, v.execution, 1, v.input, v.cached, v.output from v, daily
  on conflict (business_id, day, model, agent, role, workload, execution) do update set
    calls = a.calls + 1,
    input_tokens = a.input_tokens + excluded.input_tokens,
    cached_tokens = a.cached_tokens + excluded.cached_tokens,
    output_tokens = a.output_tokens + excluded.output_tokens,
    updated_at = now();
$$;

revoke all on function public.record_ai_usage_attributed(uuid, text, bigint, bigint, bigint, text, text, text, text) from public, anon, authenticated;
grant execute on function public.record_ai_usage_attributed(uuid, text, bigint, bigint, bigint, text, text, text, text) to service_role;

-- Reconciliation: per business, day and model, what the totals count beyond the attributed rows (everything before
-- attribution began, and calls that still go through record_ai_usage). Never negative unless attribution double counts.
create or replace view public.ai_usage_unattributed with (security_invoker = true) as
  select d.business_id, d.day, d.model,
    d.calls - coalesce(a.calls, 0) as calls,
    d.input_tokens - coalesce(a.input_tokens, 0) as input_tokens,
    d.cached_tokens - coalesce(a.cached_tokens, 0) as cached_tokens,
    d.output_tokens - coalesce(a.output_tokens, 0) as output_tokens
  from public.ai_usage_daily d
  left join (
    select business_id, day, model, sum(calls)::bigint as calls, sum(input_tokens)::bigint as input_tokens,
      sum(cached_tokens)::bigint as cached_tokens, sum(output_tokens)::bigint as output_tokens
    from public.ai_usage_attributed group by business_id, day, model
  ) a using (business_id, day, model);

revoke all on public.ai_usage_unattributed from public, anon, authenticated;
grant select on public.ai_usage_unattributed to service_role;

notify pgrst, 'reload schema';

commit;
