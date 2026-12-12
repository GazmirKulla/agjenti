-- The conversations of a test while they take place, so the panel shows them message by message. Replaced at every
-- message and emptied when they end; what stays is agent_test_results.
--
-- Deploy: apply before the release that reads agent_test_runs.live. Rollback: drop the function, then the column.
alter table public.agent_test_runs add column live jsonb check (live is null or jsonb_typeof(live) = 'array');

create function public.report_agent_test_live(p_run uuid, p_token uuid, p_live jsonb) returns boolean
language plpgsql security definer set search_path = public, pg_temp as $$
begin
 update agent_test_runs set live = p_live where id = p_run and status = 'running' and lease_token = p_token;
 return found;
end $$;
revoke all on function public.report_agent_test_live(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.report_agent_test_live(uuid, uuid, jsonb) to service_role;
