-- Corrective: the Phase 4 and 5 tables meant the server key to have only what the code uses, but the platform's
-- default privileges give every new table ALL to service_role, and the migrations' grants did not revoke them
-- (found in production after 20261214120000). Owners and anonymous never had access; this narrows the server key:
-- - business_proposed_actions: select, insert, update (no delete or truncate: a proposal is closed, never removed);
-- - business_action_outcomes: select only (append-only; written by record_action_outcome, a definer function).
-- Additive and idempotent; no data changes. Rollback: grant all on both tables to service_role.
revoke all on public.business_proposed_actions from service_role;
grant select, insert, update on public.business_proposed_actions to service_role;
revoke all on public.business_action_outcomes from service_role;
grant select on public.business_action_outcomes to service_role;
