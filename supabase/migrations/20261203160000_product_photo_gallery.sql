-- Several photos per product, each with its own title. products.photos is the product's gallery in order:
-- [{"url": "https://…", "title": "…"}]. The first photo is the cover, and image_url always equals its url, so
-- everything that reads image_url (the catalog, imports, Instagram and website sync, the photo the Agent sends
-- with a presented product) keeps working unchanged.
--
-- * keep_product_photos (trigger): a write that changes photos sets image_url from the first photo; a write that
--   changes only image_url (an import, a sync, an older client) replaces or removes the cover in photos. A
--   malformed gallery is refused.
-- * attach_workflow_reply_media: the Agent's reply may now carry up to 5 photos, given as {productId, url}; each
--   url must be one of that active product's own photos. A bare product id still means its cover.
--
-- Rollback: recreate attach_workflow_reply_media from 20261117150000_agent_product_photos.sql, then
-- drop trigger keep_product_photos on public.products, drop function public.keep_product_photos(),
-- alter table public.products drop column photos.
begin;
set local lock_timeout='5s';

alter table public.products add column if not exists photos jsonb not null default '[]'::jsonb;

create or replace function public.keep_product_photos() returns trigger language plpgsql set search_path=public as $$
declare item jsonb; cover text; rest jsonb;
begin
 if jsonb_typeof(new.photos) is distinct from 'array' then raise exception 'invalid_photos'; end if;
 if (tg_op='UPDATE' and new.photos is not distinct from old.photos and new.image_url is distinct from old.image_url)
  or (tg_op='INSERT' and jsonb_array_length(new.photos)=0) then
  -- Only image_url was written: it is the cover. The other photos stay. A link that is not a web address
  -- stays in image_url as written (as before this migration) and is not a gallery photo.
  rest:=coalesce((select jsonb_agg(value order by n) from jsonb_array_elements(new.photos) with ordinality x(value,n) where n>1),'[]'::jsonb);
  cover:=nullif(btrim(coalesce(new.image_url,'')),'');
  if cover is not null and (cover !~ '^https?://[^[:space:]]+$' or length(cover)>2000) then
   new.photos:=rest;
   return new;
  end if;
  new.photos:=case when cover is null then rest else jsonb_build_array(jsonb_build_object('url',cover,'title','')) || rest end;
 end if;
 if jsonb_array_length(new.photos)>12 then raise exception 'invalid_photos'; end if;
 for item in select value from jsonb_array_elements(new.photos) loop
  if jsonb_typeof(item) is distinct from 'object' or jsonb_typeof(item->'url') is distinct from 'string' or jsonb_typeof(item->'title') is distinct from 'string'
   or (select count(*) from jsonb_object_keys(item))<>2
   or item->>'url' !~ '^https?://[^[:space:]]+$' or length(item->>'url')>2000 or length(item->>'title')>120 then raise exception 'invalid_photos'; end if;
 end loop;
 new.image_url:=new.photos->0->>'url';
 return new;
end $$;
revoke all on function public.keep_product_photos() from public,anon,authenticated;

drop trigger if exists keep_product_photos on public.products;
create trigger keep_product_photos before insert or update of photos,image_url on public.products
 for each row execute function public.keep_product_photos();

-- Existing photos become the first photo of each gallery, without a title.
update public.products set photos=jsonb_build_array(jsonb_build_object('url',btrim(image_url),'title',''))
 where nullif(btrim(coalesce(image_url,'')),'') is not null and photos='[]'::jsonb
   and btrim(image_url) ~ '^https?://[^[:space:]]+$' and length(btrim(image_url))<=2000;

create or replace function public.attach_workflow_reply_media(p_business uuid,p_job bigint,p_token uuid,p_products jsonb)
 returns jsonb language plpgsql security definer set search_path=public as $$
declare j workflow_inbound_queue; item jsonb; product uuid; url text; normalized jsonb:='[]'::jsonb; gallery jsonb; cover text;
begin
 select * into j from workflow_inbound_queue where id=p_job and business_id=p_business and lease_token=p_token for update;
 if not found or j.operation_kind is distinct from 'inbound' or j.status<>'prepared' or j.send_started_at is not null
  or j.leased_until is null or j.leased_until<=clock_timestamp() then raise exception 'lease_lost'; end if;
 -- The first decision for a prepared reply is final; a replayed turn never changes what is sent.
 if j.reply_media is not null then return j.reply_media; end if;
 if jsonb_typeof(p_products) is distinct from 'array' or jsonb_array_length(p_products) not between 1 and 5 then raise exception 'invalid_reply_media'; end if;
 for item in select value from jsonb_array_elements(p_products) loop
  -- A bare product id is that product's cover; {productId, url} is one of its own photos.
  if jsonb_typeof(item)='string' then product:=null; url:=null;
   if item#>>'{}' !~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then raise exception 'invalid_reply_media'; end if;
   product:=(item#>>'{}')::uuid;
  elsif jsonb_typeof(item)='object' and jsonb_typeof(item->'productId')='string' and jsonb_typeof(item->'url')='string'
   and item->>'productId' ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
   product:=(item->>'productId')::uuid; url:=btrim(item->>'url');
  else raise exception 'invalid_reply_media'; end if;
  select photos,btrim(image_url) into gallery,cover from products where id=product and business_id=p_business and is_active and archived_at is null;
  if not found then raise exception 'invalid_reply_media'; end if;
  if url is null then url:=cover;
  elsif not exists(select 1 from jsonb_array_elements(coalesce(gallery,'[]'::jsonb)) g where btrim(g->>'url')=url) then raise exception 'invalid_reply_media'; end if;
  if url is null or url !~ '^https://[^[:space:]]+$' or length(url)>2000 then raise exception 'invalid_reply_media'; end if;
  if normalized @> jsonb_build_array(jsonb_build_object('url',url)) then raise exception 'invalid_reply_media'; end if;
  normalized:=normalized||jsonb_build_array(jsonb_build_object('kind','image','productId',product::text,'url',url));
 end loop;
 update workflow_inbound_queue set reply_media=normalized where id=p_job;
 return normalized;
end $$;
revoke all on function public.attach_workflow_reply_media(uuid,bigint,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.attach_workflow_reply_media(uuid,bigint,uuid,jsonb) to service_role;

commit;
