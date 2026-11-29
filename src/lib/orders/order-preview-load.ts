import { createServiceSupabase } from "@/lib/supabase/service";
import { readBusinessFields } from "@/lib/items/fields";
import { choiceLists, type ProductVariant } from "@/lib/products/variants";
import type { LinkedSpec } from "@/lib/integrations/linked-catalog";
import { buildOrderPreview, type OrderPreview } from "./order-preview";

export type OrderPreviewState = { preview: OrderPreview;
  /** The owner's last «Në rregull»: when, and whether the order still needs the same. */
  review: { reviewedAt: string; current: boolean } | null };

function readSpec(raw: unknown): LinkedSpec | null {
  const spec = raw && typeof raw === "object" ? (raw as Partial<LinkedSpec>) : null;
  return spec && Array.isArray(spec.options) && Array.isArray(spec.fields)
    ? { version: spec.version === 1 ? 1 : 2, options: spec.options, addons: Array.isArray(spec.addons) ? spec.addons : [], fields: spec.fields } : null;
}

/** The preview of the agent's order for one product of this business, from what the database holds now. Null when it cannot be read. */
export async function loadOrderPreview(businessId: string, productId: string): Promise<OrderPreviewState | null> {
  const db = createServiceSupabase();
  const [product, variants, business] = await Promise.all([
    db.from("products").select("source,external_spec,attributes,price_unit,agent_order_review").eq("business_id", businessId).eq("id", productId).maybeSingle(),
    db.from("product_variants").select("id,external_id,options,sku,price_amount,is_active").eq("business_id", businessId).eq("product_id", productId).eq("is_active", true).order("position"),
    db.from("businesses").select("product_fields,optional_customer_fields").eq("id", businessId).maybeSingle(),
  ]);
  if (product.error || variants.error || business.error || !product.data || !business.data) return null;
  const optional = Array.isArray(business.data.optional_customer_fields) ? business.data.optional_customer_fields.filter((f: unknown): f is string => typeof f === "string") : [];
  const preview = buildOrderPreview({ variants: (variants.data ?? []) as ProductVariant[], lists: choiceLists(product.data.attributes), attributes: product.data.attributes,
    priceUnit: typeof product.data.price_unit === "string" && product.data.price_unit.trim() ? product.data.price_unit.trim() : null,
    spec: product.data.source === "linked" ? readSpec(product.data.external_spec) : null, fields: readBusinessFields(business.data.product_fields) }, optional);
  const saved = product.data.agent_order_review as { signature?: unknown; reviewedAt?: unknown } | null;
  return { preview, review: saved && typeof saved.reviewedAt === "string" ? { reviewedAt: saved.reviewedAt, current: saved.signature === preview.signature } : null };
}
