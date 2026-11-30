-- Kujtesa e Biznesit, phase 0: the periodic "Rishiko dhe riorganizo".
--
-- * knowledge_review_checks: one row per business, the last automatic review of what its Agent reads
--   (knowledge, instructions, lessons, profile). content_stamp says which version of that content was reviewed,
--   so the daily job reviews a business again only after it changed, and the owner's notice is shown only while
--   the reviewed content is still the current one. findings holds counts only (merge, conflict, profile,
--   instructions), never the texts. Nothing here changes the Agent: the owner applies what they choose.
--
-- Deploy: apply before the release with /api/cron/knowledge-review; the current release does not read it.
-- Rollback: drop table public.knowledge_review_checks.
begin;

create table public.knowledge_review_checks (
  business_id uuid primary key references public.businesses(id) on delete cascade,
  content_stamp text not null check (length(content_stamp) <= 400),
  status text not null check (status in ('clean', 'found', 'partial', 'failed')),
  findings jsonb not null default '{}'::jsonb check (jsonb_typeof(findings) = 'object'),
  checked_at timestamptz not null default now()
);

alter table public.knowledge_review_checks enable row level security;
revoke all on public.knowledge_review_checks from public, anon, authenticated;
grant select, insert, update, delete on public.knowledge_review_checks to service_role;
-- Members read their business's check for the notice; only the scheduled job (service_role) writes it.
grant select on public.knowledge_review_checks to authenticated;
create policy "tenant select knowledge review checks" on public.knowledge_review_checks
  for select to authenticated using (is_business_member(business_id));

commit;
