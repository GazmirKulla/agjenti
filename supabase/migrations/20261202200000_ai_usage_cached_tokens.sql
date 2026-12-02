-- The part of each request's input that OpenAI read from its prompt cache (billed at a lower rate).
-- It is a part of input_tokens, never added to it. Rows before this migration keep 0.
--
-- record_ai_usage gains p_cached with a default, so code that still calls it with four arguments keeps working
-- while the deploy rolls out.
-- Rollback: drop function public.record_ai_usage(uuid, text, bigint, bigint, bigint); recreate the four-argument
-- version from 20261107130000_ai_usage.sql; alter table public.ai_usage_daily drop column cached_tokens.
begin;

alter table public.ai_usage_daily
  add column if not exists cached_tokens bigint not null default 0 check (cached_tokens >= 0);

drop function if exists public.record_ai_usage(uuid, text, bigint, bigint);

-- Days follow the businesses' local calendar so a month closes at local midnight.
create or replace function public.record_ai_usage(
  p_business uuid,
  p_model text,
  p_input bigint,
  p_output bigint,
  p_cached bigint default 0
) returns void
language sql
security definer
set search_path = public, pg_temp
as $$
  insert into public.ai_usage_daily as usage (business_id, day, model, calls, input_tokens, output_tokens, cached_tokens)
  values (
    p_business,
    (now() at time zone 'Europe/Tirane')::date,
    left(coalesce(nullif(p_model, ''), 'unknown'), 120),
    1,
    greatest(coalesce(p_input, 0), 0),
    greatest(coalesce(p_output, 0), 0),
    least(greatest(coalesce(p_cached, 0), 0), greatest(coalesce(p_input, 0), 0))
  )
  on conflict (business_id, day, model) do update set
    calls = usage.calls + 1,
    input_tokens = usage.input_tokens + excluded.input_tokens,
    output_tokens = usage.output_tokens + excluded.output_tokens,
    cached_tokens = usage.cached_tokens + excluded.cached_tokens,
    updated_at = now();
$$;

revoke all on function public.record_ai_usage(uuid, text, bigint, bigint, bigint) from public, anon, authenticated;
grant execute on function public.record_ai_usage(uuid, text, bigint, bigint, bigint) to service_role;

commit;
