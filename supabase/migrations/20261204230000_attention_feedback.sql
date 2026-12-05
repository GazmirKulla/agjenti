-- What owners did with an attention item ("Për t'u ndjekur" on Kreu), and which items the evidence shows resolved.
-- Acknowledged (opened) is kept apart from useful: opening an item does not say it was worth showing.
-- Dismissed carries why (incorrect = a false positive, not_important = true but not worth attention); snoozed carries until when.
-- Resolved is never an owner click: the daily monitor records it when an item it showed leaves the evidence.
-- fingerprint = md5(title || E'\n' || detail) of the item as shown, so a dismissal holds only while the item is unchanged.
-- Deploy: apply before the release that writes it; the current release does not read it.
begin;

create table public.business_attention_feedback (
  id bigint generated always as identity primary key,
  business_id uuid not null references public.businesses(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  source_id text not null check (length(source_id) between 1 and 200),
  kind text not null check (length(kind) between 1 and 60),
  state text not null check (state in ('acknowledged', 'useful', 'dismissed', 'snoozed', 'resolved')),
  reason text check (reason in ('incorrect', 'not_important')),
  snoozed_until timestamptz,
  fingerprint text not null check (fingerprint ~ '^[0-9a-f]{32}$'),
  origin text not null default 'owner' check (origin in ('owner', 'evidence')),
  created_at timestamptz not null default clock_timestamp(),
  check ((state = 'dismissed') = (reason is not null)),
  check ((state = 'snoozed') = (snoozed_until is not null)),
  check ((origin = 'evidence') = (state = 'resolved'))
);
create index business_attention_feedback_latest on public.business_attention_feedback (business_id, user_id, source_id, created_at desc);
create index business_attention_feedback_recent on public.business_attention_feedback (created_at desc);

alter table public.business_attention_feedback enable row level security;
revoke all on public.business_attention_feedback from public, anon, authenticated;
grant all on public.business_attention_feedback to service_role;

-- The same check, now also: no notice for an item the owner dismissed (while unchanged) or snoozed (until then),
-- and a resolved record for each item of the last check that is no longer in the evidence.
create or replace function public.record_attention_check(p_business uuid, p_user uuid, p_items jsonb) returns integer
language plpgsql security definer set search_path = pg_catalog, pg_temp as $$
declare pref public.business_attention_preferences; item jsonb; previous jsonb; latest public.business_attention_feedback; n integer := 0;
begin
 if jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) > 100 then raise exception 'invalid_attention'; end if;
 select * into pref from public.business_attention_preferences where business_id = p_business and user_id = p_user and enabled for update;
 if not found or not exists(select 1 from public.business_users where business_id = p_business and user_id = p_user) then return 0; end if;
 for item in select jsonb_array_elements(p_items) loop
  if not exists(select 1 from jsonb_array_elements(pref.last_items) prior where prior = item) then
   select * into latest from public.business_attention_feedback
    where business_id = p_business and user_id = p_user and source_id = item->>'id' order by created_at desc, id desc limit 1;
   if not (found and ((latest.state = 'dismissed' and latest.fingerprint = md5(coalesce(item->>'title', '') || E'\n' || coalesce(item->>'detail', '')))
       or (latest.state = 'snoozed' and latest.snoozed_until > clock_timestamp()))) then
    insert into public.business_attention_events(business_id, user_id, source_id, title, detail, href)
    values(p_business, p_user, item->>'id', item->>'title', item->>'detail', item->>'href');
    n := n + 1;
   end if;
  end if;
 end loop;
 for previous in select jsonb_array_elements(coalesce(pref.last_items, '[]'::jsonb)) loop
  if previous->>'id' is not null and not exists(select 1 from jsonb_array_elements(p_items) current where current->>'id' = previous->>'id') then
   insert into public.business_attention_feedback(business_id, user_id, source_id, kind, state, fingerprint, origin)
   values(p_business, p_user, left(previous->>'id', 200), left(coalesce(previous->>'kind', 'unknown'), 60), 'resolved',
     md5(coalesce(previous->>'title', '') || E'\n' || coalesce(previous->>'detail', '')), 'evidence');
  end if;
 end loop;
 update public.business_attention_preferences set last_items = p_items, checked_at = clock_timestamp() where business_id = p_business and user_id = p_user;
 return n;
end $$;
revoke all on function public.record_attention_check(uuid, uuid, jsonb) from public, anon, authenticated;
grant execute on function public.record_attention_check(uuid, uuid, jsonb) to service_role;

notify pgrst, 'reload schema';
commit;
