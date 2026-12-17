-- Phone notifications for the business's own events (new order, new booking, a conversation the Agent stopped in),
-- not only for the Assistant's replies; one switch per topic for each member and business; and a queue drained
-- every minute instead of once a day (a daily run dropped most of them as older than six hours).
begin;

-- Topics a member can switch off. The event's own kind stays as it was (assistant, interrupted, order, ...).
alter table public.mobile_notification_events
 alter column conversation_id drop not null,
 alter column message_seq drop not null,
 add column if not exists topic text,
 add column if not exists subject_id uuid;
update public.mobile_notification_events set topic = case when kind = 'notice' then 'notice' else 'assistant' end where topic is null;
alter table public.mobile_notification_events alter column topic set not null;
alter table public.mobile_notification_events drop constraint if exists mobile_notification_events_topic_check;
alter table public.mobile_notification_events add constraint mobile_notification_events_topic_check
 check (topic in ('order','booking','handoff','assistant','notice'));
-- An Assistant event points at its conversation and message; a business event at its order, booking or conversation.
alter table public.mobile_notification_events drop constraint if exists mobile_notification_events_reference_check;
alter table public.mobile_notification_events add constraint mobile_notification_events_reference_check
 check ((conversation_id is not null and message_seq is not null) or subject_id is not null);

-- No row means on: a member who never opened the switches gets every topic.
create table if not exists public.mobile_notification_preferences (
 user_id uuid not null references auth.users(id) on delete cascade,
 business_id uuid not null references public.businesses(id) on delete cascade,
 topic text not null check (topic in ('order','booking','handoff','assistant','notice')),
 enabled boolean not null,
 updated_at timestamptz not null default now(),
 primary key (user_id, business_id, topic)
);
alter table public.mobile_notification_preferences enable row level security;
revoke all on public.mobile_notification_preferences from public, anon, authenticated;
grant all on public.mobile_notification_preferences to service_role;

create or replace function public.mobile_notification_wanted(p_user uuid, p_business uuid, p_topic text)
returns boolean language sql stable security definer set search_path = public as $$
 select coalesce((select enabled from mobile_notification_preferences where user_id = p_user and business_id = p_business and topic = p_topic), true);
$$;
revoke all on function public.mobile_notification_wanted(uuid, uuid, text) from public, anon, authenticated;

-- One event per member with a device who wants the topic, except the member who caused it (their own manual order,
-- their own test chat in the panel). A failure here is a lost notification, never a lost order or booking.
create or replace function public.queue_mobile_business_notification(p_business uuid, p_kind text, p_topic text, p_subject uuid, p_except uuid)
returns void language plpgsql security definer set search_path = public as $$
declare member uuid; event uuid;
begin
 for member in
  select distinct bu.user_id from business_users bu
  where bu.business_id = p_business and bu.user_id is distinct from p_except
   and exists (select 1 from mobile_devices d where d.user_id = bu.user_id)
   and mobile_notification_wanted(bu.user_id, p_business, p_topic)
 loop
  insert into mobile_notification_events(user_id, business_id, kind, topic, subject_id)
  values (member, p_business, p_kind, p_topic, p_subject) returning id into event;
  insert into mobile_notification_deliveries(event_id, token) select event, token from mobile_devices where user_id = member;
 end loop;
exception when others then
 raise warning 'mobile notification not queued: %', sqlstate;
end $$;
revoke all on function public.queue_mobile_business_notification(uuid, text, text, uuid, uuid) from public, anon, authenticated;

create or replace function public.queue_mobile_order_notification() returns trigger
language plpgsql security definer set search_path = public as $$
declare creator uuid;
begin
 -- A manual order records who entered it; an order from the owner's own panel chat has that chat's user.
 if coalesce(new.payload->>'createdBy', '') ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
  creator := (new.payload->>'createdBy')::uuid;
 elsif new.conversation_id is not null then
  select panel_user_id into creator from conversations where id = new.conversation_id;
 end if;
 perform queue_mobile_business_notification(new.business_id, 'order', 'order', new.id, creator);
 return new;
