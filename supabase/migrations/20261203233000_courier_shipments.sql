-- Courier integration, first provider Elite Post (spec "Dorëzimi dhe pagesa", phase 3).
-- * courier_accounts: a business's own account with a courier (credentials encrypted by the server, never readable
--   by members through the API) and the secret its status notices are signed with.
-- * order_shipments: the parcel created at the courier for an order: one per order. Creation is two steps around the
--   courier's API (begin_order_shipment, finish_order_shipment): a parcel whose creation got no clear answer is kept
--   "uncertain" and is never sent again on its own; staff record its tracking code or release it.
-- * order_shipment_events: the courier's tracking history, as the courier names each status.

create table public.courier_accounts (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete cascade,
 provider text not null check (provider in ('elite_post')),
 username text check (username is null or char_length(username) <= 200),
 secret_ciphertext text not null,
 auth_mode text not null check (auth_mode in ('credentials','token')),
 webhook_secret_ciphertext text,
 settings jsonb not null default '{}'::jsonb check (jsonb_typeof(settings) = 'object'),
 created_by uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (business_id, provider),
 unique (id, business_id)
);

create table public.order_shipments (
 id uuid primary key default gen_random_uuid(),
 business_id uuid not null references public.businesses(id) on delete cascade,
 order_id uuid not null references public.orders(id) on delete cascade,
 account_id uuid,
 provider text not null check (provider in ('elite_post')),
 request_id uuid not null unique,
 state text not null check (state in ('sending','created','failed','uncertain')),
 tracking_code text check (tracking_code is null or char_length(tracking_code) between 1 and 100),
 tracking_url text check (tracking_url is null or char_length(tracking_url) <= 500),
 cod_amount numeric not null default 0 check (cod_amount >= 0),
 currency text,
 package jsonb not null,
 error text check (error is null or char_length(error) <= 500),
 carrier_status_id integer,
 carrier_status_label text check (carrier_status_label is null or char_length(carrier_status_label) <= 120),
 carrier_status_at timestamptz,
 created_by uuid,
 created_at timestamptz not null default now(),
 updated_at timestamptz not null default now(),
 unique (order_id),
 foreign key (account_id, business_id) references public.courier_accounts(id, business_id) on delete set null (account_id),
 check (state <> 'created' or tracking_code is not null)
);
create unique index order_shipments_tracking on public.order_shipments(provider, lower(tracking_code)) where tracking_code is not null;
create index order_shipments_business on public.order_shipments(business_id, created_at desc);

create table public.order_shipment_events (
 id bigint generated always as identity primary key,
 shipment_id uuid not null references public.order_shipments(id) on delete cascade,
 status_id integer,
 label text check (label is null or char_length(label) <= 120),
 notes text check (notes is null or char_length(notes) <= 500),
 occurred_at timestamptz not null,
 source text not null check (source in ('webhook','refresh','create')),
 created_at timestamptz not null default now()
);
create unique index order_shipment_events_once on public.order_shipment_events(shipment_id, occurred_at, status_id, label) nulls not distinct;

alter table public.courier_accounts enable row level security;
alter table public.order_shipments enable row level security;
alter table public.order_shipment_events enable row level security;
revoke all on public.courier_accounts, public.order_shipments, public.order_shipment_events from public, anon, authenticated;
grant all on public.courier_accounts, public.order_shipments, public.order_shipment_events to service_role;
grant select on public.order_shipments, public.order_shipment_events to authenticated;
-- The account (credentials included) stays with the server; members see shipments of their businesses.
create policy "tenant select order shipments" on public.order_shipments for select to authenticated using (public.is_business_member(business_id));
create policy "tenant select order shipment events" on public.order_shipment_events for select to authenticated
 using (exists (select 1 from public.order_shipments s where s.id = shipment_id and public.is_business_member(s.business_id)));

