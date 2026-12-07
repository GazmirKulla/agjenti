-- When the business website answered that it no longer has an order Agjenti sent there (deleted on the
-- website). Set only after Agjenti read the website itself; null while the website has the order.
alter table public.orders add column if not exists external_removed_at timestamptz;
comment on column public.orders.external_removed_at is
  'Set when the business website answered it has no such order (read by Agjenti); null otherwise.';
