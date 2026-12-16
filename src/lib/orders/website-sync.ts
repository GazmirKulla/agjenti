import type { SupabaseClient } from "@supabase/supabase-js";
import type { ExternalOrderLine, ExternalOrderRead, ExternalWholeOrder } from "@/lib/integrations/zana";
import { confirmExternalOrder } from "@/lib/orders/external-status";
import { recordSystem, stepFailure } from "@/lib/tracking/system-events";

/** How keeping the website's order ended. */
export type WebsiteSyncPoint = "synced" | "unchanged" | "stale" | "busy" | "moved" | "unknown_order" | "not_offered";

type ItemRow = { product_id: string | null; variant_id: string | null; quantity: number | string; unit_amount: number | string | null;
  options: Record<string, unknown> | null; position: number | null; products: { name: string | null } | { name: string | null }[] | null };
type OrderRow = { id: string; updated_at: string; currency: string | null; total_amount: number | string | null; items_amount: number | string | null;
  discount_amount: number | string | null; fulfillment_fee?: number | string | null; external_updated_at: string | null; external_removed_at: string | null;
  customer: Record<string, unknown> | null; note: string | null; order_items: ItemRow[] | null };

/** A line as the order keeps it: the items written to order_items and the lines' snapshot in the payload. */
export type KeptLine = { product_id: string | null; product_name: string | null; variant_id: string | null; variant: string | null;
  quantity: number; unit: number | null; line_total: number | null; options: Record<string, unknown> };

const num = (v: number | string | null | undefined) => (v === null || v === undefined || v === "" ? null : Number(v));
const money = (v: number | null) => (v === null ? null : Math.round(v * 100) / 100);
const first = <T,>(v: T | T[] | null | undefined) => (Array.isArray(v) ? v[0] : v) ?? null;
const DELIVERY = ["name", "phone", "city", "address", "country"] as const;

/**
 * What changed between the order Agjenti keeps and the website's: the delivery fields, the note, the lines and the
 * amounts, with the values before. Lines are compared by product, variant, quantity and unit price; a line that stays
 * keeps its own choices (options). A unit price the website does not give is kept from the same line here, unless the
 * website prices the order in another currency: then it is unknown (null), never a price in the old currency, and the
 * lines are written again so no amount in the old currency stays (the database clears the order's other amounts).
 * `ids` maps the website's product and variant ids to Agjenti's (a product Agjenti lacks keeps its name only).
 */
