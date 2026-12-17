-- Rollback of 20261231220000_assistant_message_five_blocks.sql. Every stored reply is kept exactly as it is: none is
-- deleted, truncated or rewritten.
--
-- RECOMMENDED: roll back the application only and leave the database as it is. The 1-5 check stays; an application
-- that writes at most 4 blocks never reaches the 5th, and the stored 5-block replies stay valid and keep working.
-- This script is then not run.
--
-- Run this script only if the database itself must again refuse 5 blocks. Roll the application back first: an
-- application that still writes 5 blocks would fail those writes.
--
-- Rows already stored with 5 blocks: the 4-block check is added NOT VALID, so Postgres does not recheck existing rows
-- and keeps them. But a NOT VALID check still applies to every later UPDATE of a row, even one that does not change
-- blocks. Validated locally on Postgres 17: an update of a 5-block row's content is refused. The billing update of
-- consume_assistant_reply (20261231120000), which marks a reply right after it is stored, is such an update. So run it only
-- once the last 5-block reply is billed (its billing is no longer null), with no request in flight. Do not run
-- VALIDATE CONSTRAINT while 5-block rows exist: it would fail.
--
-- What an older application shows for a 5-block reply: parseBlocks reads the first 4 blocks. The 5th is the Sources
-- block, so it is not shown as a block. blockCaption then no longer matches the stored text, so the whole stored
-- text (which includes every block's text, the Sources too) is shown beside the 4 blocks. Nothing is lost; part of
-- the text appears twice.
--
-- Before running it (aggregates only):
--   select count(*) filter (where jsonb_array_length(blocks) = 5) as five,
--          count(*) filter (where jsonb_array_length(blocks) = 5 and billing is null) as five_unbilled
--   from public.assistant_messages where blocks is not null;
begin;

alter table public.assistant_messages drop constraint if exists assistant_messages_blocks_check;

alter table public.assistant_messages add constraint assistant_messages_check1
  check (blocks is null or (role = 'assistant' and kind = 'assistant' and
    case when jsonb_typeof(blocks) = 'array' then jsonb_array_length(blocks) between 1 and 4 else false end
    and octet_length(blocks::text) <= 73728)) not valid;

commit;
