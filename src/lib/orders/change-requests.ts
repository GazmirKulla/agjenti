import { createServiceSupabase } from "@/lib/supabase/service";
import { conversationNoticeHref } from "@/lib/conversations/notice-subject";
import { amendOrder, readChangeValues, type OrderChangeValues } from "./amend";

/**
 * A change of an order the customer asked for and confirmed in the conversation, recorded by the Agent. It changes
 * nothing until staff accept it; accepting goes through the order editor's path (amendOrder), with the request's
 * id as the change id, so an unclear answer from the website can be retried without changing the order twice.
 */
export type OrderChangeRequest = { id: string; orderId: string; orderNumber: number | null; conversationId: string | null;
  changes: OrderChangeValues; status: "proposed" | "applied" | "dismissed" | "refused" | "replaced"; error: string | null; createdAt: string;
  /** The order's details as they are now, for the review next to the request. */
  current: { name: string | null; phone: string | null; city: string | null; address: string | null; note: string | null } };

const columns = "id,order_id,conversation_id,changes,status,error,created_at,orders!inner(order_number,customer:payload->customer,note:payload->note)";
function toRequest(row: Record<string, unknown>): OrderChangeRequest {
  const order = (Array.isArray(row.orders) ? row.orders[0] : row.orders) as Record<string, unknown> | undefined;
  const customer = (order?.customer && typeof order.customer === "object" ? order.customer : {}) as Record<string, unknown>;
  const str = (v: unknown) => (typeof v === "string" && v.trim() ? v : null);
  return { id: String(row.id), orderId: String(row.order_id), orderNumber: typeof order?.order_number === "number" ? order.order_number : null,
    conversationId: str(row.conversation_id), changes: readChangeValues(row.changes) ?? {}, status: row.status as OrderChangeRequest["status"],
    error: str(row.error), createdAt: String(row.created_at),
    current: { name: str(customer.name), phone: str(customer.phone), city: str(customer.city), address: str(customer.address), note: str(order?.note) } };
}

/** Records the request (once per Agent action); an older open request for the same order is replaced by it. */
export async function proposeOrderChange(input: { businessId: string; orderId: string; conversationId: string; requestKey: string; changes: OrderChangeValues }) {
  const db = createServiceSupabase();
  const existing = await readRequestByKey(input.businessId, input.requestKey).catch(() => undefined);
  if (existing === undefined) return null;
  if (existing) return existing;
  const replaced = await db.from("order_change_requests").update({ status: "replaced", decided_at: new Date().toISOString() })
    .eq("business_id", input.businessId).eq("order_id", input.orderId).eq("status", "proposed");
  if (replaced.error) return null;
  const { data, error } = await db.from("order_change_requests").insert({ business_id: input.businessId, order_id: input.orderId,
    conversation_id: input.conversationId, request_key: input.requestKey, changes: input.changes }).select(columns).single();
  if (error || !data) {
    // A concurrent run of the same action already recorded it.
    return await readRequestByKey(input.businessId, input.requestKey).catch(() => null);
  }
  const request = toRequest(data as Record<string, unknown>);
  await notifyOwners(input.businessId, request).catch(() => undefined);
  return request;
}

export async function readRequestByKey(businessId: string, requestKey: string): Promise<OrderChangeRequest | null> {
  const { data, error } = await createServiceSupabase().from("order_change_requests").select(columns)
    .eq("business_id", businessId).eq("request_key", requestKey).maybeSingle();
  if (error) throw new Error("order_change_unavailable");
  return data ? toRequest(data as Record<string, unknown>) : null;
}

/** The open requests of a conversation, newest first. */
export async function openChangeRequests(businessId: string, conversationId: string): Promise<OrderChangeRequest[]> {
  const { data, error } = await createServiceSupabase().from("order_change_requests").select(columns)
    .eq("business_id", businessId).eq("conversation_id", conversationId).eq("status", "proposed").order("created_at", { ascending: false }).limit(10);
  if (error) throw new Error("order_change_unavailable");
  return (data ?? []).map(row => toRequest(row as Record<string, unknown>));
}

