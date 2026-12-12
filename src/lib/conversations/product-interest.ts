import type { SupabaseClient } from "@supabase/supabase-js";
import type { ConversationStatePayload } from "@/lib/workflows/engine";
import { recordCapabilityEvents } from "@/lib/tracking/events";

/**
 * Product interest from what a committed customer-agent turn already holds (docs/research/assistant-phase4-entity-
 * contract.md §5). No model call and no text matching: only product ids the server itself produced or matched.
 *   presented   the reply's server-rendered catalog references (turn.presentedProducts)
 *   referenced  the customer pointed at the product by id (the business's own post, story or product photo)
 *   requested   an order process for the product began in this turn (a product the state did not hold before)
 * A presentation or a reference is not purchase interest; with_interest only says the same turn carried the agent's
 * reading of buying interest. Ordered products come from orders, never from here.
 */
export type InterestKind = "presented" | "referenced" | "requested";
export type InterestEvent = { product_id: string; kind: InterestKind; with_interest: boolean };

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_EVENTS = 40;

/** The order process's product per instance (runtime.instances[].productWorkflow.productId). */
function orderProducts(state: ConversationStatePayload | null | undefined): Map<string, string> {
  const out = new Map<string, string>();
  for (const [id, instance] of Object.entries(state?.runtime?.instances ?? {})) {
    const product = instance?.productWorkflow?.productId;
    if (typeof product === "string" && UUID.test(product)) out.set(id, product);
  }
  return out;
}

export function productInterestEvents(input: {
  presented: readonly { id: string }[] | undefined; referenced: readonly string[] | undefined;
  previous: ConversationStatePayload | null | undefined; next: ConversationStatePayload | null | undefined; interest: boolean;
}): InterestEvent[] {
  const events = new Map<string, InterestEvent>();
  const add = (product: string, kind: InterestKind, withInterest: boolean) => {
    if (!UUID.test(product)) return;
    const key = `${kind}:${product.toLowerCase()}`;
    if (!events.has(key)) events.set(key, { product_id: product.toLowerCase(), kind, with_interest: withInterest });
  };
  // A presentation is the agent's act: it never carries the customer's interest.
  for (const p of input.presented ?? []) add(p.id, "presented", false);
  for (const id of input.referenced ?? []) add(id, "referenced", input.interest);
  // Requested: an instance whose product is new in this turn (started, or its product changed); one kept is not new.
  const before = orderProducts(input.previous);
  for (const [instance, product] of orderProducts(input.next)) if (before.get(instance) !== product) add(product, "requested", input.interest);
  return [...events.values()].slice(0, MAX_EVENTS);
}

/**
 * Records a committed turn's events once (record_product_interest is idempotent per evidence key). Best effort: a
 * failure never touches the turn; it is tracked as customer.product_interest failed, with codes only.
 */
export async function recordProductInterest(db: SupabaseClient, input: { businessId: string; conversationId: string;
  messageId: string | null; jobId: string | number; at: string; events: InterestEvent[] }) {
  if (!input.events.length) return;
  const evidence = input.messageId && UUID.test(input.messageId) ? `message:${input.messageId}` : `job:${String(input.jobId).replace(/[^A-Za-z0-9-]/g, "").slice(0, 64)}`;
  const kinds = [...new Set(input.events.map(e => e.kind))].sort().join("+");
  try {
    const { error } = await db.rpc("record_product_interest", { p_business: input.businessId, p_conversation: input.conversationId,
      p_evidence: evidence, p_at: input.at, p_events: input.events });
    await recordCapabilityEvents([{ businessId: input.businessId, capability: "customer.product_interest", mode: "live", conversationId: input.conversationId,
      point: error ? "failed" : "recorded", reason: error ? (error.code === "PGRST202" ? "not_migrated" : "store_failed") : kinds }]);
  } catch {
    await recordCapabilityEvents([{ businessId: input.businessId, capability: "customer.product_interest", mode: "live", conversationId: input.conversationId,
      point: "failed", reason: "store_failed" }]).catch(() => undefined);
  }
}

/** How long a committed turn waits for its interest write; past it the write may still land (idempotent) but the turn goes on. */
export const INTEREST_WAIT_MS = 2000;

/**
 * The post-commit step of a customer turn: builds the events and records them, bounded and without throwing. The turn
 * is already committed and its reply stored; nothing here can fail it, retry it, call a model or delay it past
 * INTEREST_WAIT_MS. A failure is tracked (codes only).
 */
export async function recordTurnInterest(build: () => InterestEvent[], record: (events: InterestEvent[]) => Promise<void>,
  track: (reason: "build_failed" | "timeout") => Promise<unknown>, waitMs = INTEREST_WAIT_MS) {
  let events: InterestEvent[];
  try { events = build(); } catch { await track("build_failed").catch(() => undefined); return; }
  if (!events.length) return;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const late = new Promise<"timeout">(resolve => { timer = setTimeout(() => resolve("timeout"), waitMs); });
  try {
    const outcome = await Promise.race([record(events).then(() => "done" as const, () => "done" as const), late]);
    if (outcome === "timeout") await track("timeout").catch(() => undefined);
  } finally { clearTimeout(timer); }
}
