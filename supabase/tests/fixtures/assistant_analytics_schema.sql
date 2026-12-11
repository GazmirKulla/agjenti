-- Minimal schema for a THROWAWAY local PostgreSQL cluster (never an application database), so the Step 1b analytics
-- migration and its golden test can run without the full migration history. Columns and types are the production ones
-- the function reads (information_schema, read 2026-12-11); constraints are the ones the semantics depend on.
-- Usage: psql -f this file; psql -f supabase/migrations/20261217120000_assistant_surfaces.sql;
--        psql -f supabase/migrations/20261218120000_assistant_analytics.sql; psql -f supabase/tests/assistant_analytics.sql
create extension if not exists pgcrypto;
do $$ begin
  if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
  if not exists (select 1 from pg_roles where rolname = 'service_role') then create role service_role nologin; end if;
end $$;
create table public.businesses (id uuid primary key default gen_random_uuid(), name text, slug text unique, timezone text not null default 'Europe/Tirane',
  created_at timestamptz not null default now());
create table public.platform_admins (user_id uuid primary key);
create table public.capability_events (id bigserial primary key, business_id uuid, agent text, capability text, point text, outcome text, reason text, ref text, mode text,
  created_at timestamptz default now());
create table public.products (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses, name text not null, currency text);
create table public.customers (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses, username text, display_name text, phone text,
  created_at timestamptz not null default now(), archived_at timestamptz);
create table public.conversations (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses, customer_id uuid,
  channel text not null default 'instagram' check (channel in ('instagram', 'whatsapp', 'panel')),
  created_at timestamptz not null default now());
create table public.orders (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses, conversation_id uuid, customer_id uuid,
  status text not null check (status in ('draft', 'confirmed', 'submitted', 'failed', 'pending_reconciliation')), currency text, total_amount numeric,
  created_at timestamptz not null default now(), order_number integer not null check (order_number >= 1001));
create table public.order_items (id uuid primary key default gen_random_uuid(), order_id uuid not null references public.orders on delete cascade, product_id uuid,
  quantity numeric not null, unit_amount numeric);
create table public.messages (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses, conversation_id uuid not null,
  direction text not null, source text not null, body text, created_at timestamptz not null default now());
create table public.knowledge_requests (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses, question text not null,
  status text not null, created_at timestamptz not null default now());
create table public.bookings (id uuid primary key default gen_random_uuid(), business_id uuid not null references public.businesses, status text not null,
  starts_at timestamptz not null, ends_at timestamptz not null, blocked_until timestamptz not null, service_id uuid not null, service_name text not null, customer_name text not null, created_at timestamptz not null default now());
grant usage on schema public to anon, authenticated, service_role;
grant all on all tables in schema public to service_role;
