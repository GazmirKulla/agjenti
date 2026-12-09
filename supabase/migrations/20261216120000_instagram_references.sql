-- Instagram references (docs/research/instagram-coverage-plan.md). Additive: three switches that default off, two new
-- tables and one admin function. No existing row, flag, table or job changes.
--
-- 1. conversation_referrals: Meta's referral (an ad, an ig.me link) as it arrived, once. A referral that came with a
--    customer message keeps that message (message_id, standalone=false; event_key = the provider message id). A referral
--    that came alone (messaging_referral on an existing thread, or before the first message) is kept with the sender
--    and the account (standalone=true; event_key from the event itself), with the conversation that was open then, if
--    any, so it is never lost when no message follows. The unique (connection_id, event_key) makes a repeated webhook a
--    no-op. Only the identifiers and the ad title are kept, never the expiring media URLs. The conversation's first touch
--    and its later touches are derived (src/lib/conversations/conversation-origin.ts), not copied.
-- 2. reference_readings: the text reading of the business's OWN media (its story, its ad in stories, its post) when the
--    media has no text, so the same image is not read twice. Never the media itself, never a customer's photo or a
--    customer's story (those are read inside the turn and discarded). Each row expires (expires_at); expired rows are
--    ignored on read and removed by the next write for that business.
-- 3. Switches on businesses, off by default, changed only through set_reference_feature (platform admin), like
--    set_learning_feature:
--      reference_context    the live agent and the owner's reply suggestion read story replies, message replies and
--                           ads (with it off they read only shared posts, exactly as before)
--      reference_vision     a reading of an image when the reference has no text (and a customer photo only when the
--                           agent asks for it); needs reference_context
--      message_corrections  a customer's edit or deletion of a message an open process took a fact from reaches the
--                           agent; after the action started it only notifies staff
-- Rollback: drop function set_reference_feature, guard_reference_features and check_conversation_referral (and their triggers), drop tables
-- reference_readings and conversation_referrals, drop the three business columns.

alter table public.businesses add column if not exists reference_context boolean not null default false;
alter table public.businesses add column if not exists reference_vision boolean not null default false;
alter table public.businesses add column if not exists message_corrections boolean not null default false;

create or replace function public.guard_reference_features() returns trigger language plpgsql set search_path = pg_catalog, pg_temp as $$
begin
  if current_user in ('authenticated', 'anon', 'service_role') and (case when tg_op = 'INSERT'
      then new.reference_context or new.reference_vision or new.message_corrections
      else new.reference_context is distinct from old.reference_context or new.reference_vision is distinct from old.reference_vision
        or new.message_corrections is distinct from old.message_corrections end)
  then raise exception 'reference_features_require_admin_rpc'; end if;
  return new;
end $$;
drop trigger if exists reference_features_guard on public.businesses;
create trigger reference_features_guard before insert or update of reference_context, reference_vision, message_corrections on public.businesses
  for each row execute function public.guard_reference_features();

create or replace function public.set_reference_feature(p_business uuid, p_user uuid, p_feature text, p_enabled boolean)
returns boolean language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare previous boolean; context_on boolean;
begin
  perform 1 from public.platform_admins where user_id = p_user for key share;
  if not found then raise exception 'unauthorized'; end if;
  if p_enabled is null or p_feature not in ('reference_context', 'reference_vision', 'message_corrections') then raise exception 'invalid_choice'; end if;
  select case p_feature when 'reference_context' then reference_context when 'reference_vision' then reference_vision else message_corrections end,
    reference_context into previous, context_on from public.businesses where id = p_business for update;
  if not found then raise exception 'unknown_business'; end if;
  -- Vision reads only references, so it needs them; turning references off turns vision off with it.
  if p_feature = 'reference_vision' and p_enabled and not context_on then raise exception 'reference_context_required'; end if;
  if previous is distinct from p_enabled then
    update public.businesses set
      reference_context = case when p_feature = 'reference_context' then p_enabled else reference_context end,
      reference_vision = case when p_feature = 'reference_vision' then p_enabled when p_feature = 'reference_context' and not p_enabled then false else reference_vision end,
      message_corrections = case when p_feature = 'message_corrections' then p_enabled else message_corrections end
      where id = p_business;
    insert into public.capability_events(business_id, agent, capability, point, outcome, reason, ref, mode)
      values (p_business, 'system', 'system.reference_features', 'configured', 'success',
        p_feature || ':' || case when p_enabled then 'on' else 'off' end, p_user::text, 'live');
  end if;
  return p_enabled;
end $$;
revoke all on function public.set_reference_feature(uuid, uuid, text, boolean), public.guard_reference_features() from public, anon, authenticated;
grant execute on function public.set_reference_feature(uuid, uuid, text, boolean) to service_role;

