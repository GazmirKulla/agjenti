-- Backfill conversation_referrals from the referrals already received with customer messages (docs/research/instagram-coverage-plan.md §7).
-- Requires 20261216120000_instagram_references.sql. NOT a migration: run only with separate approval, after the migration.
-- Source: the queued Instagram payloads (alone or in a batch) whose contextMetadata carries Meta's referral, bound to
-- the stored customer message with the same provider id, the same connection and business. Only identifiers and the ad
-- title are copied (as src/lib/instagram/referral.ts keeps them); never media URLs. Standalone referrals received before
-- the migration were never stored, so they cannot be recovered. Idempotent: (connection_id, event_key) on conflict do nothing.
-- Dry run: run only the `candidates` select at the bottom (read-only).
with payloads as (
  select q.business_id, q.connection_id, q.participant_id, p.payload
  from public.workflow_inbound_queue q
  cross join lateral (
    select q.payload as payload
    union all
    select b.value from jsonb_array_elements(case when jsonb_typeof(q.batch_payloads) = 'array' then q.batch_payloads else '[]'::jsonb end) b(value)
  ) p
  where q.channel = 'instagram' and q.operation_kind = 'inbound' and jsonb_typeof(p.payload->'contextMetadata'->'referral') = 'object'
), referrals as (
  select distinct on (x.connection_id, x.payload->>'externalMessageId')
    x.business_id, x.connection_id, x.participant_id, x.payload->>'externalMessageId' as mid, x.payload->>'timestamp' as at,
    x.payload->'contextMetadata'->'referral' as r
  from payloads x
  where coalesce(x.payload->>'externalMessageId', '') <> ''
  order by x.connection_id, x.payload->>'externalMessageId'
), candidates as (
  select r.business_id, r.connection_id, r.participant_id, m.conversation_id, m.id as message_id, left(r.mid, 300) as event_key,
    nullif(left(btrim(r.r->>'source'), 40), '') as source, nullif(left(btrim(r.r->>'type'), 40), '') as type,
    case when length(btrim(r.r->>'ref')) between 1 and 500 then btrim(r.r->>'ref') end as ref,
    case when (r.r->>'ad_id') ~ '^[0-9]{1,64}$' then r.r->>'ad_id' end as ad_id,
    case when length(btrim(r.r->'ads_context_data'->>'ad_title')) between 1 and 300 then btrim(r.r->'ads_context_data'->>'ad_title') end as ad_title,
    case when (r.r->'ads_context_data'->>'post_id') ~ '^[0-9]{1,64}$' then r.r->'ads_context_data'->>'post_id' end as post_id,
    coalesce(m.created_at, now()) as received_at
  from referrals r
  join public.messages m on m.business_id = r.business_id and m.instagram_connection_id = r.connection_id
    and m.external_message_id = r.mid and m.direction = 'inbound' and m.source = 'customer'
  -- The same scope the table's trigger enforces (check_conversation_referral): rows outside it are left out, not forced.
  join public.conversations c on c.id = m.conversation_id and c.business_id = r.business_id
    and c.instagram_connection_id = r.connection_id and c.instagram_participant_id = r.participant_id
)
-- APPLY (with approval only): replace the final select with
-- insert into public.conversation_referrals(business_id, connection_id, participant_id, conversation_id, message_id, event_key, standalone,
--   source, type, ref, ad_id, ad_title, post_id, received_at)
-- select business_id, connection_id, participant_id, conversation_id, message_id, event_key, false, source, type, ref, ad_id, ad_title, post_id, received_at
-- from candidates where source is not null or ref is not null or ad_id is not null or ad_title is not null or post_id is not null
-- on conflict (connection_id, event_key) do nothing;
select count(*) as rows, count(distinct conversation_id) as conversations, count(distinct business_id) as businesses,
  count(*) filter (where ad_id is not null) as with_ad_id, count(*) filter (where ad_title is not null) as with_title,
  count(*) filter (where post_id is not null) as with_post, count(*) filter (where ad_id is null and ad_title is null and ref is not null) as link_only
from candidates where source is not null or ref is not null or ad_id is not null or ad_title is not null or post_id is not null;
