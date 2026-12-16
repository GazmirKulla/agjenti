-- Marks Assistant replies stored while an application version WITHOUT consume_assistant_reply served requests on a
-- database WITH the billing column (20261231120000_assistant_reply_billing): that version counted them with
-- consume_assistant_message and left the mark empty, so a later resend to the current version would count them again.
-- When: once every instance runs the current version again, after an application rollback (or an out-of-order rollout).
-- Window: from the moment the previous version started serving (:'since') to the moment the current version serves
-- everywhere again (:'until'), both as timestamptz. Replies whose count never ran in that window are marked too: they
-- stay uncounted, which is how the previous version left them.
-- Run on production only with the owner's approval:
--   psql -v since='2026-12-20 10:00+01' -v until='2026-12-20 11:30+01' -f assistant_reply_billing_seal.sql
begin;
update public.assistant_messages set billing = 'legacy'
 where role = 'assistant' and kind <> 'interrupted' and billing is null
   and created_at >= :'since'::timestamptz and created_at < :'until'::timestamptz;
commit;
