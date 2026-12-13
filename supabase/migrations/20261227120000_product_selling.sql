-- How a product is sold: businesses.selling (the business's choice) and products.selling (a product's own, when it
-- differs). Shape: {"primary": chat|website|shop|quote, "secondary": one of them or null, "link": https url or null};
-- a product without its own primary follows the business and may keep only a link. Null everywhere: as before.
--
-- products.agent_orders (20261119120000), which every order function already refuses on, follows the choice: the agent
-- takes an order only when the product is sold in the conversation, as its primary or its second way.
--
-- Additive: run it before deploying the app that writes the columns. No stored row changes.
-- Rollback: drop trigger business_selling_orders on public.businesses; drop trigger product_selling_orders on public.products;
--   drop function public.business_selling_orders(), public.product_selling_orders(), public.selling_takes_orders(jsonb,jsonb);
--   update public.products set agent_orders = true where not agent_orders; then drop both columns.
begin;
set local lock_timeout='5s';

alter table public.businesses add column if not exists selling jsonb;
alter table public.products add column if not exists selling jsonb;

create or replace function public.valid_selling(p jsonb, p_product boolean) returns boolean language sql immutable set search_path=pg_catalog,pg_temp as $$
 select p is null or (jsonb_typeof(p)='object'
   and (coalesce(p->>'primary','') in ('chat','website','shop','quote') or p_product and p->>'primary' is null and p->>'secondary' is null and p->>'link' is not null)
   and (p->>'secondary' is null or p->>'secondary' in ('chat','website','shop','quote') and p->>'secondary' is distinct from p->>'primary')
   and (p->>'link' is null or p->>'link' like 'https://%' and length(p->>'link')<=600));
$$;
alter table public.businesses drop constraint if exists businesses_selling_check;
alter table public.businesses add constraint businesses_selling_check check (public.valid_selling(selling,false));
alter table public.products drop constraint if exists products_selling_check;
alter table public.products add constraint products_selling_check check (public.valid_selling(selling,true));
comment on column public.businesses.selling is 'How the business sells: primary and second way, and its website link. Null: not chosen.';
comment on column public.products.selling is 'The product''s own way of selling or link. Null: follows the business.';

-- Null when neither says how it is sold.
create or replace function public.selling_takes_orders(p_product jsonb, p_business jsonb) returns boolean language sql immutable set search_path=pg_catalog,pg_temp as $$
 select case when s->>'primary' is null then null else s->>'primary'='chat' or coalesce(s->>'secondary'='chat',false) end
 from (select case when p_product->>'primary' is not null then p_product else p_business end as s) chosen;
$$;

create or replace function public.product_selling_orders() returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare way jsonb; takes boolean;
begin
 select selling into way from public.businesses where id=new.business_id;
 takes:=public.selling_takes_orders(new.selling,way);
 if takes is not null then new.agent_orders:=takes;
 -- The last choice was taken away: the product is ordered as before.
 elsif tg_op='UPDATE' and public.selling_takes_orders(old.selling,way) is not null then new.agent_orders:=true;
 end if;
 return new;
end $$;
drop trigger if exists product_selling_orders on public.products;
create trigger product_selling_orders before insert or update of selling, agent_orders, business_id on public.products
 for each row execute function public.product_selling_orders();

create or replace function public.business_selling_orders() returns trigger language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 -- Products with their own way keep it; the others take the new one (its absence: ordered as before).
 update public.products p set agent_orders=coalesce(public.selling_takes_orders(p.selling,new.selling),true)
  where p.business_id=new.id and p.selling->>'primary' is null
    and p.agent_orders is distinct from coalesce(public.selling_takes_orders(p.selling,new.selling),true);
 return null;
end $$;
drop trigger if exists business_selling_orders on public.businesses;
create trigger business_selling_orders after update of selling on public.businesses
 for each row when (old.selling is distinct from new.selling) execute function public.business_selling_orders();

revoke all on function public.product_selling_orders(), public.business_selling_orders() from public,anon,authenticated;

notify pgrst, 'reload schema';
commit;
