import type { SupabaseClient } from "@supabase/supabase-js";
import { authenticatedReadClient } from "@/lib/auth/read-client";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { participantAvatarUrl } from "@/lib/conversations/participant-avatar";
import { InboxReadError, loadThreadMessages } from "@/lib/conversations/inbox-read";
import { ORDER_ITEMS_SELECT, orderItemSummary } from "@/lib/orders/item-summary";
import { BriefingError } from "./briefing";
import type { AttentionDetail, AttentionItem, AttentionMessage, AttentionSubject } from "./attention-model";

type Conversation = {
  id: string; channel: string | null; customer_id: string | null; participant_username: string | null; participant_display_name: string | null;
  participant_avatar_path: string | null; participant_avatar_checked_at: string | null; last_message_preview: string | null; lead_interest: string | null;
  customers: { display_name: string | null; username: string | null } | null;
};
type Order = {
  id: string; order_number: number; status: string; total_amount: number | null; currency: string | null; conversation_id: string | null;
  customer_id: string | null; created_at: string; customers: { display_name: string | null; username: string | null } | null; order_items: unknown;
};
const conversationColumns = "id,channel,customer_id,participant_username,participant_display_name,participant_avatar_path,participant_avatar_checked_at,last_message_preview,lead_interest,customers(display_name,username)";
const orderColumns = `id,order_number,status,total_amount,currency,conversation_id,customer_id,created_at,customers(display_name,username),${ORDER_ITEMS_SELECT}`;
const text = (value: string | null | undefined) => value?.trim() || undefined;
const one = <T,>(value: T | T[] | null): T | null => Array.isArray(value) ? value[0] ?? null : value;
const objectOf = (item: AttentionItem) => item.evidence?.objectId;

function orderSummary(order: Order): AttentionSubject["order"] {
  return { id: order.id, number: order.order_number, status: order.status, total: order.total_amount, currency: order.currency,
    items: orderItemSummary(order.order_items).reduce((sum, line) => sum + line.quantity, 0) };
}

/** Who wrote in a conversation, as the Inbox names them: the account's name, else the customer's, else the username. */
export type Speaker = { name: string; username?: string; channel?: string; avatarUrl: string | null };
function speakerOf(businessId: string, chat: Conversation): Speaker {
  const customer = chat.customers;
  return {
    name: text(chat.participant_display_name) ?? text(customer?.display_name) ?? text(chat.participant_username) ?? text(customer?.username) ?? "Klient",
    username: text(chat.participant_username) ?? text(customer?.username), channel: chat.channel ?? undefined,
    avatarUrl: participantAvatarUrl(businessId, chat.id, chat.participant_avatar_path, chat.participant_avatar_checked_at),
  };
}

/** The person behind each of these conversations of this business; conversations that cannot be read are left out. */
export async function describeSpeakers(db: SupabaseClient, businessId: string, conversationIds: string[]): Promise<Map<string, Speaker>> {
  const ids = [...new Set(conversationIds)].slice(0, 200);
  const speakers = new Map<string, Speaker>();
  if (!ids.length) return speakers;
  const read = await db.from("conversations").select(conversationColumns).eq("business_id", businessId).in("id", ids);
  if (read.error) throw read.error;
  for (const row of (read.data ?? []) as unknown as Conversation[]) speakers.set(row.id, speakerOf(businessId, { ...row, customers: one(row.customers) }));
  return speakers;
}

/**
 * Adds who and what each detector item is about: the customer's name and photo, the latest message, the recorded
 * interest and the order. Reads only this business's rows; an item whose rows cannot be read keeps its own text.
 * Display only: it changes no id, so neither the fingerprint nor what the daily monitor stores.
 */
export async function describeSubjects(db: SupabaseClient, businessId: string, items: AttentionItem[]): Promise<AttentionItem[]> {
  const chats = items.filter(item => item.kind === "waiting_lead" || item.kind === "unanswered_customer").flatMap(item => objectOf(item) ?? []);
  const orderIds = items.filter(item => item.kind === "stalled_order").flatMap(item => objectOf(item) ?? []);
  if (!chats.length && !orderIds.length) return items;
  try {
    const orders = new Map<string, Order>();
    if (orderIds.length) {
      const read = await db.from("orders").select(orderColumns).eq("business_id", businessId).in("id", orderIds);
      if (read.error) throw read.error;
      for (const order of (read.data ?? []) as unknown as Order[]) orders.set(order.id, order);
    }
    const conversationIds = [...new Set([...chats, ...[...orders.values()].flatMap(order => order.conversation_id ?? [])])];
    const conversations = new Map<string, Conversation>();
    if (conversationIds.length) {
      const read = await db.from("conversations").select(conversationColumns).eq("business_id", businessId).in("id", conversationIds);
      if (read.error) throw read.error;
      for (const row of (read.data ?? []) as unknown as Conversation[]) conversations.set(row.id, { ...row, customers: one(row.customers) });
    }
    // The latest order of each customer a conversation item is about, newest first.
    const customers = [...new Set(chats.flatMap(id => conversations.get(id)?.customer_id ?? []))];
    const latest = new Map<string, Order>();
    if (customers.length) {
      const read = await db.from("orders").select(orderColumns).eq("business_id", businessId).in("customer_id", customers)
        .order("created_at", { ascending: false }).limit(50);
      if (read.error) throw read.error;
      for (const order of (read.data ?? []) as unknown as Order[]) if (order.customer_id && !latest.has(order.customer_id)) latest.set(order.customer_id, order);
    }
    return items.map(item => {
      const id = objectOf(item);
      if (!id) return item;
      const order = item.kind === "stalled_order" ? orders.get(id) : undefined;
      const chat = conversations.get(item.kind === "stalled_order" ? order?.conversation_id ?? "" : id);
      if (item.kind === "stalled_order" ? !order : !chat) return item;
      const customer = chat?.customers ?? one(order?.customers ?? null);
      const known = order ?? (chat?.customer_id ? latest.get(chat.customer_id) : undefined);
      // An order's customer names the person when the conversation's own record has no name.
      const who = chat ? speakerOf(businessId, { ...chat, customers: customer }) : null;
      const subject: AttentionSubject = {
        name: who?.name ?? text(customer?.display_name) ?? text(customer?.username) ?? "Klient",
        username: who?.username ?? text(customer?.username), channel: who?.channel,
        avatarUrl: who?.avatarUrl ?? null,
        conversationId: chat?.id, preview: text(chat?.last_message_preview), interest: text(chat?.lead_interest),
        order: known ? orderSummary(known) : undefined,
      };
      return { ...item, subject };
    });
  } catch {
    // The items are already correct without it; the page shows their own text.
    return items;
  }
}

