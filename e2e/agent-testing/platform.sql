-- The parts of a Supabase database that the migrations, the RLS policies and the RPCs rely on.
-- NOT Supabase: there is no GoTrue, PostgREST, Storage or Realtime service behind these objects.
-- The superuser is supabase_admin and `postgres` is an ordinary owner, as on the server; extension
-- objects therefore belong to supabase_admin and ownership checks in the migrations behave the same.
create role anon nologin noinherit;
create role authenticated nologin noinherit;
create role service_role nologin noinherit bypassrls;
create role postgres login createrole createdb bypassrls;
grant anon, authenticated, service_role to postgres with admin option;
-- The login PostgREST uses; it can only become one of the three API roles.
create role authenticator login noinherit;
grant anon, authenticated, service_role to authenticator;
alter database postgres owner to postgres;
alter schema public owner to postgres;
grant usage on schema public to anon, authenticated, service_role;

create schema extensions authorization postgres;
create extension pgcrypto with schema extensions;
alter database postgres set search_path = "$user", public, extensions;

create schema auth;
create table auth.users(
  id uuid primary key default gen_random_uuid(), email text unique, encrypted_password text,
  raw_user_meta_data jsonb default '{}', raw_app_meta_data jsonb default '{}',
  email_confirmed_at timestamptz, last_sign_in_at timestamptz, banned_until timestamptz, deleted_at timestamptz,
  created_at timestamptz default now(), updated_at timestamptz default now());
create function auth.jwt() returns jsonb language sql stable as
  $$ select coalesce(nullif(current_setting('request.jwt.claims', true), '')::jsonb, '{}') $$;
create function auth.uid() returns uuid language sql stable as $$ select nullif(auth.jwt()->>'sub', '')::uuid $$;
create function auth.role() returns text language sql stable as $$ select auth.jwt()->>'role' $$;

create schema storage;
create table storage.buckets(
  id text primary key, name text not null unique, public boolean default false,
  file_size_limit bigint, allowed_mime_types text[], created_at timestamptz default now());
create table storage.objects(
  id uuid primary key default gen_random_uuid(), bucket_id text references storage.buckets(id), name text,
  owner uuid, metadata jsonb, created_at timestamptz default now(), unique(bucket_id, name));
alter table storage.buckets enable row level security;
alter table storage.objects enable row level security;

create schema realtime;
create table realtime.messages(
  id uuid primary key default gen_random_uuid(), topic text not null, extension text not null default 'broadcast',
  payload jsonb, event text, private boolean default false, inserted_at timestamptz default now());
alter table realtime.messages owner to postgres;
alter table realtime.messages enable row level security;
create function realtime.topic() returns text language sql stable as
  $$ select nullif(current_setting('realtime.topic', true), '') $$;
create function realtime.send(payload jsonb, event text, topic text, private boolean default true) returns void
  language sql security definer set search_path = pg_catalog as
  $$ insert into realtime.messages(payload, event, topic, private) values ($1, $2, $3, $4) $$;

grant usage on schema auth, storage, realtime, extensions to anon, authenticated, service_role;
grant usage on schema auth, storage, realtime to postgres;
grant all on all tables in schema auth, storage to postgres;
grant all on all tables in schema auth, storage to service_role;
grant select, insert on realtime.messages to anon, authenticated, service_role;

-- Supabase's own default privileges: every object postgres creates in public starts open to the API roles,
-- so a migration that forgets to revoke is as exposed here as it would be on the server.
alter default privileges for role postgres in schema public grant all on tables to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on sequences to anon, authenticated, service_role;
alter default privileges for role postgres in schema public grant all on functions to anon, authenticated, service_role;

-- Identity of this environment. Outside public: it is not part of the application's schema.
create schema agent_testing;
create table agent_testing.environment(
  singleton boolean primary key default true check (singleton),
  test_run_id uuid not null, migrations_hash text, schema_fingerprint text, ready_at timestamptz);
revoke all on schema agent_testing from public;
