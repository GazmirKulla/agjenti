/**
 * Phase 4 entity readers (docs/research/assistant-phase4-entity-contract.md §3): one product, one customer, the
 * published process and what the automatic process can do now, read for the requesting business only. The numbers come
 * from the analytics reader's own path (runAnalytics: the catalog's SQL, its module, switch and coverage); this file
 * reads records and shapes facts. Nothing is written, no model is called, nothing is read from text.
 *
 * Evidence classes stay apart: the record (verified), what the customer said (customer_declared: which contact fields
 * they gave, never the values), and the agent's readings (ai_interpretation). Personal data is the display name only.
 */
import { createServiceSupabase } from "@/lib/supabase/service";
import { albanianDate } from "@/lib/dates/albanian-date";
import { effectivePrice, otherEffectivePrices } from "@/lib/products/effective-price";
import { customerPriceText, orderablePrice, priceMode } from "@/lib/products/pricing";
import { productCurrencies, unitPriceIn } from "@/lib/currency/other-prices";
import { profileKeys } from "@/lib/workflows/context";
import { automaticProcessPreview, AUTOMATIC_CAPABILITY_LABELS } from "@/lib/orchestration/automatic-process";
import { loadVisualVersion } from "@/lib/workflows/visual/store";
import type { VisualGraphV2, VisualNodeKind } from "@/lib/workflows/visual/types";
import { productImage } from "@/lib/products/photo-link";
import { runAnalytics, type AnalyticsScope } from "./analytics/executor";
import type { AnalyticsArgs } from "./reader-contracts";
import type { Fact, ReaderOutput } from "./readers";

type Scope = AnalyticsScope & { slug: string };
const home = (slug: string) => `/b/${encodeURIComponent(slug)}`;
const off = (status: ReaderOutput["status"], reason?: string): ReaderOutput => ({ status, complete: false, ...(reason ? { reason } : {}), facts: [] });

/** One analytics reading as a fact for an entity: the catalog's own result, or why it is missing (never a zero). */
async function metric(scope: Scope, args: AnalyticsArgs): Promise<{ fact: Record<string, unknown>; complete: boolean } | { missing: string }> {
  const outcome = await runAnalytics(scope, args);
  if (outcome.status !== "read") return { missing: "reason" in outcome ? `${outcome.status}:${outcome.reason}` : outcome.status };
  return { fact: outcome.built.fact, complete: outcome.built.complete };
}
const LAST_30: Pick<AnalyticsArgs, "period" | "days"> = { period: "last_n_days", days: 30 };
const LAST_YEAR: Pick<AnalyticsArgs, "period" | "days"> = { period: "last_n_days", days: 366 };

const STOCK = (row: { stock_mode: string | null; stock_quantity: number | null }) =>
  row.stock_mode && row.stock_mode !== "off" ? (row.stock_quantity === null ? "Stoku i panjohur" : `${row.stock_quantity} në stok`) : "Pa ndjekje stoku";
const AVAILABILITY: Record<string, string> = { available: "Në dispozicion", reserved: "E rezervuar", sold: "E shitur", rented: "E dhënë me qira" };

type ProductRow = { id: string; name: string | null; price_amount: number | null; currency: string | null; price_mode: string | null; price_max: number | null;
  price_unit: string | null; other_prices: unknown; is_active: boolean | null; archived_at: string | null; availability: string | null; stock_mode: string | null;
  stock_quantity: number | null; image_url: string | null; item_kind: string | null; created_at: string };

