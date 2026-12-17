-- An Assistant reply may store up to 5 display blocks (was 4), so evidence is not cut by the block limit.
--
-- The application still composes replies of at most 4 blocks. It uses the 5th only when the Sources would
-- otherwise lose items: currency values and Sources that do not fit one metrics block whole
-- (src/lib/business-assistant/service.ts finish; blocks.ts MAX_BLOCKS / PREFERRED_BLOCKS).
--
-- Changed: only the block count of the existing check, now 1 to 5. Unchanged: blocks stay null or a non-empty array,
-- only on assistant replies (role and kind 'assistant'), with the same size bound (73728 bytes of JSON text).
-- Existing rows all hold 1 to 4 blocks, so the new check validates them as they are; no row is rewritten.
--
-- The check was created inline (20261124120000_assistant_message_blocks.sql) and is named by Postgres; production
-- names it assistant_messages_check1. It is found here by its definition, so a database where Postgres chose another
-- name is changed the same way. The new check has a name of its own.
--
-- Order: apply this before the application that writes 5 blocks. An application from before is unaffected (it writes
-- at most 4). Rollback: supabase/operations/rollback_assistant_message_five_blocks.sql.
begin;

do $$
declare c record;
begin
  for c in
    select conname from pg_constraint
    where conrelid = 'public.assistant_messages'::regclass and contype = 'c'
      and pg_get_constraintdef(oid) ilike '%jsonb_array_length(blocks)%'
  loop
    execute format('alter table public.assistant_messages drop constraint %I', c.conname);
  end loop;
end $$;

alter table public.assistant_messages add constraint assistant_messages_blocks_check
  check (blocks is null or (role = 'assistant' and kind = 'assistant' and
    case when jsonb_typeof(blocks) = 'array' then jsonb_array_length(blocks) between 1 and 5 else false end
    and octet_length(blocks::text) <= 73728));

commit;