export function websiteOrderChanges(order: OrderRow, whole: ExternalWholeOrder, total: number | undefined,
  ids: { products: Map<string, { id: string; name: string | null }>; variants: Map<string, string> }) {
  const changes: Record<string, unknown> = {};
  const now = [...(order.order_items ?? [])].sort((a, b) => (a.position ?? 0) - (b.position ?? 0));
  const customer = order.customer ?? {};
  const delivery: Record<string, string | null> = {};
  for (const key of DELIVERY) {
    // A website that does not give a field (the country, before contract 2.4.1) leaves the order's own.
    if (whole.customer[key] === undefined) continue;
    const was = typeof customer[key] === "string" && (customer[key] as string).trim() ? (customer[key] as string).trim() : null;
    if (was !== whole.customer[key]) delivery[key] = whole.customer[key];
  }
  if (Object.keys(delivery).length) changes.customer = delivery;
  if (whole.note !== undefined && (order.note?.trim() || null) !== whole.note) changes.note = whole.note;

  const switched = Boolean(whole.currency && whole.currency !== order.currency);
  const kept: KeptLine[] = whole.lines.map((line: ExternalOrderLine, index) => {
    const product = line.productId ? ids.products.get(line.productId) ?? null : null;
    const variantId = product && line.variantId ? ids.variants.get(`${product.id}:${line.variantId}`) ?? null : null;
    const same = now[index] && now[index].product_id === (product?.id ?? null) && now[index].variant_id === variantId ? now[index] : null;
    const unit = line.unitAmount ?? (switched ? null : num(same?.unit_amount)) ?? null;
    const name = product?.name ?? line.productName;
    return {
      product_id: product?.id ?? null, product_name: name, variant_id: variantId, variant: line.variantName, quantity: line.quantity,
      unit: money(unit), line_total: unit === null ? null : money(unit * line.quantity),
      // A line that stays keeps its choices; a new one says its variant, and its name when Agjenti lacks the product.
      options: same?.options ?? { ...(line.variantName ? { format: line.variantName } : {}), ...(product ? {} : name ? { website_product: name } : {}) },
    };
  });
  const sameLines = kept.length === now.length && kept.every((line, i) => line.product_id === now[i].product_id
    && line.variant_id === now[i].variant_id && line.quantity === Number(now[i].quantity) && line.unit === money(num(now[i].unit_amount)));
  if (!sameLines || switched) changes.lines = kept;

  const currency = whole.currency ?? order.currency;
  if (currency && currency !== order.currency) changes.currency = currency;
  if (total !== undefined && money(total) !== money(num(order.total_amount))) changes.total = money(total);
  if (whole.subtotal !== undefined && money(whole.subtotal) !== money(num(order.items_amount))) changes.itemsAmount = money(whole.subtotal);
  if (whole.discount !== undefined && (money(whole.discount) || null) !== (money(num(order.discount_amount)) || null)) changes.discount = money(whole.discount);

  const before = {
    customer: Object.fromEntries(DELIVERY.map((k) => [k, typeof customer[k] === "string" ? customer[k] : null])),
    note: order.note ?? null,
    lines: now.map((row) => {
      const unit = money(num(row.unit_amount));
      return { product_id: row.product_id, product_name: first(row.products)?.name ?? (typeof row.options?.website_product === "string" ? row.options.website_product : null),
        variant_id: row.variant_id, quantity: Number(row.quantity), unit, line_total: unit === null ? null : money(unit * Number(row.quantity)) };
    }),
    total: money(num(order.total_amount)), currency: order.currency,
    // The amounts a change of currency clears, so the values before stay on record.
    ...(switched ? { itemsAmount: money(num(order.items_amount)), discount: money(num(order.discount_amount)), fee: money(num(order.fulfillment_fee)) } : {}),
  };
  return { changes, before };
}

/**
 * Keeps the website's order on this business's order sent there as `externalOrderId`: computes what changed from the
 * order as read here and writes it in one step (apply_website_order), only while nothing moved meanwhile.
 * A website that does not give the whole order (older contract) changes nothing.
 */
export async function applyWebsiteOrder(db: SupabaseClient, businessId: string, externalOrderId: string,
  view: { whole?: ExternalWholeOrder; total?: number }): Promise<WebsiteSyncPoint> {
  const whole = view.whole;
  if (!whole) return "not_offered";
  const { data, error } = await db.from("orders")
    .select("id,updated_at,currency,total_amount,items_amount,discount_amount,fulfillment_fee,external_updated_at,external_removed_at,customer:payload->customer,note:payload->>note,order_items(product_id,variant_id,quantity,unit_amount,options,position,products(name))")
    .eq("business_id", businessId).eq("external_system", "external").eq("external_order_id", externalOrderId).maybeSingle();
  if (error) throw new Error("website_sync_read_failed");
  const order = data as OrderRow | null;
  if (!order) return "unknown_order";
  if (order.external_removed_at) return "unknown_order";
  if (order.external_updated_at && Date.parse(order.external_updated_at) >= Date.parse(whole.updatedAt)) return "stale";

  const productIds = [...new Set(whole.lines.map((l) => l.productId).filter((id): id is string => Boolean(id)))];
  const products = productIds.length
    ? await db.from("products").select("id,name,external_id").eq("business_id", businessId).in("external_id", productIds) : { data: [], error: null };
  if (products.error) throw new Error("website_sync_read_failed");
  const productMap = new Map(((products.data ?? []) as { id: string; name: string | null; external_id: string }[]).map((p) => [p.external_id, { id: p.id, name: p.name }]));
  const variantIds = [...new Set(whole.lines.map((l) => l.variantId).filter((id): id is string => Boolean(id)))];
  const ownProducts = [...productMap.values()].map((p) => p.id);
  const variants = ownProducts.length && variantIds.length
    ? await db.from("product_variants").select("id,product_id,external_id").in("product_id", ownProducts).in("external_id", variantIds) : { data: [], error: null };
  if (variants.error) throw new Error("website_sync_read_failed");
  const variantMap = new Map(((variants.data ?? []) as { id: string; product_id: string; external_id: string }[]).map((v) => [`${v.product_id}:${v.external_id}`, v.id]));

  const { changes, before } = websiteOrderChanges(order, whole, view.total, { products: productMap, variants: variantMap });
  const applied = await db.rpc("apply_website_order", { p_business: businessId, p_order: order.id, p_seen: order.updated_at,
    p_version: whole.updatedAt, p_before: before, p_changes: changes });
  if (applied.error) throw new Error("website_sync_write_failed");
  return applied.data as WebsiteSyncPoint;
}

