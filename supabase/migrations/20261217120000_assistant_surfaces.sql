-- Assistant presentation surfaces (docs/research/generative-ui-architecture.md). Additive: one switch on businesses,
-- off by default, changed only through set_assistant_feature (platform admin), like set_reference_feature.
--   assistant_surfaces  the Assistant's order report shows the period's totals against the period before, then the
--                       chart (a composed surface); with it off the reply keeps the plain chart, exactly as before
-- No existing row, flag, table or job changes.
-- Rollback: drop function set_assistant_feature and guard_assistant_features (and its trigger), drop the column.

alter table public.businesses add column if not exists assistant_surfaces boolean not null default false;

create or replace function public.guard_assistant_features() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon', 'service_role') and (case when tg_op = 'INSERT'
      then new.assistant_surfaces
      else new.assistant_surfaces is distinct from old.assistant_surfaces end)
  then raise exception 'assistant_features_require_admin_rpc'; end if;
  return new;
end $$;
drop trigger if exists assistant_features_guard on public.businesses;
create trigger assistant_features_guard before insert or update of assistant_surfaces on public.businesses
  for each row execute function public.guard_assistant_features();

create or replace function public.set_assistant_feature(p_business uuid, p_user uuid, p_feature text, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare previous boolean;
begin
  perform 1 from public.platform_admins where user_id = p_user for key share;
  if not found then raise exception 'unauthorized'; end if;
  if p_enabled is null or p_feature not in ('assistant_surfaces') then raise exception 'invalid_choice'; end if;
  select assistant_surfaces into previous from public.businesses where id = p_business for update;
  if not found then raise exception 'unknown_business'; end if;
  if previous is distinct from p_enabled then
    update public.businesses set assistant_surfaces = p_enabled where id = p_business;
    insert into public.capability_events(business_id, agent, capability, point, outcome, reason, ref, mode)
      values (p_business, 'system', 'system.assistant_features', 'configured', 'success',
        p_feature || ':' || case when p_enabled then 'on' else 'off' end, p_user::text, 'live');
  end if;
  return p_enabled;
end $$;
revoke all on function public.set_assistant_feature(uuid, uuid, text, boolean), public.guard_assistant_features() from public, anon, authenticated;
grant execute on function public.set_assistant_feature(uuid, uuid, text, boolean) to service_role;