-- Starts creating the parcel of an order. The same request again returns its shipment (the caller learns its outcome
-- instead of sending twice); an order whose last attempt definitely failed may try again; any other existing shipment
-- refuses. A shipment left "sending" for over two minutes (the server stopped mid-way) counts as uncertain.
create or replace function public.begin_order_shipment(p_business uuid, p_order uuid, p_account uuid, p_request uuid,
  p_package jsonb, p_cod numeric, p_currency text, p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; s record;
begin
 select id, status, external_system into o from public.orders where id = p_order and business_id = p_business for update;
 if not found then raise exception 'order_not_found'; end if;
 if o.external_system is not null then raise exception 'order_on_website'; end if;
 if o.status not in ('confirmed','submitted') then raise exception 'order_not_shippable'; end if;
 if not exists (select 1 from public.courier_accounts where id = p_account and business_id = p_business) then raise exception 'courier_not_connected'; end if;
 if jsonb_typeof(p_package) is distinct from 'object' or p_cod is null or p_cod < 0 then raise exception 'invalid_shipment'; end if;
 select * into s from public.order_shipments where order_id = p_order for update;
 if found then
  if s.request_id = p_request then return jsonb_build_object('id', s.id, 'replay', true, 'state', s.state); end if;
  if s.state = 'sending' and s.updated_at < now() - interval '2 minutes' then
   update public.order_shipments set state = 'uncertain', error = 'no_answer', updated_at = now() where id = s.id;
   raise exception 'shipment_uncertain';
  end if;
  if s.state = 'uncertain' then raise exception 'shipment_uncertain'; end if;
  if s.state <> 'failed' then raise exception 'shipment_exists'; end if;
  update public.order_shipments set account_id = p_account, request_id = p_request, state = 'sending', package = p_package,
   cod_amount = p_cod, currency = p_currency, error = null, created_by = p_user, updated_at = now() where id = s.id;
  return jsonb_build_object('id', s.id, 'replay', false, 'state', 'sending');
 end if;
 insert into public.order_shipments(business_id, order_id, account_id, provider, request_id, state, package, cod_amount, currency, created_by)
  values (p_business, p_order, p_account, 'elite_post', p_request, 'sending', p_package, p_cod, p_currency, p_user) returning id into s;
 return jsonb_build_object('id', s.id, 'replay', false, 'state', 'sending');
end $$;

-- Records the courier's answer for the attempt p_request: created (tracking code), failed (a clear refusal) or
-- uncertain (no clear answer). Only the attempt still in progress changes.
create or replace function public.finish_order_shipment(p_shipment uuid, p_request uuid, p_state text, p_tracking text,
  p_url text, p_error text, p_status_id integer, p_status_label text)
returns boolean language plpgsql security definer set search_path = public as $$
declare n integer;
begin
 if p_state not in ('created','failed','uncertain') then raise exception 'invalid_shipment'; end if;
 update public.order_shipments set state = p_state,
  tracking_code = case when p_state = 'created' then nullif(btrim(p_tracking), '') else tracking_code end,
  tracking_url = case when p_state = 'created' then nullif(btrim(p_url), '') else tracking_url end,
  error = case when p_state = 'created' then null else left(p_error, 500) end,
  carrier_status_id = case when p_state = 'created' then p_status_id else carrier_status_id end,
  carrier_status_label = case when p_state = 'created' then left(p_status_label, 120) else carrier_status_label end,
  carrier_status_at = case when p_state = 'created' and (p_status_id is not null or p_status_label is not null) then now() else carrier_status_at end,
  updated_at = now()
 where id = p_shipment and request_id = p_request and state = 'sending';
 get diagnostics n = row_count;
 return n > 0;
end $$;

-- Staff settle a parcel whose creation got no clear answer: the tracking code they found at the courier (checked
-- there by the server first), or that it was not created (it may then be created again).
create or replace function public.resolve_order_shipment(p_business uuid, p_order uuid, p_tracking text, p_url text)
returns jsonb language plpgsql security definer set search_path = public as $$
declare s record;
begin
 select * into s from public.order_shipments where order_id = p_order and business_id = p_business for update;
 if not found then raise exception 'shipment_not_found'; end if;
 if not (s.state = 'uncertain' or (s.state = 'sending' and s.updated_at < now() - interval '2 minutes')) then raise exception 'shipment_not_uncertain'; end if;
 if nullif(btrim(p_tracking), '') is null then
  update public.order_shipments set state = 'failed', error = 'released_by_staff', updated_at = now() where id = s.id;
  return jsonb_build_object('id', s.id, 'state', 'failed');
 end if;
 update public.order_shipments set state = 'created', tracking_code = btrim(p_tracking), tracking_url = nullif(btrim(p_url), ''), error = null, updated_at = now() where id = s.id;
 return jsonb_build_object('id', s.id, 'state', 'created');
end $$;

revoke all on function public.begin_order_shipment(uuid, uuid, uuid, uuid, jsonb, numeric, text, uuid) from public, anon, authenticated;
revoke all on function public.finish_order_shipment(uuid, uuid, text, text, text, text, integer, text) from public, anon, authenticated;
revoke all on function public.resolve_order_shipment(uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.begin_order_shipment(uuid, uuid, uuid, uuid, jsonb, numeric, text, uuid) to service_role;
grant execute on function public.finish_order_shipment(uuid, uuid, text, text, text, text, integer, text) to service_role;
grant execute on function public.resolve_order_shipment(uuid, uuid, text, text) to service_role;