/** Reads the order on the website now and keeps what the read proves: deleted there, or its current details. */
export async function syncWebsiteOrder(db: SupabaseClient, businessId: string, externalOrderId: string): Promise<{ read: ExternalOrderRead; point: WebsiteSyncPoint | "removed" | "unread" }> {
  const read = await confirmExternalOrder(db, businessId, externalOrderId);
  if (!read.ok) return { read, point: read.gone ? "removed" : "unread" };
  return { read, point: await applyWebsiteOrder(db, businessId, externalOrderId, read.view) };
}

/**
 * The same, recorded in Shëndeti i Agjentit as system.order_sync (codes only; the reference is the website's order id).
 * `every`: record each outcome (a notice from the website); otherwise only a kept change or a failure (staff opening it).
 */
export async function syncWebsiteOrderTracked(db: SupabaseClient, businessId: string, externalOrderId: string, every: boolean) {
  const ref = externalOrderId.slice(0, 80);
  try {
    const result = await syncWebsiteOrder(db, businessId, externalOrderId);
    if (every || result.point === "synced" || result.point === "unread")
      await recordSystem("system.order_sync", result.point, { businessId, ref, ...(result.point === "unread" ? { reason: "website_read:no_answer" } : {}) }).catch(() => undefined);
    return result;
  } catch (error) {
    await recordSystem("system.order_sync", "failed", { businessId, ref, reason: stepFailure("system.order_sync", "apply", error, ref) }).catch(() => undefined);
    throw error;
  }
}

/** What "Sinkronizo" did: how many orders it read and how each ended. */
export type WebsiteSyncSummary = { checked: number; synced: number; removed: number; unchanged: number; unread: number; failed: number; left: number };

/**
 * Reads again every order of this business on its website (the last `days`, not already deleted there) and keeps
 * what each read proves: its changes, or that it was deleted. A few at a time, within `budgetMs`; the orders not
 * reached are counted in `left` (pressing again reads them). Each order's own version check still applies.
 */
export async function syncAllWebsiteOrders(db: SupabaseClient, businessId: string,
  options: { budgetMs?: number; concurrency?: number; days?: number; now?: Date } = {}): Promise<WebsiteSyncSummary> {
  const { budgetMs = 45_000, concurrency = 4, days = 90, now = new Date() } = options;
  const since = new Date(now.getTime() - days * 86_400_000).toISOString();
  const { data, error } = await db.from("orders").select("external_order_id")
    .eq("business_id", businessId).eq("external_system", "external").not("external_order_id", "is", null)
    .is("external_removed_at", null).gte("created_at", since).order("created_at", { ascending: false }).limit(300);
  if (error) throw new Error("website_sync_list_failed");
  const ids = ((data ?? []) as { external_order_id: string }[]).map((r) => r.external_order_id);
  const summary: WebsiteSyncSummary = { checked: 0, synced: 0, removed: 0, unchanged: 0, unread: 0, failed: 0, left: 0 };
  const started = Date.now();
  let next = 0;
  const worker = async () => {
    while (next < ids.length) {
      if (Date.now() - started > budgetMs) return;
      const id = ids[next++];
      summary.checked++;
      try {
        const { point } = await syncWebsiteOrderTracked(db, businessId, id, false);
        if (point === "synced") summary.synced++;
        else if (point === "removed") summary.removed++;
        else if (point === "unread") summary.unread++;
        else summary.unchanged++;
      } catch {
        summary.failed++;
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(concurrency, ids.length) }, worker));
  summary.left = ids.length - summary.checked;
  return summary;
}
