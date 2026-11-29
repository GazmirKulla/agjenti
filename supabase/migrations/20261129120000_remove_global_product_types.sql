-- Removes the global "Llojet e produkteve" / "Shablloni i porosisë" mechanism.
--
-- What the agent asks when a customer orders is read from the product itself: its active variants
-- (real choices), the choice lists kept on it and the business's customer questions turned on for it
-- (text or photo). Workflows a business published or linked to a product stay as they are.
--
-- 1. A requirement kept only in a global template (a text or photo step, or a choice with values) is
--    copied to the product as a customer question of its business (businesses.product_fields, ask=true,
--    and products.attributes[key]=true), when the automatic process would otherwise lose it: the product
--    has no linked workflow, is not from the website catalog, and its business has no published visual
--    workflow. A choice is not copied when the product has variants or choice lists of its own.
-- 2. Product writers, imports, the business discovery and order submission stop reading or writing the
--    template; activation needs only a usable price and currency, as the catalog already did.
-- 3. order_items.product_type_key stays as the historical record of the template an older order used
--    ("standard", "variants"…); no new order writes it. orders.payload of older orders is not rewritten.
-- 4. Triggers that assigned a template automatically, products.product_type_id,
--    knowledge_entries.product_type_id and the tables product_types/product_type_steps are dropped.
--    A business whose setup was tested keeps that state: the setup signature no longer includes the template.
--
-- Deploy: apply before the application release that stops sending productTypeId (submit_process_order
-- of this migration ignores it; the previous one rejects its absence).
-- Rollback: restore from the pre-migration backup (the dropped tables and columns hold the only copy of the
-- templates); the functions can be recreated from the migrations they come from (20261128130000 and earlier).
begin;

-- Working data lives in a private schema dropped at the end, not in temporary tables: a SQL editor or a
-- pooled connection may not keep one session (or one transaction) across the statements of this file.
drop schema if exists migration_20261129 cascade;
create schema migration_20261129;
revoke all on schema migration_20261129 from public;

-- Businesses whose current setup was tested, to keep them tested under the new signature.
create table migration_20261129.tested_setup as
 select b.id business_id from public.businesses b where coalesce((public.business_setup_status(b.id)->>'tested')::boolean,false);

-- 1. Template requirements that exist nowhere else.
create table migration_20261129.template_questions as
select p.id product_id, p.business_id, t.external_key template, s.position,
  case s.kind when 'choice' then 'select' else s.kind end field_type,
  left(regexp_replace(btrim(coalesce(nullif(s.config->>'label',''), s.key)), '\s+', ' ', 'g'), 40) label,
  case when s.kind='choice' then (select jsonb_agg(left(btrim(o#>>'{}'),60)) from jsonb_array_elements(s.config->'options') o
    where jsonb_typeof(o)='string' and btrim(o#>>'{}')<>'') end options,
  null::text field_key
from public.products p
join public.product_types t on t.id=p.product_type_id
join public.product_type_steps s on s.product_type_id=t.id
where p.workflow_id is null and p.archived_at is null
  and p.source is distinct from 'linked' and p.external_spec is null
  and not exists(select 1 from public.visual_workflows w where w.business_id=p.business_id and w.enabled and w.published_version_id is not null)
  and (s.kind in ('text','photo')
    or s.kind='choice' and jsonb_typeof(s.config->'options')='array' and jsonb_array_length(s.config->'options')>0
      and not exists(select 1 from public.product_variants v where v.product_id=p.id and v.is_active)
      and not exists(select 1 from jsonb_each(p.attributes) a where jsonb_typeof(a.value)='array'));
delete from migration_20261129.template_questions where label='' or field_type='select' and coalesce(jsonb_array_length(options),0)=0;

-- One customer question per business and label/type: an existing question of the business is reused.
do $$
declare q record; existing jsonb; fields jsonb; k text; base text; n integer;
begin
 for q in select distinct business_id, label, field_type, options from migration_20261129.template_questions order by business_id, label loop
  select product_fields into fields from public.businesses where id=q.business_id for update;
  select f into existing from jsonb_array_elements(fields) f
   where lower(f->>'label')=lower(q.label) and f->>'type'=q.field_type and (f->>'ask')::boolean is true limit 1;
  if existing is not null then
   k:=existing->>'key';
  else
   base:=left(regexp_replace(regexp_replace(regexp_replace(translate(lower(q.label),'ëçáàâäéèêíìîïóòôöúùûüñ','eeaaaaeeeiiiioooouuuun'),
     '[^a-z0-9]+','_','g'),'^[^a-z]+',''),'_+$',''),36);
   if base='' then base:='pyetja'; end if;
   k:=base; n:=1;
   while exists(select 1 from jsonb_array_elements(fields) f where f->>'key'=k)
     or exists(select 1 from public.products p where p.business_id=q.business_id and p.attributes ? k) loop
    n:=n+1; k:=base||'_'||n;
   end loop;
   fields:=fields||jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('key',k,'label',q.label,'type',q.field_type,'ask',true,'options',q.options)));
   if jsonb_array_length(fields)>24 then raise exception 'legacy_template_migration: business % has no room for customer question "%"', q.business_id, q.label; end if;
   update public.businesses set product_fields=fields where id=q.business_id;
  end if;
  update migration_20261129.template_questions set field_key=k
   where business_id=q.business_id and label=q.label and field_type=q.field_type and options is not distinct from q.options;
 end loop;
end $$;

-- The product uses the question; a module switched off later must not lose the product's requirement.
alter table public.products disable trigger module_entitlement_guard;
update public.products p set attributes=p.attributes||m.used
from (select product_id, jsonb_object_agg(field_key, true) used from migration_20261129.template_questions group by product_id) m
where p.id=m.product_id and exists(select 1 from jsonb_each(m.used) u where not coalesce((p.attributes->u.key)='true'::jsonb,false));
alter table public.products enable trigger module_entitlement_guard;

do $$ begin
 raise notice 'legacy_template_migration: % product requirements on % products, % businesses',
  (select count(*) from migration_20261129.template_questions), (select count(distinct product_id) from migration_20261129.template_questions),
  (select count(distinct business_id) from migration_20261129.template_questions);
end $$;

-- 2. Writers and order submission without the template.
CREATE OR REPLACE FUNCTION public.product_business_setup_status(p_business_id uuid)
 RETURNS jsonb
 LANGUAGE sql
 STABLE
 SET search_path TO 'public'
AS $function$
with products as (
  select p.*,
    (length(btrim(p.name)) > 0 and p.price_amount >= 0 and length(btrim(p.currency)) > 0) as usable,
    (
      exists (
        select 1
        from public.workflows w
        where w.id = p.workflow_id
          and w.business_id = p.business_id
          and exists (select 1 from public.workflow_steps s where s.workflow_id = w.id)
          and exists (
            select 1 from public.workflow_steps s
            where s.workflow_id = w.id
              and s.kind = 'customer'
              and s.position = (
                select max(last_step.position)
                from public.workflow_steps last_step
                where last_step.workflow_id = w.id
              )
          )
      )
    ) as configured
  from public.products p
  where p.business_id = p_business_id
    and p.is_active
), config as (
  select md5(jsonb_build_object(
    'products', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'id', p.id,
          'name', p.name,
          'price_amount', p.price_amount,
          'currency', p.currency,
          'workflow_id', p.workflow_id,
          'is_active', p.is_active,
          'sku', p.sku
        ) order by p.id
      ), '[]'::jsonb)
      from public.products p
      where p.business_id = p_business_id
        and p.is_active
    ),
    'agents', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'id', a.id,
          'instructions', a.instructions,
          'is_active', a.is_active
        ) order by a.id
      ), '[]'::jsonb)
      from public.ai_agents a
      where a.business_id = p_business_id
        and a.is_active
    ),
    'steps', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'workflow_id', s.workflow_id,
          'key', s.key,
          'kind', s.kind,
          'position', s.position
        ) order by s.workflow_id, s.position
      ), '[]'::jsonb)
      from public.workflow_steps s
      join public.workflows w on w.id = s.workflow_id
      where w.business_id = p_business_id
    ),
    'knowledge', (
      select coalesce(jsonb_agg(
        jsonb_build_object(
          'id', k.id,
          'title', k.title,
          'body', k.body,
          'intent_key', k.intent_key
        ) order by k.id
      ), '[]'::jsonb)
      from public.knowledge_entries k
      where k.business_id = p_business_id
        and k.is_active
    )
  )::text) as signature
)
select jsonb_build_object(
  'connected', exists(
    select 1 from public.instagram_connections
    where business_id = p_business_id
      and status = 'connected'
      and (expires_at is null or expires_at > now())
  ),
  'productCount', (select count(*) from products),
  'usableProducts', (select count(*) from products where usable),
  'unconfiguredProducts', (select count(*) from products where not configured),
  'agentReady', exists(
    select 1 from public.ai_agents
    where business_id = p_business_id
      and is_active
      and length(btrim(instructions)) > 0
  ),
  'signature', config.signature,
  'tested', coalesce(
    (
      select tested_signature = config.signature
      from public.business_setup
      where business_id = p_business_id
    ),
    false
  ),
  'launched', exists(
    select 1 from public.business_setup
    where business_id = p_business_id
      and launched_at is not null
  )
) from config;
$function$
;