export type ChangeDecisionOutcome =
  | { ok: true; status: "applied" | "dismissed" }
  | { ok: false; error: string; status: number; settled: boolean };

/**
 * Staff's decision. Accepting changes the order through amendOrder (the website decides for its orders): accepted
 * marks the request applied, a refusal marks it refused, an unclear answer leaves it open to accept again.
 */
export async function decideChangeRequest(input: { businessId: string; userId: string; requestId: string; decision: "accept" | "dismiss" }): Promise<ChangeDecisionOutcome> {
  const db = createServiceSupabase();
  const { data, error } = await db.from("order_change_requests").select(columns).eq("business_id", input.businessId).eq("id", input.requestId).maybeSingle();
  if (error) return { ok: false, error: "Kërkesa nuk u lexua. Provo përsëri.", status: 503, settled: false };
  if (!data) return { ok: false, error: "Kërkesa nuk u gjet.", status: 404, settled: true };
  const request = toRequest(data as Record<string, unknown>);
  if (request.status !== "proposed") return { ok: false, error: "Kjo kërkesë është trajtuar ose zëvendësuar nga një më e re.", status: 409, settled: true };
  const finish = async (status: "applied" | "dismissed" | "refused", why: string | null) => {
    const { data: updated, error: updateError } = await db.from("order_change_requests").update({ status, error: why, decided_by: input.userId, decided_at: new Date().toISOString() })
      .eq("business_id", input.businessId).eq("id", request.id).eq("status", "proposed").select("id");
    return !updateError && Boolean(updated?.length);
  };
  if (input.decision === "dismiss") {
    return await finish("dismissed", null) ? { ok: true, status: "dismissed" } : { ok: false, error: "Kërkesa nuk u përditësua. Rifresko faqen.", status: 409, settled: false };
  }
  const outcome = await amendOrder({ businessId: input.businessId, userId: input.userId, orderId: request.orderId, changeId: request.id, changes: request.changes });
  if (outcome.ok) {
    await finish("applied", null);
    return { ok: true, status: "applied" };
  }
  // A definitive refusal (by the website or by the order's rules) closes the request; anything else stays open.
  if (outcome.change?.status === "rejected" || outcome.status === 400 || outcome.status === 404) {
    await finish("refused", (outcome.change?.error ?? outcome.error).slice(0, 120));
    return { ok: false, error: outcome.error, status: outcome.status, settled: true };
  }
  return { ok: false, error: outcome.error, status: outcome.status, settled: false };
}

/** Tells the business's owners on Kreu, with a link to the conversation. */
async function notifyOwners(businessId: string, request: OrderChangeRequest) {
  if (!request.conversationId) return;
  const db = createServiceSupabase();
  const [{ data: business }, { data: owners }] = await Promise.all([
    db.from("businesses").select("slug").eq("id", businessId).maybeSingle(),
    db.from("business_users").select("user_id").eq("business_id", businessId).eq("role", "owner"),
  ]);
  if (!business?.slug || !owners?.length) return;
  const changed = [...Object.keys(request.changes.customer ?? {}), ...(request.changes.note !== undefined ? ["note"] : [])];
  const names: Record<string, string> = { name: "emri", phone: "telefoni", city: "qyteti", address: "adresa", note: "shënimi" };
  await db.from("business_attention_events").insert(owners.map(owner => ({ business_id: businessId, user_id: owner.user_id, source_id: `order_change:${request.id}`,
    title: `Klienti kërkon ndryshim të porosisë${request.orderNumber ? ` #${request.orderNumber}` : ""}`,
    detail: `Ndryshon: ${changed.map(k => names[k] ?? k).join(", ")}. Pranoje ose refuzoje te biseda.`,
    href: conversationNoticeHref(business.slug, request.conversationId!) })));
}