end $$;
revoke all on function public.queue_mobile_order_notification() from public, anon, authenticated;
drop trigger if exists mobile_order_notification on public.orders;
create trigger mobile_order_notification after insert on public.orders
 for each row execute function public.queue_mobile_order_notification();

create or replace function public.queue_mobile_booking_notification() returns trigger
language plpgsql security definer set search_path = public as $$
declare creator uuid;
begin
 if new.status not in ('pending', 'confirmed') then return new; end if;
 if new.conversation_id is not null then
  select panel_user_id into creator from conversations where id = new.conversation_id;
 end if;
 perform queue_mobile_business_notification(new.business_id, 'booking', 'booking', new.id, creator);
 return new;
end $$;
revoke all on function public.queue_mobile_booking_notification() from public, anon, authenticated;
drop trigger if exists mobile_booking_notification on public.bookings;
create trigger mobile_booking_notification after insert on public.bookings
 for each row execute function public.queue_mobile_booking_notification();

-- Every way the Agent stops in a conversation ends in status 'paused'. The sender reads why (pause-reason.ts) and drops
-- the pauses staff caused themselves (they replied, or paused it from the panel); the owner's own panel chat is never sent.
create or replace function public.queue_mobile_handoff_notification() returns trigger
language plpgsql security definer set search_path = public as $$
begin
 if new.status = 'paused' and old.status is distinct from 'paused' and new.panel_user_id is null then
  perform queue_mobile_business_notification(new.business_id, 'handoff', 'handoff', new.id, null);
 end if;
 return new;
end $$;
revoke all on function public.queue_mobile_handoff_notification() from public, anon, authenticated;
drop trigger if exists mobile_handoff_notification on public.conversations;
create trigger mobile_handoff_notification after update of status on public.conversations
 for each row execute function public.queue_mobile_handoff_notification();

-- The Assistant's replies and package notices: as before, now with their topic and the member's switch.
create or replace function public.queue_mobile_assistant_notification()
returns trigger language plpgsql security definer set search_path = public as $$
declare event uuid; owner_id uuid; business uuid; v_topic text;
begin
 if new.role <> 'assistant' or new.kind not in ('assistant','backend_outcome','interrupted','notice') then return new; end if;
 select owner_user_id, business_id into owner_id, business from assistant_conversations where id = new.conversation_id and deleted_at is null;
 if owner_id is null then return new; end if;
 v_topic := case when new.kind = 'notice' then 'notice' else 'assistant' end;
 if not mobile_notification_wanted(owner_id, business, v_topic) then return new; end if;
 insert into mobile_notification_events(user_id, business_id, conversation_id, message_seq, kind, topic)
 values (owner_id, business, new.conversation_id, new.seq, new.kind, v_topic)
 on conflict (conversation_id, message_seq) do nothing returning id into event;
 if event is not null then
  insert into mobile_notification_deliveries(event_id, token) select event, token from mobile_devices where user_id = owner_id;
 end if;
 return new;
end $$;

-- Drain the queue every minute (pg_cron, like the workflow queue), where the deployment's Vault holds the worker's
-- address and secret; elsewhere this is skipped and supabase/operations/workflow-worker-schedule.sql adds it.
do $$
begin
 if exists (select 1 from pg_extension where extname = 'pg_cron') and exists (select 1 from pg_extension where extname = 'pg_net')
  and exists (select 1 from vault.decrypted_secrets where name = 'agjenti_app_url' and length(decrypted_secret) > 0)
  and exists (select 1 from vault.decrypted_secrets where name = 'agjenti_cron_secret' and length(decrypted_secret) > 0) then
  perform cron.schedule('agjenti-mobile-notifications', '* * * * *', $job$
   select net.http_get(
    url := rtrim((select decrypted_secret from vault.decrypted_secrets where name='agjenti_app_url'),'/') || '/api/cron/mobile-notifications',
    headers := jsonb_build_object('Authorization','Bearer ' || (select decrypted_secret from vault.decrypted_secrets where name='agjenti_cron_secret')),
    timeout_milliseconds := 60000
   );
  $job$);
 end if;
exception when undefined_table or invalid_schema_name then
 raise notice 'mobile notifications not scheduled here: %', sqlstate;
end $$;

commit;
