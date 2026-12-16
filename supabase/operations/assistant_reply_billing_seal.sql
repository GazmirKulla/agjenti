-- Marks unsettled Assistant replies (billing null) created in a window as 'legacy', so a later resend to the current
-- application never counts them again. Two uses, with different windows. Both are production writes and need the
-- owner's approval each time:
--
-- 1. Activation of 20261231120000_assistant_reply_billing (once). Window: since = '-infinity', until = T1, the moment
--    PostgREST was seen serving consume_assistant_reply. No lower bound: the migration stamped every row that existed
--    when the column was added 'legacy', so every null row created before T1 is either a reply whose transaction began
--    before the migration and committed after it (its created_at can be earlier than the migration's commit), or a
--    reply counted by the fallback while PostgREST had not reloaded. Neither must be counted again.
--      psql -v since='-infinity' -v until='<T1>' -f assistant_reply_billing_seal.sql
--
-- 2. After an application rollback, once every instance runs the current version again. Window: from the moment the
--    previous version (without consume_assistant_reply) started serving to the moment the current version serves
--    everywhere again: that version counted its replies with consume_assistant_message and left them null.
--      psql -v since='2026-12-20 10:00+01' -v until='2026-12-20 11:30+01' -f assistant_reply_billing_seal.sql
--
-- What it does not do: it does not prove a sealed reply was ever counted (a null reply may also be a non-billable
-- confirmation or onboarding answer, a crash before counting, or a failed counting call); it does not reverse a
-- duplicate count already made; and a genuinely uncounted reply it marks is never counted afterwards.
begin;
update public.assistant_messages set billing = 'legacy'
 where role = 'assistant' and kind <> 'interrupted' and billing is null
   and created_at >= :'since'::timestamptz and created_at < :'until'::timestamptz;
commit;
