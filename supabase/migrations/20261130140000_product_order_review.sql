-- «Si do ta marrë Agjenti porosinë»: the owner may mark the preview of the agent's order as reviewed.
-- products.agent_order_review = {signature, reviewedAt, reviewedBy}: the signature of the preview the owner saw;
-- a later change of what the order needs gives another signature and the panel shows it as changed. Optional:
-- it never decides whether the product is sold or how the agent takes the order.
-- Rollback: alter table public.products drop column agent_order_review.
begin;
alter table public.products add column if not exists agent_order_review jsonb;
alter table public.products drop constraint if exists products_agent_order_review_shape;
alter table public.products add constraint products_agent_order_review_shape check (agent_order_review is null or (
  jsonb_typeof(agent_order_review)='object' and octet_length(agent_order_review::text)<=1000
  and agent_order_review->>'signature' ~ '^[a-f0-9]{64}$'));
comment on column public.products.agent_order_review is
 'The preview of the agent''s order the owner marked as reviewed: {signature, reviewedAt, reviewedBy}. Optional; never a condition of sale.';
commit;