CREATE OR REPLACE FUNCTION public.apply_product_csv_import_before_actions(p_business uuid, p_user uuid, p_id uuid, p_rows jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare item jsonb; patch jsonb; variant jsonb; old products; saved products; receipt product_import_receipts; n integer:=0; ids uuid[]:='{}';
begin
 perform 1 from businesses where id=p_business and catalog_source='internal' for update;
 if not found or not (exists(select 1 from business_users where business_id=p_business and user_id=p_user) or exists(select 1 from platform_admins where user_id=p_user)) then raise exception 'unauthorized'; end if;
 select * into receipt from product_import_receipts where id=p_id;
 if found then
  if receipt.business_id<>p_business or receipt.user_id<>p_user or receipt.changes<>p_rows then raise exception 'invalid_receipt'; end if;
  return receipt.result_count;
 end if;
 if p_id is null or jsonb_typeof(p_rows) is distinct from 'array' or jsonb_array_length(p_rows) not between 1 and 100 then raise exception 'invalid_import'; end if;
 for item in select value from jsonb_array_elements(p_rows) loop
  -- A change from a preview made before global order templates were removed is not a product field.
  patch:=(item->'patch')-'product_type_id'; old:=null;
  if jsonb_typeof(patch) is distinct from 'object' or exists(select 1 from jsonb_object_keys(patch) k where k not in ('name','sku','price_amount','currency','description','image_url','workflow_id','attributes','price_mode','price_max','price_unit')) then raise exception 'invalid_fields'; end if;
  if patch ? 'attributes' and (jsonb_typeof(patch->'attributes') is distinct from 'object' or octet_length((patch->'attributes')::text)>8192) then raise exception 'invalid_attributes'; end if;
  if item ? 'variants' and (jsonb_typeof(item->'variants') is distinct from 'array' or jsonb_array_length(item->'variants')>100) then raise exception 'invalid_variants'; end if;
  if item->>'id' is not null then
   select * into old from products where id=(item->>'id')::uuid and business_id=p_business for update;
   if old.id is null or exists(select 1 from jsonb_each(item->'before') e where case when e.key='updated_at' then old.updated_at is distinct from (e.value#>>'{}')::timestamptz else (to_jsonb(old)->e.key) is distinct from e.value end) then raise exception 'stale_product'; end if;
   if old.id=any(ids) then raise exception 'duplicate_product'; end if;
   ids:=array_append(ids,old.id);
  elsif exists(select 1 from products where business_id=p_business and (lower(btrim(sku))=lower(btrim(patch->>'sku')) or lower(btrim(name))=lower(btrim(patch->>'name')))) then raise exception 'stale_catalog';
  end if;
  if patch ? 'name' and (length(btrim(patch->>'name')) not between 2 and 180) then raise exception 'invalid_name'; end if;
  if patch ? 'price_amount' and ((patch->>'price_amount')::numeric < 0 or (patch->>'price_amount')::numeric > 9999999999.99) then raise exception 'invalid_price'; end if;
  if patch ? 'currency' and (patch->>'currency') !~ '^[A-Z]{3}$' then raise exception 'invalid_currency'; end if;
  if patch ? 'workflow_id' and not exists(select 1 from workflows where id=(patch->>'workflow_id')::uuid and business_id=p_business) then raise exception 'foreign_workflow'; end if;
  if old.id is not null then
   update products set name=case when patch ? 'name' then patch->>'name' else name end,
    sku=case when patch ? 'sku' then patch->>'sku' else sku end,
    price_amount=case when patch ? 'price_amount' then (patch->>'price_amount')::numeric else price_amount end,
    currency=case when patch ? 'currency' then patch->>'currency' else currency end,
    description=case when patch ? 'description' then patch->>'description' else description end,
    image_url=case when patch ? 'image_url' then patch->>'image_url' else image_url end,
    workflow_id=case when patch ? 'workflow_id' then (patch->>'workflow_id')::uuid else workflow_id end,
    attributes=case when patch ? 'attributes' then attributes||(patch->'attributes') else attributes end,
    price_mode=case when patch ? 'price_mode' then patch->>'price_mode' else price_mode end,
    price_max=case when patch ? 'price_max' then (patch->>'price_max')::numeric else price_max end,
    price_unit=case when patch ? 'price_unit' then nullif(btrim(patch->>'price_unit'),'') else price_unit end,
    updated_at=clock_timestamp() where id=old.id and business_id=p_business returning * into saved;
  else
   if nullif(btrim(patch->>'name'),'') is null then raise exception 'missing_name'; end if;
   insert into products(business_id,name,sku,price_amount,currency,description,image_url,workflow_id,is_active,source,attributes,price_mode,price_max,price_unit)
    values(p_business,patch->>'name',patch->>'sku',(patch->>'price_amount')::numeric,coalesce(patch->>'currency','ALL'),patch->>'description',patch->>'image_url',(patch->>'workflow_id')::uuid,false,'manual',coalesce(patch->'attributes','{}'::jsonb),coalesce(patch->>'price_mode','fixed'),(patch->>'price_max')::numeric,nullif(btrim(patch->>'price_unit'),'')) returning * into saved;
  end if;
  -- Variants from the same rows: one per option combination, updated in place when it already exists.
  for variant in select value from jsonb_array_elements(coalesce(item->'variants','[]'::jsonb)) loop
   perform public.assert_product_variant(variant);
   insert into product_variants(business_id,product_id,options,sku,price_amount,is_active)
    values(p_business,saved.id,variant->'options',nullif(btrim(variant->>'sku'),''),(variant->>'price_amount')::numeric,true)
    on conflict(product_id,options) do update set sku=coalesce(excluded.sku,product_variants.sku),
     price_amount=coalesce(excluded.price_amount,product_variants.price_amount),is_active=true,updated_at=clock_timestamp();
  end loop;
  n:=n+1;
 end loop;
 insert into product_import_receipts(id,business_id,user_id,changes,result_count) values(p_id,p_business,p_user,p_rows,n);
 return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.assert_order_workflow_ready(p_business uuid, p_product uuid, p_source jsonb, p_order jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
 snapshot jsonb:=p_source#>'{processes,order,snapshot}';
 live boolean:=coalesce(p_source#>>'{context,execution,factOwner}','order')='order';
 source_order jsonb; source_execution jsonb; source_visual jsonb; visual jsonb:=p_order->'visual';
 linear jsonb; source_linear jsonb; g jsonb; f jsonb; binding jsonb; version public.linear_workflow_versions;
 linked_workflow uuid; facts jsonb; workflow_key jsonb; binding_key jsonb; found_path boolean:=false;
begin
 source_order:=case when live then p_source else snapshot end;
 source_execution:=case when live then p_source#>'{context,execution}' else snapshot->'execution' end;
 source_visual:=case when snapshot is not null and not (live and coalesce(p_source#>>'{processes,active}','')='order'
  and p_source#>'{processes,auxiliary}' is null) then snapshot->'visual' else p_source->'visual' end;
 source_linear:=coalesce(source_execution->'linear',source_order->'linearSnapshot');
 linear:=coalesce(p_order#>'{context,execution,linear}',p_order->'linearSnapshot');
 if source_order->>'product_id' is distinct from p_product::text
  or source_execution->'orderReview' is distinct from p_order#>'{context,execution,orderReview}'
  or source_execution->>'orderConfirmed' is distinct from 'true'
  or source_execution->'orderTerms' is distinct from p_order#>'{context,execution,orderTerms}'
  or source_linear is distinct from linear
  or source_visual->>'versionId' is distinct from visual->>'versionId'
  or source_visual->>'nodeId' is distinct from visual->>'nodeId'
  or source_visual->'visited' is distinct from visual->'visited'
  or source_visual->'binding' is distinct from visual->'binding'
  or source_visual->'branchPorts' is distinct from visual->'branchPorts'
  or source_order->>'orderWorkflowSnapshot' is distinct from p_order->>'orderWorkflowSnapshot'
  then raise exception 'workflow_not_ready'; end if;

 if visual is not null and visual<>'null'::jsonb then
  -- Old immutable pins remain valid after republish, but explicit disable stops new actions.
  select v.graph into g from public.visual_workflow_versions v
   join public.visual_workflows w on w.business_id=v.business_id and w.enabled and w.published_version_id is not null
   where v.business_id=p_business and v.id::text=visual->>'versionId' for share of w;
  if not found or not public.valid_visual_graph(g,true)
   or not exists(select 1 from jsonb_array_elements(g->'nodes') n where n->>'id'=visual->>'nodeId')
   or jsonb_typeof(visual->'visited') is distinct from 'array' then raise exception 'workflow_not_ready'; end if;
  binding:=visual->'binding';
  if g->>'version'='1' then
   found_path:=binding is null and exists(select 1 from jsonb_array_elements(g->'nodes') n
    where n->>'kind'='product' and visual->'visited' ? (n->>'id'));
  else
   for f in select value from jsonb_array_elements(g->'flows') loop
    if jsonb_array_length(coalesce(f->'serviceIds','[]'::jsonb))>0 then continue; end if;
    if jsonb_array_length(coalesce(f->'productIds','[]'::jsonb))>0 and not (f->'productIds' ? p_product::text) then continue; end if;
    if binding is not null and (binding->>'flowId' is distinct from f->>'id' or binding#>>'{entity,kind}' is distinct from 'product'
      or binding#>>'{entity,id}' is distinct from p_product::text or not coalesce(f->'productIds' ? p_product::text,false)) then continue; end if;
    if (f->>'kind'='order' or (f->>'kind'='custom' and jsonb_array_length(coalesce(f->'productIds','[]'::jsonb))>0)
     or exists(select 1 from jsonb_array_elements(g->'nodes') n where n->>'kind'='product' and f->'nodeIds' ? (n->>'id')))
     and exists(select 1 from jsonb_array_elements_text(f->'nodeIds') id where visual->'visited' ? id) then found_path:=true; exit; end if;
   end loop;
  end if;
  if not found_path then raise exception 'workflow_not_ready'; end if;
 else
  -- Drafts live separately. Only a tenant-owned immutable linear version with
  -- identical steps and the current product binding is executable. A sealed-only
  -- legacy token cannot be decoded/verified here and must fail closed, not fallback.
  select workflow_id into linked_workflow from public.products where id=p_product and business_id=p_business;
  select * into version from public.linear_workflow_versions where business_id=p_business
   and workflow_id=linked_workflow and workflow_id::text=linear->>'id' and id::text=linear->>'versionId';
  if not found or version.steps is distinct from linear->'steps'
   or not public.valid_linear_definition(jsonb_build_object('name',version.name,'steps',version.steps))
   then raise exception 'workflow_not_ready'; end if;
 end if;

 -- W2 confirmation equality key includes the exact workflow version and binding.
 -- Compare JSON, not serialization whitespace or a new client readiness flag.
 begin facts:=(p_order#>>'{context,execution,orderReview,factsKey}')::jsonb;
 exception when invalid_text_representation then raise exception 'confirmation_required'; end;
 workflow_key:=jsonb_build_array(visual->>'versionId',linear->>'versionId',p_order->>'orderWorkflowSnapshot');
 binding_key:=jsonb_build_array(visual#>>'{binding,flowId}',visual#>>'{binding,entity,kind}',visual#>>'{binding,entity,id}');
 if facts->0 is distinct from to_jsonb(p_product::text)
  or facts->2 is distinct from workflow_key or facts->3 is distinct from binding_key
  or facts->7 is distinct from p_order#>'{context,execution,orderTerms}'
  or jsonb_typeof(facts->4) is distinct from 'array' then raise exception 'confirmation_required'; end if;
 if exists(select 1 from jsonb_array_elements(facts->4) entry where jsonb_typeof(entry) is distinct from 'array'
   or jsonb_array_length(entry)<>2 or visual->'branchPorts'->(entry->>0) is distinct from entry->1)
  or jsonb_array_length(facts->4)<>(select count(*) from jsonb_object_keys(coalesce(visual->'branchPorts','{}'::jsonb)))
  then raise exception 'confirmation_required'; end if;
end $function$
;

CREATE OR REPLACE FUNCTION public.configure_product_batch(p_business uuid, p_user uuid, p_ids uuid[], p_expected jsonb, p_changes jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare p public.products; n integer:=0; next_active boolean;
begin
 perform public.assert_business_operator(p_business,p_user);
 if cardinality(p_ids) not between 1 and 100 or (select count(distinct x) from unnest(p_ids) x)<>cardinality(p_ids)
 or p_expected is null or p_changes is null or p_changes-'is_active'-'workflow_id'-'updated_at'<>'{}'::jsonb then raise exception 'invalid_batch'; end if;
 if exists(select 1 from public.businesses where id=p_business and catalog_source='external') then raise exception 'external_catalog'; end if;
 for p in select * from public.products where business_id=p_business and id=any(p_ids) order by id for update loop
  if p.archived_at is not null or p.updated_at is distinct from (p_expected->>p.id::text)::timestamptz then raise exception 'stale_product'; end if;
  next_active:=coalesce((p_changes->>'is_active')::boolean,p.is_active);
  if next_active and (not public.product_price_ready(p) or p.currency!~'^[A-Z]{3}$') then raise exception 'invalid_active_product'; end if;
  if p_changes ? 'workflow_id' then
   perform 1 from public.workflows where id=(p_changes->>'workflow_id')::uuid and business_id=p_business for share;
   if not found then raise exception 'invalid_workflow'; end if;
  end if;
  update public.products set is_active=next_active,
   workflow_id=case when p_changes ? 'workflow_id' then (p_changes->>'workflow_id')::uuid else p.workflow_id end,
   updated_at=greatest(clock_timestamp(),p.updated_at+interval '1 microsecond') where id=p.id;
  n:=n+1;
 end loop;
 if n<>cardinality(p_ids) then raise exception 'invalid_batch_targets'; end if;
 return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.confirm_business_discovery(p_business uuid, p_user uuid, p_revision integer, p_intelligence_revision integer, p_draft jsonb, p_entities jsonb, p_profile jsonb, p_answers jsonb)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
declare d business_discovery; e jsonb; old_products uuid[]; agent_id uuid;
begin
 perform 1 from businesses where id=p_business for update;
 if not(exists(select 1 from business_users where business_id=p_business and user_id=p_user) or exists(select 1 from platform_admins where user_id=p_user)) then raise exception 'unauthorized';end if;
 select * into d from business_discovery where business_id=p_business for update;
 if not found then raise exception 'stale_draft';end if;
 if d.confirmed_at is not null then return;end if;
 if d.revision<>p_revision then raise exception 'stale_draft';end if;
 if exists(select 1 from business_discovery_jobs where business_id=p_business and status in ('queued','running')) then raise exception 'busy';end if;
 if d.baseline is distinct from intelligence_snapshot(p_business) then raise exception 'platform_changed';end if;
 select coalesce(array_agg(id),'{}') into old_products from products where business_id=p_business;
 insert into business_intelligence(business_id,baseline) values(p_business,d.baseline) on conflict do nothing;
 perform 1 from business_intelligence where business_id=p_business and revision=p_intelligence_revision for update;
 if not found then raise exception 'stale_draft';end if;
 update business_intelligence set baseline=d.baseline where business_id=p_business;
 perform apply_intelligence(p_business,p_user,p_intelligence_revision,p_draft,p_entities);
 -- New confirmed products go on sale as the owner described them: the agent takes the order from the
 -- product's own data (variants, customer questions), so no template or workflow is copied here.
 -- Existing products keep the owner's choices; a product without a usable price stays a draft.
 for e in select * from jsonb_array_elements(p_entities) where value->>'target'='product' loop
  if (e->>'id')::uuid=any(old_products) then continue;end if;
  update products p set is_active=true,updated_at=now() where p.id=(e->>'id')::uuid and p.business_id=p_business
   and public.product_price_ready(p) and p.currency ~ '^[A-Z]{3}$';
 end loop;
 -- Preparing/activating an agent does not enable automatic replies.
 if not exists(select 1 from ai_agents where business_id=p_business and is_active) then
  select (value->>'id')::uuid into agent_id from jsonb_array_elements(p_entities) where value->>'target'='agent' limit 1;
  if agent_id is not null then update ai_agents set is_active=true,updated_at=now() where id=agent_id and business_id=p_business;end if;
 end if;
 update businesses set dashboard_profile=p_profile,updated_at=now() where id=p_business;
 update business_onboarding set answers=p_answers,updated_at=now() where business_id=p_business;
 update business_intelligence set baseline=intelligence_snapshot(p_business) where business_id=p_business;
 update business_discovery set draft=p_draft,signals=p_profile->'signals',baseline=intelligence_snapshot(p_business),confirmed_at=now(),revision=revision+1,intelligence_revision=p_intelligence_revision+1,updated_at=now() where business_id=p_business;
end $function$
;

CREATE OR REPLACE FUNCTION public.save_products_with_visual_flow(p_business uuid, p_user uuid, p_revision integer, p_flow text, p_mode text, p_products jsonb)
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare w public.visual_workflows; old_product public.products; saved public.products; item jsonb; ids uuid[]:=array[]::uuid[]; graph jsonb; flows jsonb; f jsonb; refs jsonb; n integer:=0;
begin
 perform 1 from public.businesses where id=p_business for update;
 if not found or not(exists(select 1 from public.business_users where business_id=p_business and user_id=p_user) or exists(select 1 from public.platform_admins where user_id=p_user)) then raise exception 'unauthorized'; end if;
 if p_mode is null or p_mode not in ('create','update','import','bind') or jsonb_typeof(p_products) is distinct from 'array' or jsonb_array_length(p_products) not between 1 and 100 then raise exception 'invalid_products'; end if;
 if not public.business_module_allowed(p_business,'products') or not public.business_module_allowed(p_business,'workflows') then raise exception 'module_disabled'; end if;
 -- Preserve the previous RPC's action policy: membership/module access alone
 -- does not authorize creation/import. Existing update/bind semantics stay intact.
 if p_mode in ('create','import') and not public.can_execute_business_action(p_business,p_user,'product.create',false) then raise exception 'action_denied'; end if;
 select * into w from public.visual_workflows where business_id=p_business;
 if p_revision is null or w.business_id is null or w.revision<>p_revision then raise exception 'stale_workflow'; end if;
 graph:=w.draft;
 if graph->>'version'<>'2' or not exists(select 1 from jsonb_array_elements(graph->'flows') flow where flow->>'id'=p_flow) then raise exception 'missing_visual_flow'; end if;
 for item in select value from jsonb_array_elements(p_products) loop
  old_product:=null;
  if p_mode in ('bind','update') then
   select * into old_product from public.products where id=(item->>'id')::uuid and business_id=p_business for update;
   if old_product.id is null then raise exception 'foreign_product'; end if;
   if item->>'expected_updated_at' is not null and old_product.updated_at<>(item->>'expected_updated_at')::timestamptz then raise exception 'stale_product'; end if;
  elsif p_mode='import' and nullif(item->>'external_id','') is not null then
   select * into old_product from public.products where business_id=p_business and external_id=item->>'external_id' for update;
  end if;
  if p_mode='bind' then
   update public.products set updated_at=clock_timestamp()
    where id=old_product.id and business_id=p_business returning * into saved;
  elsif old_product.id is not null then
   update public.products set name=item->>'name',description=item->>'description',image_url=item->>'image_url',
    price_amount=(item->>'price_amount')::numeric,currency=item->>'currency',
    sku=case when p_mode='import' then coalesce(nullif(item->>'sku',''),sku) else item->>'sku' end,
    is_active=case when p_mode='update' then coalesce((item->>'is_active')::boolean,false) else is_active end,
    item_kind=coalesce(nullif(item->>'item_kind',''),item_kind),
    attributes=case when jsonb_typeof(item->'attributes')='object' then item->'attributes' else attributes end,
    availability=coalesce(nullif(item->>'availability',''),availability),
    price_mode=case when item ? 'price_mode' then item->>'price_mode' else price_mode end,
    price_max=case when item ? 'price_mode' then (item->>'price_max')::numeric else price_max end,
    price_unit=case when item ? 'price_mode' then nullif(btrim(item->>'price_unit'),'') else price_unit end,
    updated_at=clock_timestamp() where id=old_product.id and business_id=p_business returning * into saved;
  else
   insert into public.products(business_id,name,description,image_url,price_amount,currency,sku,external_id,is_active,source,item_kind,attributes,availability,price_mode,price_max,price_unit)
   values(p_business,item->>'name',item->>'description',item->>'image_url',(item->>'price_amount')::numeric,item->>'currency',nullif(item->>'sku',''),nullif(item->>'external_id',''),
    case when p_mode='create' then coalesce((item->>'is_active')::boolean,false) else false end,'manual',
    coalesce(nullif(item->>'item_kind',''),'product'),
    case when jsonb_typeof(item->'attributes')='object' then item->'attributes' else '{}'::jsonb end,
    coalesce(nullif(item->>'availability',''),'available'),coalesce(item->>'price_mode','fixed'),(item->>'price_max')::numeric,nullif(btrim(item->>'price_unit'),'')) returning * into saved;
  end if;
  if saved.is_active and (not public.product_price_ready(saved) or saved.currency is null or saved.currency!~'^[A-Z]{3}$')
    then raise exception 'catalog_configuration_required'; end if;
  if saved.id=any(ids) then raise exception 'duplicate_product'; end if;
  ids:=array_append(ids,saved.id); n:=n+1;
 end loop;
 flows:='[]'::jsonb;
 for f in select value from jsonb_array_elements(graph->'flows') loop
  select coalesce(jsonb_agg(value),'[]'::jsonb) into refs from jsonb_array_elements(coalesce(f->'productIds','[]'::jsonb)) where not ((value#>>'{}')::uuid=any(ids));
  if f->>'id'=p_flow then refs:=refs||to_jsonb(ids); end if;
  flows:=flows||jsonb_build_array(jsonb_set(f,'{productIds}',refs));
 end loop;
 graph:=jsonb_set(graph,'{flows}',flows);
 perform public.save_visual_workflow(p_business,p_user,p_revision,graph,'draft');
 return n;
end $function$
;

CREATE OR REPLACE FUNCTION public.submit_confirmed_order_internal(p_business uuid, p_user uuid, p_conversation uuid, p_revision integer, p_collected jsonb, p_order jsonb, p_enforce_modules boolean, p_automated boolean)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
  c public.conversations; s public.conversation_states; b public.businesses; p public.products; prior public.order_submissions;
  review jsonb:=p_order#>'{context,execution,orderReview}';
  terms jsonb:=p_order#>'{context,execution,orderTerms}';
  cid uuid; oid uuid; tid uuid; review_id uuid; request_payload jsonb;
begin
  if p_automated then
    if p_user is not null then raise exception 'unauthorized'; end if;
    perform 1 from public.business_automation_policies where business_id=p_business and local_orders for share;
    if not found then raise exception 'automation_not_authorized'; end if;
  else
    perform public.assert_order_actor(p_business,p_user);
  end if;
  select * into c from public.conversations where id=p_conversation and business_id=p_business for update;
  if not found then raise exception 'conversation_unavailable'; end if;
  if p_automated and not coalesce(c.auto_reply,true) then raise exception 'automation_paused'; end if;
  review_id:=(review->>'id')::uuid;
  if review_id is null then raise exception 'confirmation_required'; end if;
  select * into prior from public.order_submissions where business_id=p_business and conversation_id=p_conversation
    and confirmation_id=review_id;
  if found then
    if prior.confirmation is distinct from review then raise exception 'confirmation_conflict'; end if;
    return jsonb_build_object('orderId',prior.order_id,'attemptId',prior.attempt_id,'status',prior.status,
      'externalOrderId',prior.external_order_id,'dispatch',false);
  end if;
  select * into s from public.conversation_states where conversation_id=p_conversation and business_id=p_business for update;
  if not found or s.revision is distinct from p_revision or s.collected is distinct from p_collected then raise exception 'stale_state'; end if;
  if coalesce(s.cart,'[]')<>'[]'::jsonb then raise exception 'unsupported_order_scope'; end if;
  -- The service has restored canonical order facts and checked their W2 equality key.
  -- Fence the exact source snapshot, plus the receipt it contains, before any writes.
  if review is null or (review is distinct from s.collected#>'{context,execution,orderReview}'
      and review is distinct from s.collected#>'{processes,order,snapshot,execution,orderReview}')
    or p_order->>'step_key' is distinct from 'order_ready'
    or p_order#>>'{context,execution,orderConfirmed}' is distinct from 'true'
    or s.status='cancelled'
    or review->>'confirmed' is distinct from 'true'
    or coalesce((review->>'expiresAt')::numeric,0)<=extract(epoch from clock_timestamp())*1000
    then raise exception 'confirmation_required'; end if;
  select * into b from public.businesses where id=p_business for share;
  if not public.business_module_allowed(p_business,'orders') or not public.business_module_allowed(p_business,'products')
    or not public.business_module_allowed(p_business,'workflows') then raise exception 'module_disabled'; end if;
  if p_automated and not coalesce(b.auto_reply,false) then raise exception 'automation_paused'; end if;
  -- Navigation preferences never authorize or block order execution.
  select * into p from public.products where id=(p_order->>'product_id')::uuid and business_id=p_business and is_active for share;
  if not found then raise exception 'product_unavailable'; end if;
  if p.price_amount is null or p.price_amount<0 or p.currency!~'^[A-Z]{3}$'
    or terms->>'productId' is distinct from p.id::text
    or (terms->>'unitAmount')::numeric is distinct from p.price_amount
    or terms->>'currency' is distinct from p.currency
    or terms->>'quantity' is distinct from '1'
    then raise exception 'commercial_terms_changed'; end if;
  if nullif(trim(p_order#>>'{customer,name}'),'') is null or nullif(trim(p_order#>>'{customer,phone}'),'') is null
    or nullif(trim(p_order#>>'{customer,address}'),'') is null then raise exception 'customer_required'; end if;
  if coalesce(p_order#>>'{fields,quantity}','1')<>'1' or coalesce(p_order#>>'{fields,collect_quantity}','1')<>'1'
    then raise exception 'unsupported_order_scope'; end if;
  perform public.assert_order_workflow_ready(p_business,p.id,s.collected,p_order);
  cid:=c.customer_id;
  if cid is not null then
    perform 1 from public.customers where id=cid and business_id=p_business for share;
    if not found then raise exception 'customer_unavailable'; end if;
  elsif c.whatsapp_participant_id is not null then
    insert into public.customers(business_id,whatsapp_user_id,display_name,phone)
      values(p_business,c.whatsapp_participant_id,p_order#>>'{customer,name}',p_order#>>'{customer,phone}')
      on conflict(business_id,whatsapp_user_id) where whatsapp_user_id is not null
      do update set display_name=excluded.display_name,phone=excluded.phone,updated_at=now() returning id into cid;
  elsif c.instagram_participant_id is not null then
    insert into public.customers(business_id,instagram_user_id,username,display_name,phone)
      values(p_business,c.instagram_participant_id,c.participant_username,p_order#>>'{customer,name}',p_order#>>'{customer,phone}')
      on conflict(business_id,instagram_user_id) where instagram_user_id is not null
      do update set display_name=excluded.display_name,phone=excluded.phone,updated_at=now() returning id into cid;
  else
    insert into public.customers(business_id,display_name,phone)
      values(p_business,p_order#>>'{customer,name}',p_order#>>'{customer,phone}') returning id into cid;
  end if;
  update public.conversations set customer_id=cid,updated_at=now() where id=c.id;
  insert into public.orders(business_id,conversation_id,customer_id,status,currency,total_amount,payload)
    values(p_business,c.id,cid,'pending_reconciliation',p.currency,p.price_amount,p_order) returning id into oid;
  insert into public.order_items(order_id,product_id,external_format_id,quantity,options,unit_amount)
    values(oid,p.id,p_order#>>'{fields,collect_size}',1,coalesce(p_order->'fields','{}'),p.price_amount);
  insert into public.order_submissions(order_id,business_id,conversation_id,confirmation_id,confirmation,state_revision,created_by,executor_kind)
    values(oid,p_business,c.id,review_id,review,s.revision,p_user,case when p_automated then 'customer_agent' else 'owner' end) returning attempt_id into tid;
  -- Do not overwrite a booking/service cursor, canonical facts or pinned versions.
  if s.collected->>'step_key'='order_ready' and s.collected->>'product_id'=p.id::text
    and coalesce(s.collected#>>'{context,execution,factOwner}','order')='order' then
    update public.conversation_states set status='submitted',revision=revision+1,updated_at=now() where conversation_id=c.id and business_id=p_business;
  end if;
  if p_automated then
    update public.orders set status='confirmed' where id=oid and business_id=p_business;
    update public.order_submissions set status='local_only' where order_id=oid and business_id=p_business;
    return jsonb_build_object('orderId',oid,'attemptId',tid,'status','local_only','dispatch',false);
  end if;
  request_payload:=jsonb_build_object('channel',c.channel,'customer',jsonb_build_object(
    'name',p_order#>>'{customer,name}','phone',p_order#>>'{customer,phone}',
    'city',p_order#>>'{customer,city}','address',p_order#>>'{customer,address}'),
    'currency',p.currency,'totalAmount',p.price_amount,'items',jsonb_build_array(jsonb_build_object(
      'productId',coalesce(p.external_id,p.id::text),
      'formatId',p_order#>'{fields,collect_size}','colorId',p_order#>'{fields,collect_color}',
      'character',p_order#>'{fields,collect_theme}','options',coalesce(p_order->'fields','{}'),
      'quantity',1,'unitAmount',p.price_amount,'currency',p.currency)));
  -- Only the transaction winner gets permission to dispatch. Losing this response
  -- also loses permission: a retry reads the ledger and requires reconciliation.
  return jsonb_build_object('orderId',oid,'attemptId',tid,'status','pending_reconciliation','dispatch',true,'payload',request_payload);
end $function$
;

CREATE OR REPLACE FUNCTION public.submit_process_order(p_business uuid, p_conversation uuid, p_revision integer, p_action uuid, p_user uuid, p_job bigint, p_token uuid, p_files jsonb DEFAULT NULL::jsonb)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'pg_temp'
AS $function$
declare
 c public.conversations; s public.conversation_states; b public.businesses; p public.products; prior public.order_submissions;
 linear_workflow uuid; dependency_workflow uuid; dependency_steps jsonb; configured_step jsonb; configured_key text; job public.workflow_inbound_queue; instance jsonb; action jsonb; input jsonb; graph jsonb; flow jsonb;
 review jsonb; saved_review jsonb; p_order jsonb; p_automated boolean:=p_user is null;
 cid uuid; oid uuid; tid uuid; request_payload jsonb;
 v public.product_variants; unit numeric; variant_count integer; qty numeric; total numeric;
 built jsonb; sel jsonb; url text;
begin
 if p_automated then
  select * into job from public.workflow_inbound_queue where id=p_job and business_id=p_business and lease_token=p_token
    and status='processing' and leased_until>now() for update;
  if not found then raise exception 'lease_lost'; end if;
 else
  perform public.assert_order_actor(p_business,p_user);
  if p_job is not null or p_token is not null then raise exception 'invalid_order_scope'; end if;
 end if;
 -- Only staff choose the photos that go to the website; the agent never sends files.
 if p_files is not null and (p_automated or jsonb_typeof(p_files) is distinct from 'object') then raise exception 'invalid_order_scope'; end if;
 select * into c from public.conversations where id=p_conversation and business_id=p_business for update;
 if not found then raise exception 'conversation_unavailable'; end if;
 if p_automated and (c.status<>'active' or not public.workflow_conversation_matches(c,job)) then raise exception 'ownership_lost'; end if;
 select * into s from public.conversation_states where conversation_id=p_conversation and business_id=p_business for update;
 if not found or s.revision is distinct from p_revision then raise exception 'stale_state'; end if;
 if s.collected->>'schemaVersion' is distinct from '4' or s.collected->>'mode' is distinct from 'live'
   or s.collected->>'businessId' is distinct from p_business::text or s.collected->>'conversationId' is distinct from p_conversation::text
   then raise exception 'invalid_order_scope'; end if;
 select i.value into instance from jsonb_each(s.collected->'instances') i where i.value->'action'->>'id'=p_action::text;
 action:=instance->'action'; input:=action->'input';
 if action->>'tool' is distinct from 'order.create' or action->>'toolVersion' is distinct from '1'
   then raise exception 'invalid_order_scope'; end if;
 review:=jsonb_build_object('actionId',p_action,'approval',action->'approval','inputDigest',action->'inputDigest');
 select * into prior from public.order_submissions where business_id=p_business and conversation_id=p_conversation and confirmation_id=p_action;
 if found then
  if prior.confirmation is distinct from review then raise exception 'confirmation_conflict'; end if;
  return jsonb_build_object('orderId',prior.order_id,'attemptId',prior.attempt_id,'status',prior.status,'externalOrderId',prior.external_order_id,'dispatch',false);
 end if;
 if p_automated then
  select confirmation into saved_review from public.process_order_reviews
    where business_id=p_business and conversation_id=p_conversation and action_id=p_action;
  if found then
    if saved_review is distinct from review then raise exception 'confirmation_conflict'; end if;
    return jsonb_build_object('status','awaiting_staff','dispatch',false);
  end if;
 end if;
 if (p_automated and action->>'status' is distinct from 'running')
   or (not p_automated and (action->>'status' is distinct from 'succeeded' or action#>>'{output,submissionStatus}' is distinct from 'awaiting_staff'))
   or coalesce((action#>>'{approval,expiresAt}')::numeric,0)<=extract(epoch from clock_timestamp())*1000
   or action#>>'{approval,waitId}' is null then raise exception 'confirmation_required'; end if;
 select * into b from public.businesses where id=p_business for share;
 if p_automated and not coalesce(c.auto_reply,b.auto_reply,false) then raise exception 'ownership_lost'; end if;
 if not public.business_module_allowed(p_business,'orders') or not public.business_module_allowed(p_business,'products')
   or not public.business_module_allowed(p_business,'workflows') then raise exception 'module_disabled'; end if;
 if exists(select 1 from jsonb_array_elements(coalesce(b.agent_collection_policy->'scopes','[]'::jsonb)) scope
   where scope->>'versionId'=instance->>'versionId' and scope->>'flowId'=instance->>'definitionId' and scope->>'mode'='collection_only')
   then raise exception 'collection_effect_denied'; end if;
 -- The alias is not "v": that name is the chosen variant, and PL/pgSQL read v.graph from it (every visual-flow order failed).
 select wv.graph into graph from public.visual_workflow_versions wv where wv.business_id=p_business and wv.id=(instance->>'versionId')::uuid;
 if graph is null then
  select workflow_id into linear_workflow from public.linear_workflow_versions where business_id=p_business and id=(instance->>'versionId')::uuid;
  if not found or instance->>'definitionId' is distinct from 'linear_'||linear_workflow::text then raise exception 'workflow_not_ready'; end if;
 end if;
 if graph->>'version'='2' then
  select f into flow from jsonb_array_elements(graph->'flows') f where f->>'id'=instance->>'definitionId';
  if flow is null then raise exception 'workflow_not_ready'; end if;
  if jsonb_array_length(coalesce(flow->'productIds','[]'::jsonb))>0 and not (flow->'productIds' ? (input->>'productId')) then raise exception 'product_changed'; end if;
 end if;
 select * into p from public.products where business_id=p_business and id=(input->>'productId')::uuid and is_active for share;
 if not found then raise exception 'product_unavailable'; end if;
 -- The owner marked this product for information only: the agent presents it but never takes an order for it.
 if not p.agent_orders then raise exception 'product_information_only'; end if;
 -- Bindings are pinned when the product is accepted. Reassignment/publishing
 -- changes future requests; it cannot rewrite an already reviewed request.
 if instance#>>'{productWorkflow,productId}' is distinct from p.id::text then raise exception 'product_workflow_changed'; end if;
 if linear_workflow is null then
  if instance#>>'{productWorkflow,versionId}' is not null then
    select workflow_id,steps into dependency_workflow,dependency_steps from public.linear_workflow_versions
      where business_id=p_business and id=(instance#>>'{productWorkflow,versionId}')::uuid;
    if not found or dependency_workflow::text is distinct from instance#>>'{productWorkflow,workflowId}' then raise exception 'product_workflow_changed'; end if;
  elsif instance#>>'{productWorkflow,workflowId}' is not null then raise exception 'product_workflow_changed'; end if;
 else
  if instance#>>'{productWorkflow,workflowId}' is distinct from linear_workflow::text
    or instance#>>'{productWorkflow,versionId}' is distinct from instance->>'versionId' then raise exception 'product_workflow_changed'; end if;
  select steps into dependency_steps from public.linear_workflow_versions
    where business_id=p_business and id=(instance->>'versionId')::uuid;
 end if;
 for configured_step in select value from jsonb_array_elements(coalesce(dependency_steps,'[]'::jsonb)) loop
  if configured_step->>'kind' in ('customer','confirm') then continue; end if;
  configured_key:=coalesce(configured_step->>'fieldKey',configured_step->>'key');
  if not coalesce((configured_step->>'required')::boolean,true) and instance#>array['facts',configured_key,'value'] is null then continue; end if;
  if instance#>array['facts',configured_key,'value'] is null
    or (input->>'options')::jsonb->configured_key is distinct from instance#>array['facts',configured_key,'value']
    then raise exception 'product_fields_required'; end if;
  if configured_step->>'kind'='photo' and instance#>array['facts',configured_key,'value'] is distinct from 'true'::jsonb
    then raise exception 'product_fields_required'; end if;
  if configured_step->>'kind'='choice' and jsonb_array_length(coalesce(configured_step->'options','[]'::jsonb))>0
    and not (configured_step->'options' ? (instance#>>array['facts',configured_key,'value'])) then raise exception 'invalid_product_option'; end if;
 end loop;

 -- A product with variants needs the one variant the customer chose; its price wins over the product's.
 if exists(select 1 from public.product_variants where product_id=p.id and business_id=p_business and is_active) then
  if jsonb_typeof((input->>'options')::jsonb) is distinct from 'object' then raise exception 'variant_required'; end if;
  select count(*) into variant_count from public.product_variants pv where pv.product_id=p.id and pv.business_id=p_business and pv.is_active
    and not exists(select 1 from jsonb_each_text(pv.options) e where ((input->>'options')::jsonb)->>('variant_'||e.key) is distinct from e.value);
  if variant_count<>1 then raise exception 'variant_required'; end if;
  select * into v from public.product_variants pv where pv.product_id=p.id and pv.business_id=p_business and pv.is_active
    and not exists(select 1 from jsonb_each_text(pv.options) e where ((input->>'options')::jsonb)->>('variant_'||e.key) is distinct from e.value) for share;
 end if;
 -- Without its own variant price, only a fixed product price can be ordered.
 if v.price_amount is null and p.price_mode is distinct from 'fixed' then raise exception 'price_on_request'; end if;
 -- Choice lists kept on the product (e.g. gjatesia: ["2","3","4"]) when it has no variant rows.
 if v.id is null and exists(select 1 from jsonb_each(p.attributes) a where jsonb_typeof(a.value)='array'
   and not (a.value ? coalesce(((input->>'options')::jsonb)->>('variant_'||a.key),''))) then raise exception 'invalid_product_option'; end if;
 unit:=coalesce(v.price_amount,p.price_amount);
 if unit is null or unit<0 or p.currency!~'^[A-Z]{3}$'
  or input->>'productName' is distinct from p.name or (input->>'unitAmount')::numeric is distinct from unit
  or input->>'currency' is distinct from p.currency then raise exception 'commercial_terms_changed'; end if;
 -- A product priced per unit is ordered in that unit (0.5 m³); any other product is one item.
 if p.price_unit is null then
  if input->>'quantity' is distinct from '1' then raise exception 'commercial_terms_changed'; end if;
  qty:=1;
 else
  if jsonb_typeof(input->'quantity') is distinct from 'number' then raise exception 'commercial_terms_changed'; end if;
  qty:=(input->>'quantity')::numeric;
  if not public.order_unit_quantity_ok(qty) then raise exception 'invalid_quantity'; end if;
 end if;
 total:=round(unit*qty,2);
 -- The name is always needed; the phone and the address unless the business made them optional.
 if nullif(btrim(input->>'name'),'') is null
   or nullif(btrim(input->>'phone'),'') is null and public.customer_field_required(p_business,'phone')
   or nullif(btrim(input->>'address'),'') is null and public.customer_field_required(p_business,'address') then raise exception 'customer_required'; end if;
 if jsonb_typeof((input->>'options')::jsonb) is distinct from 'object' then raise exception 'invalid_order_input'; end if;
 if coalesce(s.cart,'[]'::jsonb)<>'[]'::jsonb or coalesce((input->>'options')::jsonb->>'quantity','1')<>'1'
   or coalesce((input->>'options')::jsonb->>'collect_quantity','1')<>'1' then raise exception 'unsupported_order_scope'; end if;
 if p_automated then
  perform 1 from public.business_automation_policies where business_id=p_business and local_orders for share;
  if not found then
    insert into public.process_order_reviews(business_id,conversation_id,action_id,confirmation)
      values(p_business,p_conversation,p_action,review);
    return jsonb_build_object('status','awaiting_staff','dispatch',false);
  end if;
 end if;
 -- Integration payload projection only; the process snapshot remains the only writable conversation state.
 p_order:=jsonb_build_object('product_id',p.id,'variant_id',v.id,'variant_sku',v.sku,'fields',(input->>'options')::jsonb,
   'quantity',qty,'unit',p.price_unit,
   'customer',jsonb_build_object('name',input->>'name','phone',input->>'phone','city',input->>'city','address',input->>'address'));
  cid:=c.customer_id;
  if cid is not null then
    perform 1 from public.customers where id=cid and business_id=p_business for share;
    if not found then raise exception 'customer_unavailable'; end if;
  elsif c.whatsapp_participant_id is not null then
    insert into public.customers(business_id,whatsapp_user_id,display_name,phone)
      values(p_business,c.whatsapp_participant_id,p_order#>>'{customer,name}',p_order#>>'{customer,phone}')
      on conflict(business_id,whatsapp_user_id) where whatsapp_user_id is not null
      do update set updated_at=now() returning id into cid;
  elsif c.instagram_participant_id is not null then
    insert into public.customers(business_id,instagram_user_id,username,display_name,phone)
      values(p_business,c.instagram_participant_id,c.participant_username,p_order#>>'{customer,name}',p_order#>>'{customer,phone}')
      on conflict(business_id,instagram_user_id) where instagram_user_id is not null
      do update set updated_at=now() returning id into cid;
  else
    insert into public.customers(business_id,display_name,phone)
      values(p_business,p_order#>>'{customer,name}',p_order#>>'{customer,phone}') returning id into cid;
  end if;
  perform public.apply_order_contact(p_business,cid,p_order#>>'{customer,name}',p_order#>>'{customer,phone}');
  update public.conversations set customer_id=cid,updated_at=now() where id=c.id;
  insert into public.orders(business_id,conversation_id,customer_id,status,currency,total_amount,payload)
    values(p_business,c.id,cid,'pending_reconciliation',p.currency,total,p_order) returning id into oid;
  -- The item's selection in the product's own keys (products.external_spec), the same shape as the owner's order.
  built:=public.process_order_selection(p.external_spec,v,(input->>'options')::jsonb,p_files);
  sel:=built->'selection';
  insert into public.order_items(order_id,product_id,variant_id,quantity,options,unit_amount,selection,position)
    values(oid,p.id,v.id,qty,coalesce(p_order->'fields','{}'),unit,case when p.external_spec is not null then sel end,1);
  insert into public.order_submissions(order_id,business_id,conversation_id,confirmation_id,confirmation,state_revision,created_by,executor_kind)
    values(oid,p_business,c.id,p_action,review,s.revision,p_user,case when p_automated then 'customer_agent' else 'owner' end) returning attempt_id into tid;
  if p_automated then
    update public.orders set status='confirmed' where id=oid and business_id=p_business;
    update public.order_submissions set status='local_only' where order_id=oid and business_id=p_business;
    return jsonb_build_object('orderId',oid,'attemptId',tid,'status','local_only','dispatch',false);
  end if;
  -- No orders URL: the order stays here.
  select nullif(btrim(orders_url),'') into url from public.integrations where business_id=p_business and kind='http';
  if url is null then return public.finish_order_submission(p_business,oid,tid,'local_only',null); end if;
  -- Something the website needs is missing or not one of its values: kept here, never sent incomplete.
  if built->>'missing' is not null then
    return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason','missing_field','field',built->>'missing','line',1);
  end if;
  if built->>'invalid' is not null then
    return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason','invalid_field','field',built->>'invalid','line',1);
  end if;
  begin
    perform public.check_order_selection(p_business,p_conversation,p,v,sel);
  exception when raise_exception then
    return public.finish_order_submission(p_business,oid,tid,'local_only',null)||jsonb_build_object('reason',sqlerrm,'line',1);
  end;
  -- The same request as the owner's order (contract v2). A product the website does not know stays here.
  request_payload:=public.order_dispatch_payload(p_business,oid,'agent');
  if request_payload ? 'reason' then
    return public.finish_order_submission(p_business,oid,tid,'local_only',null)||(request_payload-'dispatch');
  end if;
  -- Only the transaction winner gets permission to dispatch. Losing this response
  -- also loses permission: a retry reads the ledger and requires reconciliation.
  return jsonb_build_object('orderId',oid,'attemptId',tid,'status','pending_reconciliation','dispatch',true,'payload',request_payload);
end $function$
;

drop function if exists public.save_products_with_visual_flow_before_actions(uuid,uuid,integer,text,text,jsonb);

-- 4. The template itself.
drop trigger if exists default_product_type on public.products;
drop trigger if exists product_type_after_variants on public.product_variants;
drop function if exists public.default_product_type();
drop function if exists public.product_type_after_variants();
drop function if exists public.product_type_from_data(jsonb,boolean);
alter table public.knowledge_entries drop column if exists product_type_id;
alter table public.products drop column if exists product_type_id;
drop table if exists public.product_type_steps;
drop table if exists public.product_types;
comment on column public.order_items.product_type_key is
 'Historical: the global order template an older order used (standard, variants…). Not written since 20261129120000.';

update public.business_setup s set tested_signature=public.business_setup_status(s.business_id)->>'signature'
 where s.business_id in (select business_id from migration_20261129.tested_setup);
drop schema migration_20261129 cascade;

commit;
