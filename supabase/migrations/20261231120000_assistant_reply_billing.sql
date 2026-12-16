-- An Assistant reply is one message of the payer's plan, counted once. The stored reply (unique per conversation,
-- request and role) already owns the request, so it also records that it was counted: a resend that recovers the
-- stored reply no longer counts it again, and a reply stored before counting ran is counted by its resend.
-- Additive: one column, one check and one function. consume_assistant_message(uuid) is unchanged and still used by
-- requests outside a conversation and by application versions deployed before this migration.
--
-- Two transactions, so no Assistant request waits behind a table scan:
--   1. The column, the check (NOT VALID: it already refuses every new or changed row), the function and its grants.
--      ADD COLUMN takes ACCESS EXCLUSIVE on assistant_messages until this transaction commits; it is metadata only
--      (no rewrite, no scan). lock_timeout bounds the wait for that lock: behind a long transaction the migration
--      fails after 5 s with nothing applied (retry later) instead of queueing every Assistant request behind it.
--   2. VALIDATE: scans the existing rows under SHARE UPDATE EXCLUSIVE only, which lets reads and writes go on.
-- The file owns its transactions: send it whole as one request (POST /pg/query, or psql -f without --single-transaction).
-- A runner that wraps the whole file in one transaction would hold the step-1 lock through the scan (still correct,
-- not the intended locking). Every statement is safe to run again: after a failure anywhere, send the whole file again.
-- If only step 2 failed or was interrupted, the check stays NOT VALID and still guards new writes; run step 2 alone.
--
-- Rollback: roll back the application only. Dropping the column is for a faulty migration alone, and turns every
-- earlier reply unsettled again (see docs/research/progressive-streaming-phase0.md §0):
--   drop function public.consume_assistant_reply(uuid, uuid, uuid);
--   alter table public.assistant_messages drop column billing;

begin;
set local lock_timeout = '5s';

-- Existing rows read 'legacy' without a table rewrite (a constant default is stored in the catalog). They were counted
-- by the previous version, or knowingly not, and are never counted again (owner messages read 'legacy' too, and are
-- never counted). New rows start unsettled (null).
alter table public.assistant_messages add column if not exists billing text default 'legacy';
alter table public.assistant_messages alter column billing drop default;
do $check$ begin
 if not exists (select 1 from pg_constraint where conname = 'assistant_messages_billing_check' and conrelid = 'public.assistant_messages'::regclass) then
  alter table public.assistant_messages add constraint assistant_messages_billing_check
   check (billing is null or billing = 'legacy' or (billing in ('charged', 'unavailable') and role = 'assistant')) not valid;
 end if;
end $check$;

-- Returns: 'charged' (counted now), 'settled' (counted before, or a legacy reply), 'unavailable' (nothing left to
-- count: marked so, and still counted by a later resend once messages are available, as before), 'missing' (no stored
-- reply of this business). A reply left null was never offered for counting (non-billable turns, a crash before
-- counting, a failed call) or was counted by an application version without this function.
create or replace function public.consume_assistant_reply(p_business uuid, p_conversation uuid, p_request uuid)
returns text language plpgsql security definer set search_path = public, pg_temp as $$
declare v_billing text;
begin
 -- Lock order: the reply, then the payer (inside consume_assistant_message). No path locks them the other way round.
 select m.billing into v_billing from assistant_messages m join assistant_conversations c on c.id = m.conversation_id
  where m.conversation_id = p_conversation and m.request_id = p_request and m.role = 'assistant'
    and m.kind <> 'interrupted' and c.business_id = p_business
  for update of m;
 if not found then return 'missing'; end if;
 if v_billing in ('charged', 'legacy') then return 'settled'; end if;
 if not consume_assistant_message(p_business) then
  update assistant_messages set billing = 'unavailable'
   where conversation_id = p_conversation and request_id = p_request and role = 'assistant';
  return 'unavailable';
 end if;
 update assistant_messages set billing = 'charged'
  where conversation_id = p_conversation and request_id = p_request and role = 'assistant';
 return 'charged';
end $$;

revoke all on function public.consume_assistant_reply(uuid, uuid, uuid) from public, anon, authenticated;
grant execute on function public.consume_assistant_reply(uuid, uuid, uuid) to service_role;

-- PostgREST must see the new function at once: until it does, the application counts with the old function (fallback)
-- and leaves the mark empty. Delivered when this transaction commits.
notify pgrst, 'reload schema';
commit;

-- Step 2: validate the existing rows without blocking Assistant reads and writes.
begin;
set local lock_timeout = '5s';
alter table public.assistant_messages validate constraint assistant_messages_billing_check;
commit;
