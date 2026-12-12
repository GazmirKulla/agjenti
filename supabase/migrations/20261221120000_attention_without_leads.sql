-- Step 1 of removing leads (the idea is dropped until it is designed again): the waiting_lead detector is switched off
-- everywhere. Apply BEFORE the code that no longer knows the detector is deployed: record_attention_check refuses a check
-- that leaves out a detector the business has switched on (incomplete_detector_coverage), so the daily check of those
-- businesses would fail. The code running today works with the detector off.
--
-- Same effect as set_attention_detectors / set_attention_auto_reading for that one kind: the open episodes stop (nothing
-- is claimed to be resolved) and the item leaves the last check, so it is neither announced nor counted again. Saved dashboards lose the Leads page, its shortcut and its counters.
--
-- Rollback: switch the detector on again for a business from Bizneset -> Lejet (needs the previous code); the Leads page is
-- switched on again from the module settings.
begin;
set local lock_timeout = '5s';

update public.business_attention_episodes set stopped_at = clock_timestamp()
  where kind = 'waiting_lead' and resolved_at is null and stopped_at is null;
update public.business_attention_preferences p
  set last_items = coalesce((select jsonb_agg(x) from jsonb_array_elements(p.last_items) x where x->>'kind' <> 'waiting_lead'), '[]')
  where p.last_items @> '[{"kind":"waiting_lead"}]';
update public.businesses set attention_detectors = array_remove(attention_detectors, 'waiting_lead'),
    attention_detector_revision = attention_detector_revision + 1
  where 'waiting_lead' = any (attention_detectors);
update public.businesses set attention_auto_reading = array_remove(attention_auto_reading, 'waiting_lead')
  where 'waiting_lead' = any (attention_auto_reading);

-- Saved dashboards: the module, the shortcut to its page (which the new code no longer has) and its two counters.
update public.businesses b set dashboard_profile = b.dashboard_profile || (
    select coalesce(jsonb_object_agg(k, (select coalesce(jsonb_agg(x order by i), '[]') from jsonb_array_elements(b.dashboard_profile->k) with ordinality a(x, i)
      where x <> '"leads"' and x->>'href' is distinct from 'leads' and x->>'id' is distinct from 'new_leads' and x->>'id' is distinct from 'qualified')), '{}')
    from unnest(array['enabledModules', 'hiddenModules', 'navigationItems', 'mobileNavigationItems', 'primaryActions', 'widgets']) k
    where jsonb_typeof(b.dashboard_profile->k) = 'array')
  where b.dashboard_profile::text ~ '"leads"|"new_leads"';

commit;
