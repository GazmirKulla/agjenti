-- The business's city for delivery fees (public_profile.location.placeId, an id of src/lib/places such as
-- "AL/tirane/tirane" or "XK/prishtine"). 20261219120000_location_delivery_fees reads it, but the profile check
-- still refused the key, so the owner could not save the city. Same function as live, with placeId allowed in
-- its id format (the app checks that the id names a place of the list).
create or replace function public.valid_business_profile(p jsonb)
 returns boolean
 language sql
 immutable
 set search_path to 'pg_catalog'
as $function$
 select coalesce(jsonb_typeof(p)='object' and p->'version'='1'::jsonb and length(p::text)<=20000
  and (p - array['version','identity','contacts','location','hours'])='{}'::jsonb
  and (not p ? 'identity' or (jsonb_typeof(p->'identity')='object' and ((p->'identity') - array['description','activity'])='{}'::jsonb))
  and (not p ? 'contacts' or (jsonb_typeof(p->'contacts')='object' and ((p->'contacts') - array['phone','email','website','socials'])='{}'::jsonb))
  and (not p ? 'location' or (jsonb_typeof(p->'location')='object' and ((p->'location') - array['address','lat','lng','maps_url','directions','placeId'])='{}'::jsonb
    and (not (p->'location') ? 'placeId' or jsonb_typeof(p->'location'->'placeId')='string' and (p->'location'->>'placeId') ~ '^(AL/[a-z0-9-]+/[a-z0-9-]+|(XK|MK)/[a-z0-9-]+)$')))
  and (not p ? 'hours' or (jsonb_typeof(p->'hours')='object' and ((p->'hours') - array['weekly','closed_days','exceptions','note'])='{}'::jsonb)), false)
$function$;