create table if not exists public.conversation_referrals (
  id uuid primary key default gen_random_uuid(),
  business_id uuid not null references public.businesses(id) on delete cascade,
  connection_id uuid not null references public.instagram_connections(id) on delete cascade,
  participant_id text not null check (length(participant_id) between 1 and 128),
  conversation_id uuid,
  message_id uuid references public.messages(id) on delete set null,
  event_key text not null check (length(event_key) between 1 and 300),
  standalone boolean not null,
  source text check (source is null or length(source) <= 40),
  type text check (type is null or length(type) <= 40),
  ref text check (ref is null or length(ref) <= 500),
  ad_id text check (ad_id is null or length(ad_id) <= 64),
  ad_title text check (ad_title is null or length(ad_title) <= 300),
  post_id text check (post_id is null or length(post_id) <= 64),
  received_at timestamptz not null,
  created_at timestamptz not null default now(),
  -- A referral with a message names it; a standalone one has none (a later message deletion nulls the link, so only
  -- the standalone direction is a hard rule).
  check (not standalone or message_id is null),
  -- The conversation is this business's (the platform's composite key, as process_checkpoints and reply_suggestions).
  foreign key (business_id, conversation_id) references public.conversations(business_id, id) on delete set null (conversation_id)
);

-- The rest of the scope, on every write: the connection is this business's; the conversation is this connection's
-- thread with this participant; the message is a customer message of that conversation on that connection. A server
-- bug or a forged id therefore cannot tie one business's referral to another business's records.
create or replace function public.check_conversation_referral() returns trigger language plpgsql security definer
  set search_path = pg_catalog, pg_temp as $$
begin
  -- A deleted message or conversation only clears its id (on delete set null): nothing new to check.
  if tg_op = 'UPDATE' and new.business_id = old.business_id and new.connection_id = old.connection_id
    and (new.conversation_id is null or new.conversation_id = old.conversation_id) and (new.message_id is null or new.message_id = old.message_id) then
    return new;
  end if;
  perform 1 from public.instagram_connections where id = new.connection_id and business_id = new.business_id;
  if not found then raise exception 'referral_scope_mismatch' using detail = 'connection'; end if;
  if new.conversation_id is not null then
    perform 1 from public.conversations where id = new.conversation_id and business_id = new.business_id
      and instagram_connection_id = new.connection_id and instagram_participant_id = new.participant_id;
    if not found then raise exception 'referral_scope_mismatch' using detail = 'conversation'; end if;
  end if;
  if new.message_id is not null then
    perform 1 from public.messages where id = new.message_id and business_id = new.business_id and conversation_id = new.conversation_id
      and instagram_connection_id = new.connection_id and direction = 'inbound' and source = 'customer';
    if not found then raise exception 'referral_scope_mismatch' using detail = 'message'; end if;
  end if;
  return new;
end $$;
revoke all on function public.check_conversation_referral() from public, anon, authenticated;
drop trigger if exists conversation_referrals_scope on public.conversation_referrals;
create trigger conversation_referrals_scope before insert or update on public.conversation_referrals
  for each row execute function public.check_conversation_referral();
create unique index if not exists conversation_referrals_event on public.conversation_referrals(connection_id, event_key);
create index if not exists conversation_referrals_conversation on public.conversation_referrals(business_id, conversation_id);
create index if not exists conversation_referrals_participant on public.conversation_referrals(connection_id, participant_id, received_at);
create index if not exists conversation_referrals_message on public.conversation_referrals(message_id) where message_id is not null;
alter table public.conversation_referrals enable row level security;
revoke all on public.conversation_referrals from public, authenticated;
revoke all on public.conversation_referrals from anon;
revoke all on public.conversation_referrals from service_role;
grant select on public.conversation_referrals to authenticated;
grant select, insert on public.conversation_referrals to service_role;
drop policy if exists "tenant select referrals" on public.conversation_referrals;
create policy "tenant select referrals" on public.conversation_referrals
  for select to authenticated using (public.is_business_member(business_id));

create table if not exists public.reference_readings (
  business_id uuid not null references public.businesses(id) on delete cascade,
  media_key text not null check (length(media_key) between 1 and 200),
  reading text not null check (length(reading) between 1 and 2000),
  model text not null check (length(model) between 1 and 100),
  created_at timestamptz not null default now(),
  expires_at timestamptz not null,
  primary key (business_id, media_key),
  check (expires_at > created_at)
);
create index if not exists reference_readings_expiry on public.reference_readings(business_id, expires_at);
alter table public.reference_readings enable row level security;
revoke all on public.reference_readings from public, anon, authenticated;
revoke all on public.reference_readings from service_role;
grant select, insert, update, delete on public.reference_readings to service_role;
