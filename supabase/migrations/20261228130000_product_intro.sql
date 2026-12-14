-- "Prezantimi i parë i produktit": how the agent answers the first time a conversation comes to a product. Off (the
-- default for every business): only what was asked, as before. On: one short introduction (price, two to four features,
-- delivery, one question). Changed only by a platform admin, through the same function, guard and event as the other
-- switches of the customer agent's replies (set_reference_feature, 20261216120000).
-- Rollback: recreate guard_reference_features, its trigger and set_reference_feature from 20261216120000, drop the column.
begin;
set local lock_timeout='5s';
alter table public.businesses add column if not exists product_intro boolean not null default false;

create or replace function public.guard_reference_features() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon', 'service_role') and (case when tg_op = 'INSERT'
      then new.reference_context or new.reference_vision or new.message_corrections or new.product_intro
      else new.reference_context is distinct from old.reference_context or new.reference_vision is distinct from old.reference_vision
        or new.message_corrections is distinct from old.message_corrections or new.product_intro is distinct from old.product_intro end)
  then raise exception 'reference_features_require_admin_rpc'; end if;
  return new;
end $$;
drop trigger if exists reference_features_guard on public.businesses;
create trigger reference_features_guard before insert or update of reference_context, reference_vision, message_corrections, product_intro on public.businesses
  for each row execute function public.guard_reference_features();

create or replace function public.set_reference_feature(p_business uuid, p_user uuid, p_feature text, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare previous boolean; context_on boolean;
begin
  perform 1 from public.platform_admins where user_id = p_user for key share;
  if not found then raise exception 'unauthorized'; end if;
  if p_enabled is null or p_feature not in ('reference_context', 'reference_vision', 'message_corrections', 'product_intro') then raise exception 'invalid_choice'; end if;
  select case p_feature when 'reference_context' then reference_context when 'reference_vision' then reference_vision
      when 'product_intro' then product_intro else message_corrections end,
    reference_context into previous, context_on from public.businesses where id = p_business for update;
  if not found then raise exception 'unknown_business'; end if;
  -- Vision reads only references, so it needs them; turning references off turns vision off with it.
  if p_feature = 'reference_vision' and p_enabled and not context_on then raise exception 'reference_context_required'; end if;
  if previous is distinct from p_enabled then
    update public.businesses set
      reference_context = case when p_feature = 'reference_context' then p_enabled else reference_context end,
      reference_vision = case when p_feature = 'reference_vision' then p_enabled when p_feature = 'reference_context' and not p_enabled then false else reference_vision end,
      message_corrections = case when p_feature = 'message_corrections' then p_enabled else message_corrections end,
      product_intro = case when p_feature = 'product_intro' then p_enabled else product_intro end
      where id = p_business;
    insert into public.capability_events(business_id, agent, capability, point, outcome, reason, ref, mode)
      values (p_business, 'system', 'system.reference_features', 'configured', 'success',
        p_feature || ':' || case when p_enabled then 'on' else 'off' end, p_user::text, 'live');
  end if;
  return p_enabled;
end $$;
revoke all on function public.set_reference_feature(uuid, uuid, text, boolean), public.guard_reference_features() from public, anon, authenticated;
grant execute on function public.set_reference_feature(uuid, uuid, text, boolean) to service_role;

notify pgrst,'reload schema';
commit;
