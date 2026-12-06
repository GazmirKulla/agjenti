-- Platform Admin → Detyrat: the platform team's simple list of incoming tasks, each done or not.
-- Read and written only by the server for platform administrators (service role); no client policy.
-- Rollback: drop table public.platform_tasks.
begin;
create table public.platform_tasks (
  id uuid primary key default gen_random_uuid(),
  title text not null check (char_length(btrim(title)) between 1 and 500),
  done boolean not null default false,
  done_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  check (done = (done_at is not null))
);
create index platform_tasks_created_idx on public.platform_tasks (created_at);
alter table public.platform_tasks enable row level security;
revoke all on public.platform_tasks from anon, authenticated;

insert into public.platform_tasks (title, created_at) values
  ('Fshirja e një mesazhi nga Agjenti', now()),
  ('Reagim ndaj mesazhit të klientit (p.sh. zemër) kur nuk duhet përgjigje me dorë', now() + interval '1 ms'),
  ('Dyqan fizik apo jo: ta specifikojë biznesi te profili i biznesit', now() + interval '2 ms'),
  ('Shtimi i Postës Express 24', now() + interval '3 ms'),
  ('Zana Store: produktet nuk grupohen sipas një varianti ose atributi të tipit listë sipas kërkesës që i bëhet Asistentit (kërkon investigim)', now() + interval '4 ms');
commit;
notify pgrst, 'reload schema';
