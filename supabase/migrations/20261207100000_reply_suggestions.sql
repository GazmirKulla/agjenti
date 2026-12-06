-- "Sugjerim nga Agjenti": each suggestion the owner was shown, so it can be compared with what the business then
-- sent in the same conversation (messages, source staff, after created_at and before the next customer message):
-- sent as suggested, edited, or not used. Written and read only by the server (service role); no client policy.
-- Deleted with its conversation, as the conversation's messages are.
-- Rollback: drop table public.reply_suggestions.
begin;
create table public.reply_suggestions (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  conversation_id uuid not null,
  -- The newest message the suggestion read; a later customer message makes it stale.
  based_on uuid references public.messages(id) on delete set null,
  -- The draft as the owner saw it, slots rendered; empty when the Agent had nothing to write.
  reply text not null check (char_length(reply) <= 8000),
  action text check (action in ('order', 'booking', 'customer')),
  unanswered boolean not null default false,
  created_at timestamptz not null default now(),
  foreign key (business_id, conversation_id) references public.conversations(business_id, id) on delete cascade
);
create index reply_suggestions_conversation_idx on public.reply_suggestions (conversation_id, created_at);
create index reply_suggestions_business_idx on public.reply_suggestions (business_id, created_at);
alter table public.reply_suggestions enable row level security;
revoke all on public.reply_suggestions from public, anon, authenticated;
grant select, insert on public.reply_suggestions to service_role;
commit;
notify pgrst, 'reload schema';
