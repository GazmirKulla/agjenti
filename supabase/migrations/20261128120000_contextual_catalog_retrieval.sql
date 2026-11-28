-- Contextual catalog retrieval.
-- 1. Each section keeps a short context that places it in its document (catalog, brand, product it belongs to).
--    It is used only for finding the section; the customer-facing evidence stays the verbatim body.
-- 2. Search returns candidates from two signals: embedding similarity and full text over context+heading+body,
--    fused by reciprocal rank. Full text only brings candidates forward (exact model codes, numbers); it never
--    qualifies a section as relevant: `semantic` stays the embedding similarity the caller judges.
-- 3. More than one section per catalog: the best section of every catalog (unchanged guarantee) plus the
--    strongest fused candidates across catalogs.
-- Sections indexed before this migration have an empty context and keep working; re-analysing a catalog fills it.

alter table public.catalog_sections add column if not exists context text not null default '';
alter table public.catalog_sections add column if not exists search_text tsvector
  generated always as (to_tsvector('simple', context || ' ' || heading || ' ' || body)) stored;
create index if not exists catalog_sections_search_text_idx on public.catalog_sections using gin(search_text);

create or replace function public.finish_catalog_index(p_id uuid,p_business uuid,p_revision integer,p_metadata jsonb,p_summary text,p_coverage text,p_sections jsonb) returns boolean language plpgsql security definer set search_path=public as $$
declare s jsonb;i integer:=0;
begin
 perform 1 from catalogs where id=p_id and business_id=p_business and revision=p_revision and index_status='indexing' for update;
 if not found then return false;end if;
 if jsonb_array_length(p_sections)<1 or jsonb_array_length(p_sections)>40 then raise exception 'invalid_sections';end if;
 delete from catalog_sections where catalog_id=p_id;
 for s in select * from jsonb_array_elements(p_sections) loop
 insert into catalog_sections(catalog_id,business_id,heading,body,page,keywords,embedding,position,context) values(p_id,p_business,s->>'heading',s->>'text',(s->>'page')::integer,array(select jsonb_array_elements_text(s->'keywords')),case when jsonb_typeof(s->'embedding')='array' then array(select jsonb_array_elements_text(s->'embedding'))::double precision[] else null end,i,left(coalesce(s->>'context',''),600));i:=i+1;
 end loop;
 update catalogs set metadata=case when metadata='{}'::jsonb then p_metadata else metadata end,index_metadata=p_metadata,ai_summary=p_summary,coverage=p_coverage,index_status='review',active=false,confirmed_at=null,index_error=null,last_indexed_at=now(),updated_at=now(),revision=revision+1 where id=p_id;
 return true;
end $$;

-- The return type gains columns, so the function is recreated with the same arguments and privileges.
drop function public.search_catalog_sections(uuid,double precision[],text);
create function public.search_catalog_sections(p_business uuid,p_query double precision[],p_text text)
returns table(catalog_id uuid,heading text,body text,page integer,semantic double precision,context text,fused double precision)
language sql stable security definer set search_path=public as $$
 with terms as (
  -- Any term of the request may bring a section forward (OR); websearch_to_tsquery never raises on input.
  select websearch_to_tsquery('simple', string_agg(t, ' or ')) as q
  from unnest(tsvector_to_array(to_tsvector('simple', left(coalesce(p_text, ''), 2000)))) t
 ), scored as (
  select s.catalog_id,s.heading,s.body,s.page,s.context,s.position,
   case when cardinality(p_query)=256 and cardinality(s.embedding)=256 then
    (select sum(a*b)/nullif(sqrt(sum(a*a))*sqrt(sum(b*b)),0) from unnest(p_query,s.embedding) v(a,b)) end as cosine,
   coalesce(ts_rank_cd(s.search_text, terms.q), 0)::double precision as lexical
  from catalog_sections s join catalogs c on c.id=s.catalog_id and c.business_id=s.business_id cross join terms
  where s.business_id=p_business and c.active and c.index_status='ready' and c.confirmed_at is not null
 ), ranked as (
  select *, coalesce(cosine, lexical) as semantic,
   row_number() over (order by cosine desc nulls last, catalog_id, position) as semantic_rank,
   row_number() over (order by lexical desc, catalog_id, position) as lexical_rank
  from scored
 ), fused as (
  select catalog_id,heading,body,page,semantic,context,position,
   (case when cosine is null then 0 else 1.0/(60+semantic_rank) end
    + case when lexical>0 then 1.0/(60+lexical_rank) else 0 end)::double precision as fused
  from ranked
 ), best_per_catalog as (
  select distinct on (catalog_id) * from fused order by catalog_id, semantic desc nulls last, position
 ), strongest as (
  select * from fused order by fused desc, semantic desc nulls last, catalog_id, position limit 40
 )
 select catalog_id,heading,body,page,semantic,context,fused
 from (select * from best_per_catalog union select * from strongest) candidates
 order by fused desc, semantic desc nulls last, catalog_id, position
 limit 540;
$$;
revoke all on function search_catalog_sections(uuid,double precision[],text) from public,anon,authenticated;
grant execute on function search_catalog_sections(uuid,double precision[],text) to service_role;
