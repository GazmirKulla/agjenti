-- A change of an order the customer asked for in the conversation and confirmed, recorded by the Agent for staff.
-- It changes nothing by itself: staff accept it (the order editor's path, so the website decides for its orders)
-- or dismiss it. One open request per order; a newer one replaces it.
create table if not exists public.order_change_requests (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  order_id uuid not null references public.orders(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  -- The Agent's action that recorded it: the same action never records two requests.
  request_key text not null check (char_length(request_key) between 1 and 200),
  changes jsonb not null check (jsonb_typeof(changes) = 'object'),
  status text not null default 'proposed' check (status in ('proposed','applied','dismissed','refused','replaced')),
  error text check (error is null or char_length(error) <= 120),
  decided_by uuid,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  unique (business_id, request_key)
);
create unique index if not exists order_change_requests_one_open on public.order_change_requests(order_id) where status = 'proposed';
create index if not exists order_change_requests_conversation on public.order_change_requests(business_id, conversation_id, created_at desc);
alter table public.order_change_requests enable row level security;
revoke all on public.order_change_requests from public, anon, authenticated;
grant select, insert, update on public.order_change_requests to service_role;
