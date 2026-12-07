-- An order sent to the business website follows the website: when the website changes its items, prices,
-- delivery or note, Agjenti reads the order back and keeps the same. The server computes the difference from
-- its own read; apply_website_order writes it in one step, recorded as a change from the website.
--
-- * orders.external_updated_at: the website's latest change Agjenti has kept; an older read never replaces it.
-- * order_changes.source 'website': the change came from the website (accepted; nothing was asked of it).
-- * apply_website_order: only while the order is as the server read it (updated_at), no change of Agjenti's is
--   open and the website's version is newer. Returns synced, unchanged, stale, busy, moved or unknown_order.
--
-- Rollback: drop the function, restore the source check without 'website' (after removing those rows) and drop
-- the column. Orders keep the values last applied.
begin;

alter table public.orders add column if not exists external_updated_at timestamptz;

alter table public.order_changes drop constraint if exists order_changes_source_check;
alter table public.order_changes add constraint order_changes_source_check check (source in ('owner','agent','website'));

create or replace function public.apply_website_order(p_business uuid, p_order uuid, p_seen timestamptz, p_version timestamptz,
  p_before jsonb, p_changes jsonb)
returns text language plpgsql security definer set search_path=public,pg_temp as $$
declare o orders;
begin
 if p_version is null or jsonb_typeof(p_changes) is distinct from 'object' or jsonb_typeof(p_before) is distinct from 'object'
   or exists(select 1 from jsonb_object_keys(p_changes) k where k not in ('customer','note','lines','total','itemsAmount','discount','currency'))
   then raise exception 'invalid_change'; end if;
 select * into o from orders where id=p_order and business_id=p_business and external_system='external' for update;
 if not found then return 'unknown_order'; end if;
 -- Someone changed the order after the server read it: the next read computes it again.
 if o.updated_at is distinct from p_seen then return 'moved'; end if;
 if o.external_updated_at is not null and o.external_updated_at >= p_version then return 'stale'; end if;
 -- Agjenti's own change is waiting for the website's answer: it settles first.
 if exists(select 1 from order_changes where order_id=o.id and status in ('pending','uncertain')) then return 'busy'; end if;
 if p_changes = '{}'::jsonb then
  update orders set external_updated_at=p_version where id=o.id;
  return 'unchanged';
 end if;
 update orders set
  -- The payload keeps the delivery, the note and the lines' snapshot, as for Agjenti's own changes.
  payload = order_change_apply(o.payload, p_changes - 'total' - 'itemsAmount' - 'discount' - 'currency'),
  total_amount = case when p_changes ? 'total' then (p_changes->>'total')::numeric else o.total_amount end,
  items_amount = case when p_changes ? 'itemsAmount' then (p_changes->>'itemsAmount')::numeric else o.items_amount end,
  discount_amount = case when p_changes ? 'discount' then nullif((p_changes->>'discount')::numeric, 0) else o.discount_amount end,
  currency = case when p_changes ? 'currency' then p_changes->>'currency' else o.currency end,
  external_updated_at = p_version,
  updated_at = now()
 where id=o.id;
 if p_changes ? 'lines' then
  delete from order_items where order_id=o.id;
  insert into order_items(order_id, product_id, variant_id, quantity, options, unit_amount, position)
   select o.id, nullif(l->>'product_id','')::uuid, nullif(l->>'variant_id','')::uuid, (l->>'quantity')::numeric,
    coalesce(l->'options','{}'::jsonb), nullif(l->>'unit','')::numeric, n::integer
   from jsonb_array_elements(p_changes->'lines') with ordinality t(l,n);
 end if;
 insert into order_changes(business_id, order_id, change_id, source, external, before, changes, status)
  values (p_business, o.id, gen_random_uuid(), 'website', true, p_before, p_changes, 'accepted');
 return 'synced';
end $$;

revoke all on function public.apply_website_order(uuid, uuid, timestamptz, timestamptz, jsonb, jsonb) from public, anon, authenticated;
grant execute on function public.apply_website_order(uuid, uuid, timestamptz, timestamptz, jsonb, jsonb) to service_role;

commit;
