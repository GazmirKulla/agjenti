-- products.availability has one source per question, kept by the database on every write:
-- * sold: only the stock says it, for a unique piece whose count is 0 (stock_mode='unique'). Never by hand:
--   a row written as 'sold' that its stock does not make sold becomes 'available'.
-- * reserved / rented: the owner's hold, only for kinds that have them (not a plain product).
-- * available: otherwise.
-- Whether an item is offered at all is products.is_active / archived_at (Publik, Draft, archived), not this.
-- Every writer (the product form, the Assistant, imports, the order stock trigger, set_product_stock) goes
-- through the trigger, so availability can no longer disagree with the stock. sync_unique_availability stays
-- (callers keep working); the trigger now applies the same rule on every write.
-- Rollback: drop trigger products_availability_rule on public.products; drop function public.product_availability_rule().
begin;
set local lock_timeout='5s';

create or replace function public.product_availability_rule() returns trigger
language plpgsql set search_path=public as $$
begin
 if new.stock_mode='unique' and new.stock_quantity is not null and new.stock_quantity<=0 then
  new.availability:='sold';
 elsif new.availability='sold' then
  new.availability:='available';
 end if;
 if coalesce(new.item_kind,'product')='product' and new.availability in ('reserved','rented') then
  new.availability:='available';
 end if;
 return new;
end $$;

drop trigger if exists products_availability_rule on public.products;
create trigger products_availability_rule before insert or update of availability, stock_mode, stock_quantity, item_kind on public.products
 for each row execute function public.product_availability_rule();

-- Existing rows to the rule (a hand-set 'sold', a plain product held as reserved or rented, a unique piece out of stock).
update public.products set availability=availability
 where availability<>'available' or (stock_mode='unique' and stock_quantity<=0);

revoke all on function public.product_availability_rule() from public, anon, authenticated;
commit;
