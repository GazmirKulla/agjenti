-- The staff hears when a published product's counted stock runs out, whatever ran it out (an order, a change by
-- hand, the Assistant, an import): one notice to every owner on Kreu / Njoftimet, linking to the product, where
-- «Kaloje në draft» takes it out of the agent's offer. The product is never moved to draft by itself.
-- "Out" is the catalog's rule (catalogStockState): counted here (tracked or unique, not linked to the website), and
-- every counted active choice at 0 or below. One notice per run-out: stock_out_notified_at is set with the notice and
-- cleared once stock is back, so the next run-out tells the staff again.
begin;
set local lock_timeout='5s';

alter table public.products add column if not exists stock_out_notified_at timestamptz;

create or replace function public.notice_stock_out(p_product uuid) returns void
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
declare p public.products; v_slug text; v_counts numeric[]; v_out boolean;
begin
 select * into p from public.products where id=p_product;
 if not found then return; end if;
 if p.stock_mode not in ('tracked','unique') or coalesce(p.source,'')='linked' then
  v_out:=false;
 else
  select array_agg(coalesce(v.stock_quantity,p.stock_quantity)) filter (where coalesce(v.stock_quantity,p.stock_quantity) is not null)
   into v_counts from public.product_variants v where v.product_id=p.id and v.is_active;
  if not exists(select 1 from public.product_variants v where v.product_id=p.id and v.is_active) then
   v_counts:=case when p.stock_quantity is null then null else array[p.stock_quantity] end;
  end if;
  v_out:=v_counts is not null and cardinality(v_counts)>0 and not exists(select 1 from unnest(v_counts) c where c>0);
 end if;
 if not v_out then
  if p.stock_out_notified_at is not null then update public.products set stock_out_notified_at=null where id=p.id; end if;
  return;
 end if;
 -- Out: told once, and only while the agent still offers it (published, not archived).
 if p.stock_out_notified_at is not null or not p.is_active or p.archived_at is not null then return; end if;
 select slug into v_slug from public.businesses where id=p.business_id;
 if v_slug is null then return; end if;
 insert into public.business_attention_events(business_id,user_id,source_id,title,detail,href)
 select p.business_id, bu.user_id, 'stock_out:'||p.id||':'||extract(epoch from clock_timestamp())::bigint,
  case when p.stock_mode='unique' then 'U shit: '||p.name else 'Stoku mbaroi: '||p.name end,
  case when p.stock_mode='unique' then 'Copa unike u shit. Agjenti nuk e ofron më; kaloje në draft ose arkivoje.'
   else 'Agjenti u thotë klientëve se ka mbaruar dhe nuk merr porosi. Kaloje në draft derisa të vijë stoku.' end,
  '/b/'||v_slug||'/products/'||p.id
 from public.business_users bu where bu.business_id=p.business_id and bu.role='owner';
 update public.products set stock_out_notified_at=clock_timestamp() where id=p.id;
end $$;
revoke all on function public.notice_stock_out(uuid) from public, anon, authenticated;
grant execute on function public.notice_stock_out(uuid) to service_role;

create or replace function public.products_stock_out_notice() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 perform public.notice_stock_out(new.id);
 return null;
end $$;
create or replace function public.variants_stock_out_notice() returns trigger
language plpgsql security definer set search_path=pg_catalog,pg_temp as $$
begin
 perform public.notice_stock_out(case when tg_op='DELETE' then old.product_id else new.product_id end);
 return null;
end $$;
revoke all on function public.products_stock_out_notice(), public.variants_stock_out_notice() from public, anon, authenticated;

drop trigger if exists products_stock_out_notice on public.products;
create trigger products_stock_out_notice after insert or update of stock_quantity, stock_mode, is_active, archived_at on public.products
 for each row execute function public.products_stock_out_notice();
drop trigger if exists variants_stock_out_notice on public.product_variants;
create trigger variants_stock_out_notice after insert or delete or update of stock_quantity, is_active on public.product_variants
 for each row execute function public.variants_stock_out_notice();

notify pgrst, 'reload schema';
commit;
