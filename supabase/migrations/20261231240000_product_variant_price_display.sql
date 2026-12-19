-- How the customer agent tells the price of a product whose variants differ in price (owner's decision, 19 Dec):
-- 'each' (every price, with what it is for) or 'range' (from the lowest to the highest). Null: automatic, which is
-- 'each' up to three different prices and 'range' above; with three prices or fewer the owner's choice does not apply
-- and the panel hides it. The server enforces it on the reply (src/lib/products/entity-bridge.ts).
--
-- Additive: run it before deploying the app that reads the column. No stored row changes.
-- Rollback: alter table public.products drop column variant_price_display;
begin;
set local lock_timeout='5s';

alter table public.products add column if not exists variant_price_display text;
alter table public.products drop constraint if exists products_variant_price_display_check;
alter table public.products add constraint products_variant_price_display_check check (variant_price_display in ('each','range'));
comment on column public.products.variant_price_display is 'How the agent tells the variants'' prices: each or range. Null: automatic (each up to three prices).';

commit;
