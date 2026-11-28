-- Mëso Agjentin → Burimet: how the customer agent uses an approved link or document.
-- read: it reads it to answer; send: it sends the link to the customer when it fits the question; both (the behaviour so far).
alter table public.catalogs add column if not exists agent_use text not null default 'both';
do $$ begin
  if not exists (select 1 from pg_constraint where conname = 'catalogs_agent_use_check') then
    alter table public.catalogs add constraint catalogs_agent_use_check check (agent_use in ('read', 'send', 'both'));
  end if;
end $$;