export async function readProductDetail(scope: Scope, productId: string): Promise<ReaderOutput> {
  const found = await createServiceSupabase().from("products")
    .select("id,name,price_amount,currency,price_mode,price_max,price_unit,other_prices,is_active,archived_at,availability,stock_mode,stock_quantity,image_url,item_kind,created_at")
    .eq("business_id", scope.businessId).eq("id", productId).maybeSingle();
  if (found.error) throw new Error("reader_unavailable");
  const row = found.data as ProductRow | null;
  // Another business's id reads as absent.
  if (!row) return off("not_found");
  // The price comes from the variants on sale (effective-price.ts): the stored one may be only the cheapest.
  const read = await createServiceSupabase().from("product_variants").select("options,price_amount,other_prices").eq("business_id", scope.businessId)
    .eq("product_id", row.id).eq("is_active", true).order("position").limit(200);
  if (read.error) throw new Error("reader_unavailable");
  const variants = (read.data ?? []) as { options: Record<string, string> | null; price_amount: number | null; other_prices: unknown }[];
  const own = customerPriceText({ ...effectivePrice(row, variants), currency: row.currency, price_unit: row.price_unit });
  const others = otherEffectivePrices(row, variants).flatMap(p => customerPriceText(p) ?? []);
  const pricing = { currency: row.currency, basePrice: orderablePrice(row), otherPrices: row.other_prices };
  const variantPrices = priceMode(row.price_mode) === "request" ? [] : variants.slice(0, 20).map(v => ({ variant: Object.values(v.options ?? {}).join(", "),
    price: productCurrencies(pricing, [v]).flatMap(code => { const amount = unitPriceIn(pricing, v, code); return amount === null ? [] : [`${amount} ${code}`]; }).join(" · ") || null }));
  const price = [own ?? (priceMode(row.price_mode) === "request" ? "Sipas kërkesës" : null), ...others].filter(Boolean).join(" · ") || null;
  const status = row.archived_at ? "Arkivuar" : row.is_active ? "Aktiv" : "Joaktiv";
  const cite = { type: "product" as const, id: row.id, label: (row.name ?? "Produkt").slice(0, 60), href: `${home(scope.slug)}/products/${row.id}` };
  const facts: Fact[] = [{ class: "verified", standing: "current", at: row.created_at, cite,
    values: { product: row.name, price, ...(variantPrices.length ? { variantPrices, ...(variants.length > variantPrices.length ? { variantsTotal: variants.length } : {}) } : {}), status, availability: AVAILABILITY[row.availability ?? ""] ?? null, stock: STOCK(row), kind: row.item_kind ?? "product",
      image: productImage(row.image_url, scope.businessId) ? "recorded" : "none" } }];
  // Verified sales and the recorded interest by class, from the analytics catalog (30 days), each with its own coverage.
  const reads: [string, AnalyticsArgs][] = [["ordered", { metric: "items.units", ...LAST_30, product_id: row.id } as AnalyticsArgs],
    ["presented", { metric: "products.presented", ...LAST_30, product_id: row.id } as AnalyticsArgs],
    ["referenced", { metric: "products.referenced", ...LAST_30, product_id: row.id } as AnalyticsArgs],
    ["requested", { metric: "products.requested", ...LAST_30, product_id: row.id } as AnalyticsArgs]];
  const results = await Promise.all(reads.map(([, a]) => metric(scope, a)));
  let complete = true;
  const missing: string[] = [];
  results.forEach((r, i) => {
    const [name] = reads[i];
    if ("missing" in r) { complete = false; missing.push(`${name}:${r.missing}`); return; }
    if (!r.complete) complete = false;
    facts.push({ class: name === "requested" ? "ai_interpretation" : "verified", standing: r.complete ? "current" : "incomplete", at: null, cite,
      values: { productMetric: name, ...r.fact } });
  });
  const image = productImage(row.image_url, scope.businessId);
  return { status: "read", complete, ...(missing.length ? { reason: missing.join(",").slice(0, 120) } : {}), facts, ...(image ? { media: { image } } : {}) };
}

type CustomerRow = { id: string; display_name: string | null; username: string | null; phone: string | null; created_at: string; archived_at: string | null };
type ConversationRow = { id: string; channel: string | null; last_message_at: string | null; instagram_participant_id: string | null; whatsapp_participant_id: string | null };

export async function readCustomerDetail(scope: Scope, customerId: string): Promise<ReaderOutput> {
  const db = createServiceSupabase();
  const found = await db.from("customers").select("id,display_name,username,phone,created_at,archived_at").eq("business_id", scope.businessId).eq("id", customerId).maybeSingle();
  if (found.error) throw new Error("reader_unavailable");
  const row = found.data as CustomerRow | null;
  if (!row) return off("not_found");
  const conversations = await db.from("conversations").select("id,channel,last_message_at,instagram_participant_id,whatsapp_participant_id")
    .eq("business_id", scope.businessId).eq("customer_id", row.id).order("last_message_at", { ascending: false, nullsFirst: false }).limit(20);
  if (conversations.error) throw new Error("reader_unavailable");
  const convs = (conversations.data ?? []) as ConversationRow[];
  const name = row.display_name?.trim() || (row.username ? `@${row.username}` : "Klient pa emër");
  const cite = { type: "customer" as const, id: row.id, label: name.slice(0, 60), href: `${home(scope.slug)}/customers/${row.id}` };
  const channels = [...new Set(convs.map(c => c.channel).filter((c): c is string => Boolean(c)))];
  const facts: Fact[] = [{ class: "verified", standing: row.archived_at ? "superseded" : "current", at: row.created_at, cite,
    values: { customer: name, since: albanianDate(row.created_at), lastActivity: convs[0]?.last_message_at ?? null, channels, conversations: convs.length, contact: row.phone ? "phone_recorded" : "none", archived: Boolean(row.archived_at) } }];
  // What the customer said themselves (format-checked contact memory): which fields, never their values.
  const participants = convs.flatMap(c => c.instagram_participant_id ? [{ id: c.instagram_participant_id, channel: "instagram" }] : c.whatsapp_participant_id ? [{ id: c.whatsapp_participant_id, channel: "whatsapp" }] : []);
  if (participants.length) {
    const profiles = await db.from("conversation_profiles").select("participant_id,channel,profile,updated_at").eq("business_id", scope.businessId)
      .in("participant_id", [...new Set(participants.map(p => p.id))]).limit(10);
    if (!profiles.error) {
      const given = new Set<string>(); let at: string | null = null;
      for (const p of (profiles.data ?? []) as { participant_id: string; channel: string; profile: Record<string, { validated?: unknown; value?: unknown }> | null; updated_at: string | null }[]) {
        if (!participants.some(x => x.id === p.participant_id && x.channel === p.channel)) continue;
        for (const key of profileKeys) if (p.profile?.[key]?.validated === true && typeof p.profile[key].value === "string") given.add(key);
        if (p.updated_at && (!at || p.updated_at > at)) at = p.updated_at;
      }
      if (given.size) facts.push({ class: "customer_declared", standing: "current", at, cite, values: { declaredFields: profileKeys.filter(k => given.has(k)) } });
    }
  }
  // Orders placed by this customer over the last year, from the analytics catalog (per currency, never added).
  const orders = await metric(scope, { metric: "orders.value", ...LAST_YEAR, customer_id: row.id } as AnalyticsArgs);
  if ("missing" in orders) return { status: "read", complete: false, reason: `orders:${orders.missing}`.slice(0, 120), facts };
  facts.push({ class: "verified", standing: orders.complete ? "current" : "incomplete", at: null, cite, values: { customerMetric: "orders", ...orders.fact } });
  return { status: "read", complete: orders.complete, facts };
}

