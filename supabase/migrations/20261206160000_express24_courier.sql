-- Express 24 as a second courier next to Elite Post (Porositë → Cilësimet → Dorëzimi dhe pagesa).
-- * Both courier tables accept the provider express24; nothing existing changes.
-- * begin_order_shipment records the provider of the account the parcel is created with (it was always elite_post).
-- Rollback: restore the two checks to elite_post only (no express24 rows may exist) and the earlier function.
begin;
alter table public.courier_accounts drop constraint courier_accounts_provider_check;
alter table public.courier_accounts add constraint courier_accounts_provider_check check (provider in ('elite_post','express24'));
alter table public.order_shipments drop constraint order_shipments_provider_check;
alter table public.order_shipments add constraint order_shipments_provider_check check (provider in ('elite_post','express24'));

-- Starts creating the parcel of an order with one of the business's courier accounts (its provider is the parcel's).
create or replace function public.begin_order_shipment(p_business uuid, p_order uuid, p_account uuid, p_request uuid,
  p_package jsonb, p_cod numeric, p_currency text, p_user uuid)
returns jsonb language plpgsql security definer set search_path = public as $$
declare o record; s record; v_provider text;
begin
 select id, status, external_system into o from public.orders where id = p_order and business_id = p_business for update;
 if not found then raise exception 'order_not_found'; end if;
 if o.external_system is not null then raise exception 'order_on_website'; end if;
 if o.status not in ('confirmed','submitted') then raise exception 'order_not_shippable'; end if;
 select provider into v_provider from public.courier_accounts where id = p_account and business_id = p_business;
 if not found then raise exception 'courier_not_connected'; end if;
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
  update public.order_shipments set account_id = p_account, provider = v_provider, request_id = p_request, state = 'sending', package = p_package,
   cod_amount = p_cod, currency = p_currency, error = null, created_by = p_user, updated_at = now() where id = s.id;
  return jsonb_build_object('id', s.id, 'replay', false, 'state', 'sending');
 end if;
 insert into public.order_shipments(business_id, order_id, account_id, provider, request_id, state, package, cod_amount, currency, created_by)
  values (p_business, p_order, p_account, v_provider, p_request, 'sending', p_package, p_cod, p_currency, p_user) returning id into s;
 return jsonb_build_object('id', s.id, 'replay', false, 'state', 'sending');
end $$;

commit;
notify pgrst, 'reload schema';
