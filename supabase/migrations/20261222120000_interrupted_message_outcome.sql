-- An interrupted Assistant turn may carry what the server knows about it, as a code: read_failed (only read, safe to
-- ask again), failed (refused before anything was written) or expired (the confirmation's time passed). Until now
-- only backend_outcome messages could hold an outcome, so these writes were refused and the turn stayed unconfirmed.
-- Loosens one check; no data changes.
alter table public.assistant_messages drop constraint assistant_messages_check;
alter table public.assistant_messages add constraint assistant_messages_check check (
  (role = 'user' and kind = 'user' and outcome is null)
  or (role = 'assistant' and kind <> 'user' and (outcome is null or kind in ('backend_outcome', 'interrupted')))
);