/** A workflow node as the protocol's graph names it. */
const NODE_KIND: Partial<Record<VisualNodeKind, "start" | "condition" | "confirm" | "handoff" | "end">> = { start: "start", condition: "condition", confirm: "confirm", handoff: "handoff", end: "end" };
export type FlowGraph = { flow: string; label: string; kind: string; nodes: { key: string; label: string; kind: string }[]; edges: { from: string; to: string; label?: string }[]; cut: boolean };

/** Each flow of a graph as nodes and edges inside it, keyed n1, n2 … in flow order; at most 24 nodes and 40 edges. */
export function flowGraphs(graph: VisualGraphV2, only?: string): FlowGraph[] {
  return graph.flows.filter(f => !only || f.id === only).map(flow => {
    const ids = flow.nodeIds.filter(id => graph.nodes.some(n => n.id === id));
    const shown = ids.slice(0, 24);
    const key = new Map(shown.map((id, i) => [id, `n${i + 1}`]));
    const nodes = shown.map(id => { const n = graph.nodes.find(x => x.id === id)!; return { key: key.get(id)!, label: (n.label?.trim() || n.kind).slice(0, 80), kind: NODE_KIND[n.kind] ?? "step" }; });
    const inside = graph.edges.filter(e => key.has(e.source) && key.has(e.target));
    const edges = inside.slice(0, 40).map(e => ({ from: key.get(e.source)!, to: key.get(e.target)!, ...(e.port === "yes" ? { label: "po" } : e.port === "no" ? { label: "jo" } : {}) }));
    return { flow: flow.id, label: flow.label, kind: flow.kind, nodes, edges, cut: ids.length > shown.length || inside.length > edges.length };
  });
}

/** The process the agent follows now: the business's own published workflow when it runs, else the automatic one. */
export async function readWorkflow(scope: Scope, flow?: string): Promise<ReaderOutput> {
  const db = createServiceSupabase();
  const own = scope.modules.includes("workflows")
    ? await db.from("visual_workflows").select("published_version_id,enabled").eq("business_id", scope.businessId).maybeSingle() : null;
  if (own?.error) throw new Error("reader_unavailable");
  const published = own?.data?.enabled && own.data.published_version_id ? (await loadVisualVersion(scope.businessId, own.data.published_version_id))?.graph ?? null : null;
  let graph: VisualGraphV2 | null = published?.version === 2 ? published : null;
  const source = graph ? "own" : "automatic";
  if (!graph) graph = (await automaticProcessPreview(scope.businessId))?.graph ?? null;
  if (!graph) return off("empty");
  const flows = flowGraphs(graph, flow);
  if (!flows.length) return off("not_found");
  const href = `${home(scope.slug)}/workflows`;
  const facts: Fact[] = flows.map(f => ({ class: "verified", standing: "current", at: null,
    cite: { type: "workflow" as const, id: f.flow, label: `Procesi: ${f.label}`.slice(0, 60), href },
    values: { source, flow: f.flow, label: f.label, kind: f.kind, steps: f.nodes.length, graph: { nodes: f.nodes, edges: f.edges }, ...(f.cut ? { cut: true } : {}) } }));
  return { status: "read", complete: !flows.some(f => f.cut), facts };
}

/** What the automatic process can do now and what each missing capability needs (the server's own wording). */
export async function readReadiness(scope: Scope): Promise<ReaderOutput> {
  const preview = await automaticProcessPreview(scope.businessId);
  if (!preview) return off("unavailable", "readiness_unreadable");
  const href = `${home(scope.slug)}/agents`;
  const facts: Fact[] = preview.readiness.map(r => ({ class: "verified", standing: "current", at: null,
    cite: { type: "readiness" as const, id: r.capability, label: AUTOMATIC_CAPABILITY_LABELS[r.capability], href },
    values: { capability: r.capability, label: AUTOMATIC_CAPABILITY_LABELS[r.capability], ready: r.ready, detail: r.reason } }));
  return { status: facts.length ? "read" : "empty", complete: true, facts };
}