/** The kind of object an item id names. Ids are created by the detectors; anything else is refused. */
function parseSource(sourceId: string): { kind: "conversation" | "order"; id: string } | null {
  const match = /^(lead|unanswered|order):([0-9a-f-]{36})$/i.exec(sourceId);
  if (!match) return null;
  return { kind: match[1] === "order" ? "order" : "conversation", id: match[2] };
}

function message(row: { id: string; direction: string; source: string; body: string | null; media: unknown; customer_deleted_at: string | null; created_at: string }): AttentionMessage {
  return { id: row.id, from: row.direction === "inbound" ? "customer" : row.source === "staff" ? "staff" : "agent",
    text: (row.body ?? "").slice(0, 600), media: Boolean(row.media) && (!Array.isArray(row.media) || row.media.length > 0),
    deleted: Boolean(row.customer_deleted_at), at: row.created_at };
}

/**
 * The conversation an attention item is about, with the Inbox's access: the business, the inbox module and, for an
 * order, the orders module. Shared by the item detail and the case understanding, so both read exactly what the
 * owner may open. Throws BriefingError (400, 401, 403, 404, 503).
 */
export async function authorizeAttentionSource(slug: string, sourceId: string, request?: Request) {
  const source = parseSource(sourceId);
  if (!source) throw new BriefingError(400);
  const identity = await authenticatedReadClient(request);
  if (!identity) throw new BriefingError(401);
  const { db, user } = identity;
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) throw new BriefingError(403);
  const businessId = access.business.id;
  for (const required of source.kind === "order" ? ["inbox", "orders"] : ["inbox"]) {
    const allowed = await db.rpc("current_user_module_allowed", { p_business: businessId, p_module: required });
    if (allowed.error) throw new BriefingError(503);
    if (allowed.data !== true) throw new BriefingError(403);
  }
  let conversationId: string | null = source.id;
  let lines: { name: string; quantity: number }[] | undefined;
  if (source.kind === "order") {
    const order = await db.from("orders").select(`id,conversation_id,${ORDER_ITEMS_SELECT}`).eq("business_id", businessId).eq("id", source.id).maybeSingle();
    if (order.error) throw new BriefingError(503);
    if (!order.data) throw new BriefingError(404);
    conversationId = order.data.conversation_id;
    lines = orderItemSummary(order.data.order_items);
  } else {
    const chat = await db.from("conversations").select("id").eq("business_id", businessId).eq("id", source.id).maybeSingle();
    if (chat.error) throw new BriefingError(503);
    if (!chat.data) throw new BriefingError(404);
  }
  return { db, userId: user.id, businessId, source, conversationId, lines };
}

/** A reading made before the owner opened the item (attention-auto-reading.ts#readyAnalysis), passed in by the route. */
export type ReadyAnalysis = (db: SupabaseClient, businessId: string, sourceId: string, conversationId: string | null) => Promise<AttentionDetail["analysis"] | null>;

/** The latest messages of the conversation an item is about, and an order's lines, read when the owner opens it. */
export async function loadAttentionDetail(slug: string, sourceId: string, request?: Request, ready?: ReadyAnalysis): Promise<AttentionDetail> {
  const { db, businessId, conversationId, lines } = await authorizeAttentionSource(slug, sourceId, request);
  try {
    const [messages, analysis] = await Promise.all([
      conversationId ? loadThreadMessages(db, businessId, conversationId, 4).then(rows => rows.map(message)) : [],
      // A reading that cannot be checked is not shown; the owner can still ask for one.
      ready ? ready(db, businessId, sourceId, conversationId).catch(() => null) : null,
    ]);
    return { messages, ...(lines ? { order: { lines } } : {}), ...(analysis ? { analysis } : {}) };
  } catch (error) {
    if (error instanceof InboxReadError) throw new BriefingError(503);
    throw error;
  }
}
