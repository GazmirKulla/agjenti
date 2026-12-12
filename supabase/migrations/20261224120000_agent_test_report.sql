-- The hosted database refuses an update without a condition (safeupdate), so no result of a test could be stored.
create or replace function public.report_agent_test(p_run uuid, p_token uuid, p_result jsonb default null) returns jsonb
language plpgsql security definer set search_path = public, pg_temp as $$
declare v_run agent_test_runs;
begin
 update agent_test_runs set lease_until = now() + interval '15 minutes' where id = p_run and status = 'running' and lease_token = p_token returning * into v_run;
 if not found then return jsonb_build_object('held', false, 'cancel', true); end if;
 update agent_test_runner set seen_at = now() where singleton;
 if p_result is not null then
  if not (p_result->>'scenarioId' = any(v_run.scenario_ids)) then raise exception 'agent_test_unknown_scenario'; end if;
  insert into agent_test_results(run_id, scenario_id, position, action_outcome, conversation_outcome, cost_usd, detail)
   values (p_run, p_result->>'scenarioId', array_position(v_run.scenario_ids, p_result->>'scenarioId') - 1, p_result->>'action', p_result->>'conversation', (p_result->>'costUsd')::numeric, p_result->'detail')
   on conflict (run_id, scenario_id) do nothing;
 end if;
 return jsonb_build_object('held', true, 'cancel', v_run.cancel_requested);
end $$;
