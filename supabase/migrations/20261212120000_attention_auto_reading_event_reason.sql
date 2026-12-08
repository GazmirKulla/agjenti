-- Fix, additive (20261209120000 is applied): the audit event of set_attention_auto_reading joined the kinds with a
-- comma and wrote '' when switched off, and capability_events.reason allows only [A-Za-z0-9_.:-]+. Every change
-- of the switch failed and rolled back. The kinds are now joined with ':' and "off" is recorded as 'none'.
create or replace function public.set_attention_auto_reading(p_business uuid, p_user uuid, p_kinds text[])
returns text[] language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare selected text[]; previous text[];
begin
  perform 1 from public.platform_admins where user_id = p_user for key share;
  if not found then raise exception 'unauthorized'; end if;
  if p_kinds is null or array_position(p_kinds, null) is not null or not p_kinds <@ array['waiting_lead','unanswered_customer','stalled_order']
  then raise exception 'invalid_kinds'; end if;
  select array(select distinct k from unnest(p_kinds) k order by k) into selected;
  select attention_auto_reading into previous from public.businesses where id = p_business for update;
  if not found then raise exception 'unknown_business'; end if;
  if previous is distinct from selected then
    update public.businesses set attention_auto_reading = selected where id = p_business;
    insert into public.capability_events(business_id, agent, capability, point, outcome, reason, ref, mode)
      values (p_business, 'system', 'system.attention_auto_reading', 'configured', 'success', coalesce(nullif(array_to_string(selected, ':'), ''), 'none'), p_user::text, 'live');
  end if;
  return selected;
end $$;
revoke all on function public.set_attention_auto_reading(uuid, uuid, text[]) from public, anon, authenticated;
grant execute on function public.set_attention_auto_reading(uuid, uuid, text[]) to service_role;
