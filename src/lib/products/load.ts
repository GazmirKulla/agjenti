import { loadVisualFlowChoices } from "@/lib/workflows/visual/choices";
import { cache } from "react";
import { redirect } from "next/navigation";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { createServiceSupabase } from "@/lib/supabase/service";
import { productCatalogColumns, type ProductRow, type Option } from "./catalog";
import { loadItemSetup } from "@/lib/items/business";
import { readProductSellings } from "./selling-store";
import { fieldUsage } from "@/lib/items/field-visibility";
import { readOfferedFulfillment } from "@/lib/fulfillment/config";
import type { ProductDeliveryMethod } from "@/lib/fulfillment/model";
/** The panel needs only what the website calls each choice, not its whole declaration (every theme, colour and extra). */
const choiceNames = (spec: ProductRow["external_spec"]) =>
  Array.isArray(spec?.options) ? { options: spec.options.map(o => ({ key: o.key, label: o.label })) } : null;
/** The catalog with its stock columns; before the stock migration, without them. */
async function readCatalog(businessId: string) {
  const db = createServiceSupabase();
  const read = (columns: string) => db.from("products").select(columns).eq("business_id", businessId).order("created_at", { ascending: false });
  const counted = await read(`${productCatalogColumns},stock_mode,stock_quantity,agent_orders,fulfillment_method_ids,other_prices,external_spec`);
  return (counted.error ? await read(productCatalogColumns) : counted) as unknown as { data: ProductRow[] | null; error: unknown };
}
async function readVariants(businessId: string) {
  const db = createServiceSupabase();
  const read = (columns: string) => db.from("product_variants").select(columns).eq("business_id", businessId).order("position");
  const counted = await read("id,product_id,options,sku,price_amount,is_active,position,stock_quantity,other_prices");
  return (counted.error ? await read("id,product_id,options,sku,price_amount,is_active,position") : counted) as unknown as
    { data: { id: string; product_id: string; options: unknown; sku: string | null; price_amount: number | null; is_active: boolean; stock_quantity?: number | null; other_prices?: unknown }[] | null; error: unknown };
}
export const loadProducts = cache(async (slug: string) => {
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  const [products, choices, items, variants, delivery, sellings] = await Promise.all([
    readCatalog(access.business.id),
    loadVisualFlowChoices(access.business.id),
    loadItemSetup(access.business.id),
    readVariants(access.business.id),
    // The methods a product may be limited to; without them the product form leaves delivery out.
    readOfferedFulfillment(access.business.id).then(({ config, website }) => ({ website,
      methods: config.methods.map((m): ProductDeliveryMethod => ({ id: m.id, label: m.label, kind: m.kind, isActive: m.isActive })) }))
      .catch(() => null),
    readProductSellings(access.business.id),
  ]);
  if (products.error)
    throw new Error("Nuk u ngarkua katalogu.");
  return {
    business: access.business,
    items,
    /** The business's delivery methods (null: not read), for limiting a product to some of them. */
    delivery: delivery?.methods ?? null,
    /** The website the orders go to (its host), which then handles delivery; null when the Agent keeps them or unread. */
    ordersWebsite: delivery?.website ?? null,
    /** How often each field is filled across the catalog, for the product form. */
    usage: fieldUsage((products.data ?? []) as ProductRow[]),
    products: ((products.data ?? []) as ProductRow[]).map(product => {
      const own = (variants.data ?? []).filter(v => v.product_id === product.id)
        .map(v => ({ id: v.id as string, options: v.options as Record<string, string>, sku: v.sku as string | null, price_amount: v.price_amount as number | null, is_active: v.is_active as boolean,
          stock_quantity: (v.stock_quantity ?? null) as number | null, other_prices: v.other_prices ?? {} }));
      return { ...product, external_spec: choiceNames(product.external_spec), selling: sellings.get(product.id) ?? null, variants: own, business_workflow: choices.workflow ?? null };
    }),
    /** The business's process, shown on the product pages; orders never come from a workflow linked to a product. */
    workflows: (choices.workflow ? [{ id: "", name: choices.workflow.name, businessWorkflow: choices.workflow }] : []) as Option[],
  };
});
