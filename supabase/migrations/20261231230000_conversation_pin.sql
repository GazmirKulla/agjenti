-- Staff pin a conversation so it stays on Home; one pin per business conversation, shared by its team.
alter table public.conversations add column if not exists pinned_at timestamptz;
create index if not exists conversations_business_pinned_idx
  on public.conversations (business_id, pinned_at desc) where pinned_at is not null;
