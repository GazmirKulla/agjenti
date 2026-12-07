-- The order's own number on the business website (e.g. Zana #558), shown next to Agjenti's number so staff match
-- the two. Kept from the website's answer when it accepts the order and from each read of the order; null until then.
alter table public.orders add column if not exists external_order_number integer
  check (external_order_number is null or external_order_number > 0);
comment on column public.orders.external_order_number is 'The order''s number on the business website, as the website gave it.';
