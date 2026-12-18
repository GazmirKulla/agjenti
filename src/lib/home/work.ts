import { loadAgentBehavior } from "@/lib/agents/behavior";
import { conversationDisplayName } from "@/lib/conversations/ensure-customer";
import { loadInboxPage, type InboxRow } from "@/lib/conversations/inbox-read";
import { CANCELED_AT_COURIER, readShipments, type ShipmentView } from "@/lib/couriers/shipments";
import type { DashboardProfile } from "@/lib/dashboard/modules/types";
import { pendingReviewCount } from "@/lib/knowledge/pending-review";
import { listOpenKnowledgeRequests } from "@/lib/knowledge/requests";
import { AUTOMATIC_CAPABILITY_LABELS, activationSwitches, automaticProcessPreview, automaticStatus, type ActivationSwitches, type AutomaticCapability, type AutomaticReadiness } from "@/lib/orchestration/automatic-process";
import { refusalText } from "@/lib/orders/dispatch-detail";
import { orderCurrentState } from "@/lib/orders/status";
import { createServiceSupabase } from "@/lib/supabase/service";
import { zonedParts } from "@/lib/calendar/model";
import { homeModuleSplit } from "./modules";
import { homeRange } from "./model";

/**
 * Kreu of the app: what is there to do now, as short lists (loadHomeModules gives the figures). The agent, the
 * customers who wait for a person, then the orders or bookings the business works with, and its conversations. Which
 * parts suit the business is decided here, from the same split as the module cards. Reads only.
 */
export const HOME_SECTIONS = ["agent", "waiting", "bookings", "orders", "conversations"] as const;
export type HomeSection = (typeof HOME_SECTIONS)[number];

/** The same fields the Inbox row shows (signals: phone, orders, customer; pinned), so the app draws one row everywhere. */
export type HomeConversation = Pick<InboxRow, "id" | "channel" | "name" | "preview" | "updatedAt" | "avatarUrl" | "signals" | "pinned"> & { awaitingReply: boolean | null };
export type HomeWaiting = {
  conversationId: string; name: string;
  /** "question": the Agent did not know the answer; "handoff": the Agent passed the conversation to staff. */
  kind: "question" | "handoff";
  text: string | null; at: string | null;
  /** Until when the Agent may still write to the customer; null where that does not apply. */
  deadline: string | null;
};
/** `translate`: the label is Agjenti's own, not the website's or the courier's words. */
export type HomeOrder = {
  id: string; orderNumber: number; customer: string | null; conversationId: string | null;
  status: { label: string; translate: boolean }; problem: string | null;
  total: number | null; currency: string | null; createdAt: string; href: string;
};
export type HomeBooking = { id: string; service: string; customer: string; startsAt: string; time: string; date: string; status: "pending" | "confirmed"; href: string };
export type HomeNeed = { key: "questions" | "knowledge" | "products" | "services"; count: number; href: string };
/** One thing the Agent does for the customers: its label, whether it can be done now, and what to know about it
 * (why it cannot yet, or how many products it presents). Both texts are Agjenti's own.
 * `on`: whether the owner lets the Agent do it, only where it can be switched by itself (agent-action). */
export type HomeAction = { key: "products" | "services" | AutomaticCapability; label: string; ready: boolean; note: string | null; count?: number; on?: boolean; href: string };
export type HomeReply = { conversationId: string; name: string; body: string; at: string };

export type HomeWork = {
  sections: HomeSection[];
  agent?: { autoReply: boolean; repliesToday: number; handoffs: number; actions: HomeAction[]; needs: HomeNeed[]; replies: HomeReply[] };
  waiting?: { total: number; rows: HomeWaiting[] };
  orders?: { problems: { total: number; rows: HomeOrder[] }; latest: HomeOrder[] };
  bookings?: { timezone: string; today: HomeBooking[]; unconfirmed: { total: number; rows: HomeBooking[] }; tomorrow: number };
  /** pinned: the conversations staff pinned to Home, newest first (absent for older servers). */
  conversations?: { awaiting: HomeConversation[]; contacts: HomeConversation[]; latest: HomeConversation[]; pinned: HomeConversation[] };
  /** Sections that could not be read: the app says so instead of showing them as empty. */
  unavailable: HomeSection[];
};

const ROWS = 5, REPLIES = 3;
/** The newest conversations the lists are chosen from, read once. */
const RECENT = 100;
const PROBLEM_STATUSES = ["failed", "pending_reconciliation"];

/** Which sections this business sees, in order. Conversation sections need the Inbox. */
export function homeSections(highlighted: readonly string[], allowed: { inbox: boolean; orders: boolean; bookings: boolean }): HomeSection[] {
  const shown: Record<HomeSection, boolean> = {
    agent: true, waiting: allowed.inbox, conversations: allowed.inbox,
    orders: allowed.orders && highlighted.includes("orders"),
    bookings: allowed.bookings && highlighted.includes("bookings"),
  };
  return HOME_SECTIONS.filter((section) => shown[section]);
}

/** The lists of conversations, each newest first; those already listed as waiting for a person are not repeated. */
const short = (row: InboxRow): HomeConversation => ({ id: row.id, channel: row.channel, name: row.name, preview: row.preview,
  updatedAt: row.updatedAt, avatarUrl: row.avatarUrl, awaitingReply: row.awaitingReply, signals: row.signals, pinned: row.pinned });
/** At most this many pinned conversations on Home. */
const PINNED = 20;

export function conversationLists(rows: InboxRow[], waiting: ReadonlySet<string>, sellsProducts: boolean) {
  const left = (row: InboxRow) => Boolean(row.signals && row.signals.orders === 0 && (row.signals.phone || (!sellsProducts && row.signals.email)));
  return {
    awaiting: rows.filter((row) => row.awaitingReply === true && !waiting.has(row.id)).slice(0, ROWS).map(short),
    contacts: rows.filter(left).slice(0, ROWS).map(short),
    latest: rows.slice(0, ROWS).map(short),
  };
}

/** Rows come newest first: the first of each conversation is kept. */
export function newestPerConversation<T extends { conversation_id: string }>(rows: T[]): T[] {
  const seen = new Set<string>();
  return rows.filter((row) => !seen.has(row.conversation_id) && seen.add(row.conversation_id)).slice(0, REPLIES);
}

/** The actions the owner can switch one by one: orders and bookings, and passing an unhappy customer to staff
 * (agent_behavior.escalation; a customer who asks for a person is passed on in any case). */
export type ActionSwitches = ActivationSwitches & { handoff?: { on: boolean } | null };
const SWITCHED_OFF: Record<keyof ActionSwitches, string> = {
  orders: "E fikur: Agjenti jep vetëm informacion për produktet.",
  bookings: "E fikur: Agjenti nuk rezervon vetë.",
  handoff: "E fikur: ia kalon vetëm kur klienti kërkon një person.",
};

/**
 * What the Agent does for this business, from the same readiness rule as its Sjellja page: only what belongs to the
 * modules the business works with. `offer` counts the active products and services it can present.
 */
export function homeActions(highlighted: readonly string[], readiness: readonly AutomaticReadiness[], offer: { products: number; services: number }, inbox: boolean, base: string, switches: ActionSwitches | null = null): HomeAction[] {
  const actions: HomeAction[] = [];
  const on = (module: string) => highlighted.includes(module);
  const state = (capability: AutomaticCapability) => readiness.find((item) => item.capability === capability);
  const present = (key: "products" | "services", label: string, missing: string) => {
    if (on(key)) actions.push({ key, label, ready: offer[key] > 0, note: offer[key] ? null : missing, ...(offer[key] ? { count: offer[key] } : {}), href: `${base}/${key}` });
  };
  const add = (capability: AutomaticCapability, tab: string, explain = false) => {
    const item = state(capability);
    if (!item) return;
    const control = capability === "orders" || capability === "bookings" || (capability === "handoff" && item.ready) ? switches?.[capability] : null;
    // Switched off by the owner is a choice, not something missing: say what happens then, not where the switch is.
    const note = control && !control.on ? SWITCHED_OFF[capability as keyof ActionSwitches] : !item.ready || explain ? item.reason : null;
    actions.push({ key: capability, label: AUTOMATIC_CAPABILITY_LABELS[capability], ready: item.ready && control?.on !== false, note, ...(control ? { on: control.on } : {}), href: `${base}/agents/process?tab=${tab}` });
  };
  present("products", "Prezanton produktet", "Shto të paktën një produkt aktiv.");
  present("services", "Prezanton shërbimet", "Shto të paktën një shërbim aktiv.");
  if (on("orders")) {
    // Said even when ready: for some businesses staff registers the order the Agent collected.
    add("orders", "orders", true);
    add("orderStatus", "orders");
  }
  if (on("bookings")) {
    add("bookings", "bookings");
    // The same setting is missing for both; it is said once.
    if (state("bookings")?.ready) add("bookingChanges", "bookings");
  }
  if (inbox) add("handoff", "communication");
  return actions;
}

type OrderRow = {
  id: string; order_number: number; status: string; total_amount: number | null; currency: string | null; created_at: string; conversation_id: string | null;
  external_status: string | null; external_status_label: string | null; external_status_at: string | null; external_removed_at: string | null;
  delivery: unknown; customers: { business_id: string; display_name: string | null; username: string | null } | null;
  order_submissions: Submission | Submission[] | null;
};
type Submission = { rejection: { code?: string; field?: string; item?: number } | null };
const orderColumns = "id,order_number,status,total_amount,currency,created_at,conversation_id,external_status,external_status_label,external_status_at,external_removed_at,delivery:payload->customer,customers(business_id,display_name,username),order_submissions(rejection)";

export function homeOrder(row: OrderRow, shipment: ShipmentView | undefined, businessId: string, base: string): HomeOrder {
  // The service client reads past RLS: a customer of another business is never named.
  const customer = row.customers?.business_id === businessId ? row.customers : null;
  const typed = row.delivery && typeof row.delivery === "object" ? (row.delivery as { name?: unknown }).name : null;
  const submission = Array.isArray(row.order_submissions) ? row.order_submissions[0] : row.order_submissions;
  const state = orderCurrentState({
    status: row.status,
    websiteStatus: !row.external_removed_at && row.external_status ? { label: row.external_status_label || row.external_status, at: row.external_status_at } : null,
    shipment: shipment?.state === "created" ? { status: shipment.status?.label ?? null, statusAt: shipment.status?.at ?? null } : null,
  });
  const problem = row.status === "failed" ? refusalText(submission?.rejection) ?? "Webi i biznesit nuk e pranoi porosinë"
    : row.status === "pending_reconciliation" ? "Dërgimi te webi nuk u verifikua"
    : shipment?.state === "failed" && shipment.error !== CANCELED_AT_COURIER ? "Dërgesa te korrieri dështoi"
    : shipment?.state === "uncertain" ? "Korrieri nuk dha përgjigje të qartë" : null;
  return {
    id: row.id, orderNumber: row.order_number, conversationId: row.conversation_id,
    customer: customer?.display_name || customer?.username || (typeof typed === "string" && typed.trim() ? typed.trim() : null),
    status: row.external_removed_at ? { label: "U fshi në web", translate: true } : { label: state.label, translate: state.source === "agjenti" },
    problem, total: row.total_amount, currency: row.currency, createdAt: row.created_at,
    href: `${base}/orders?order=${row.id}`,
  };
}

/** What the Agent can do now; null when it cannot be verified. Next to the owner's own running process only what is
 * ready is listed (what is not may be a step of that process), and what the owner switched off, to switch it on again. */
async function readiness(businessId: string, switches: ActivationSwitches | null): Promise<AutomaticReadiness[] | null> {
  const status = await automaticStatus(businessId);
  return status?.readiness ?? (await automaticProcessPreview(businessId))?.readiness.filter((item) =>
    item.ready || ((item.capability === "orders" || item.capability === "bookings") && switches?.[item.capability]?.on === false)) ?? null;
}

export async function loadHomeWork(
  business: { id: string; slug: string; auto_reply: boolean },
  profile: Pick<DashboardProfile, "source" | "signals" | "enabledModules" | "hiddenModules">,
  /** What the signed-in person may read in this business (current_user_module_allowed). */
  allowed: { inbox: boolean; orders: boolean; bookings: boolean },
  now = new Date(),
): Promise<HomeWork> {
  const db = createServiceSupabase();
  const id = business.id;
  const base = `/b/${encodeURIComponent(business.slug)}`;
  const [settings, usedModules] = await Promise.all([
    db.from("businesses").select("timezone").eq("id", id).maybeSingle(),
    db.rpc("business_used_modules", { p_business: id }),
  ]);
  const timezone = settings.data?.timezone || "Europe/Tirane";
  const used = new Set<string>(Array.isArray(usedModules.data) ? usedModules.data : []);
  const { highlighted } = homeModuleSplit(profile, used);
  const sections = homeSections(highlighted, allowed);
  const on = (section: HomeSection) => sections.includes(section);
  const range = homeRange("today", timezone, now);
  const fail = (what: string) => { throw new Error(`home_${what}_unavailable`); };
  const exact = (result: { count: number | null; error: unknown }, what: string) => (result.error || result.count === null ? fail(what) as never : result.count);

  // Shared by the agent, the waiting customers and the conversations, and read once.
  const questions = on("waiting") ? listOpenKnowledgeRequests(id) : Promise.resolve([]);
  const handoffs = (async () => {
    if (!on("waiting")) return { total: 0, rows: [] as InboxRow[] };
    // Conversations the Agent passed to staff and that are still with them.
    const { data, error, count } = await db.from("conversation_states").select("conversation_id,conversations!inner(id)", { count: "exact" })
      .eq("business_id", id).eq("conversations.business_id", id).eq("conversations.status", "paused")
      .or("collected->>staffHandoff.eq.true,and(collected->visual->>status.eq.handoff,or(collected->visual->>advisory.is.null,collected->visual->>advisory.eq.false))")
      .order("updated_at", { ascending: false }).limit(RECENT);
    if (error) fail("handoffs");
    const ids = (data ?? []).map((row) => row.conversation_id as string);
    return { total: count ?? ids.length, rows: ids.length ? (await loadInboxPage(db, id, { ids, limit: RECENT })).rows : [] };
  })();
  const waiting = (async () => {
    const [asked, passed] = await Promise.all([questions, handoffs]);
    const rows = new Map<string, HomeWaiting>();
    for (const request of asked) for (const chat of request.conversations) {
      // A lapsed or test chat can no longer be answered by the Agent; its question stays among the agent's needs.
      if (!chat.deadline || Date.parse(chat.deadline) <= now.getTime() || rows.has(chat.conversationId)) continue;
      rows.set(chat.conversationId, { conversationId: chat.conversationId, name: chat.name?.trim() || "Klienti", kind: "question",
        text: request.question, at: chat.askedAt, deadline: chat.deadline });
    }
    // The one with the least time left first, then those passed to staff that nobody has answered yet, newest first.
    const urgent = [...rows.values()].sort((a, b) => Date.parse(a.deadline!) - Date.parse(b.deadline!));
    const staff = passed.rows.filter((row) => !rows.has(row.id) && row.awaitingReply !== false)
      .map((row): HomeWaiting => ({ conversationId: row.id, name: row.name, kind: "handoff", text: row.preview, at: row.updatedAt, deadline: null }));
    return [...urgent, ...staff];
  })();

  const agent = async (): Promise<NonNullable<HomeWork["agent"]>> => {
    const priceless = (table: "products" | "booking_services") => {
      const read = db.from(table).select("id", { count: "exact", head: true }).eq("business_id", id).is("price_amount", null);
      return table === "products" ? read.is("archived_at", null).eq("item_kind", "product") : read.eq("is_active", true).neq("price_mode", "request");
    };
    const capabilities = (async () => { const [switches, behavior] = await Promise.all([activationSwitches(id), loadAgentBehavior(id)]);
      return { switches: switches && { ...switches, handoff: { on: behavior.escalation !== "off" } }, ready: await readiness(id, switches) }; })();
    const none = { count: 0, error: null };
    const active = (table: "products" | "booking_services") => {
      const read = db.from(table).select("id", { count: "exact", head: true }).eq("business_id", id).eq("is_active", true);
      return table === "products" ? read.is("archived_at", null).eq("item_kind", "product") : read;
    };
    const [replies, count, proposed, products, services, asked, passed, status, offeredProducts, offeredServices] = await Promise.all([
      on("waiting") ? db.from("messages").select("body,created_at,conversation_id,conversations!inner(business_id,participant_display_name,participant_username)")
        .eq("business_id", id).eq("conversations.business_id", id).eq("direction", "outbound").eq("source", "agent").not("body", "is", null)
        .order("created_at", { ascending: false }).limit(REPLIES * 10) : { data: [], error: null },
      db.from("messages").select("id", { count: "exact", head: true }).eq("business_id", id).eq("direction", "outbound").eq("source", "agent").gte("created_at", range.todayFrom),
      pendingReviewCount(db, id),
      highlighted.includes("products") ? priceless("products") : none,
      highlighted.includes("services") ? priceless("booking_services") : none,
      questions, handoffs, capabilities,
      highlighted.includes("products") ? active("products") : none,
      highlighted.includes("services") ? active("booking_services") : none,
    ]);
    if (replies.error) fail("replies");
    const needs: HomeNeed[] = [
      { key: "questions", count: asked.length, href: `${base}/agents/learn?tab=shqyrtim#pyetjet` },
      { key: "knowledge", count: proposed, href: `${base}/agents/learn?tab=shqyrtim` },
      { key: "products", count: exact(products, "products"), href: `${base}/products` },
      { key: "services", count: exact(services, "services"), href: `${base}/services` },
    ];
    return {
      autoReply: business.auto_reply === true, repliesToday: exact(count, "replies"), handoffs: passed.total,
      // Without a verified state nothing is claimed about what the Agent does.
      actions: status.ready ? homeActions(highlighted, status.ready, { products: exact(offeredProducts, "products"), services: exact(offeredServices, "services") }, on("waiting"), base, status.switches) : [],
      needs: needs.filter((need) => need.count > 0),
      // The newest reply of each conversation, so one long chat does not fill the list.
      replies: newestPerConversation(replies.data ?? []).map((row) => ({ conversationId: row.conversation_id as string, body: String(row.body).slice(0, 300), at: row.created_at as string,
        name: conversationDisplayName(row.conversations as unknown as { participant_display_name: string | null; participant_username: string | null }) })),
    };
  };

  const orders = async (): Promise<NonNullable<HomeWork["orders"]>> => {
    const parcels = await db.from("order_shipments").select("order_id").eq("business_id", id).in("state", ["failed", "uncertain"])
      .or(`error.is.null,error.neq.${CANCELED_AT_COURIER}`).order("updated_at", { ascending: false }).limit(50);
    if (parcels.error) fail("orders");
    const parcelIds = (parcels.data ?? []).map((row) => row.order_id as string);
    const read = () => db.from("orders").select(orderColumns, { count: "exact" }).eq("business_id", id).order("created_at", { ascending: false }).limit(ROWS);
    const [problems, latest] = await Promise.all([
      read().or([`status.in.(${PROBLEM_STATUSES.join(",")})`, ...(parcelIds.length ? [`id.in.(${parcelIds.join(",")})`] : [])].join(",")),
      read().neq("status", "draft"),
    ]);
    if (problems.error || latest.error) fail("orders");
    const rows = (data: unknown) => (data ?? []) as OrderRow[];
    const shipments = await readShipments(id, [...new Set([...rows(problems.data), ...rows(latest.data)].map((row) => row.id))]);
    const shown = (data: unknown) => rows(data).map((row) => homeOrder(row, shipments.get(row.id), id, base));
    return { problems: { total: exact(problems, "orders"), rows: shown(problems.data) }, latest: shown(latest.data) };
  };

  const bookings = async (): Promise<NonNullable<HomeWork["bookings"]>> => {
    const read = () => db.from("bookings").select("id,service_name,customer_name,starts_at,status", { count: "exact" }).eq("business_id", id).order("starts_at");
    const [today, unconfirmed, tomorrow] = await Promise.all([
      read().neq("status", "cancelled").gte("starts_at", range.todayFrom).lt("starts_at", range.tomorrowFrom).limit(50),
      read().eq("status", "pending").gte("starts_at", now.toISOString()).limit(ROWS),
      db.from("bookings").select("id", { count: "exact", head: true }).eq("business_id", id).neq("status", "cancelled")
        .gte("starts_at", range.tomorrowFrom).lt("starts_at", range.dayAfterFrom),
    ]);
    if (today.error || unconfirmed.error) fail("bookings");
    const shown = (data: typeof today.data) => (data ?? []).map((row): HomeBooking => {
      const local = zonedParts(row.starts_at, timezone);
      return { id: row.id, service: row.service_name, customer: row.customer_name, startsAt: row.starts_at, date: local.date, time: local.time,
        status: row.status, href: `${base}/bookings?date=${local.date}` };
    });
    return { timezone, today: shown(today.data), unconfirmed: { total: exact(unconfirmed, "bookings"), rows: shown(unconfirmed.data) }, tomorrow: exact(tomorrow, "bookings") };
  };

  const conversations = async (): Promise<NonNullable<HomeWork["conversations"]>> => {
    const [page, pinned, people] = await Promise.all([loadInboxPage(db, id, { limit: RECENT }), loadInboxPage(db, id, { pinned: true, limit: PINNED }),
      waiting.catch(() => [] as HomeWaiting[])]);
    return { ...conversationLists(page.rows, new Set(people.map((row) => row.conversationId)), on("orders")), pinned: pinned.rows.map(short) };
  };

  const unavailable: HomeSection[] = [];
  const part = async <T>(section: HomeSection, read: () => Promise<T>): Promise<T | undefined> => {
    if (!on(section)) return undefined;
    try { return await read(); } catch (error) {
      console.error("[home work]", section, error instanceof Error ? error.message : "unknown");
      unavailable.push(section);
      return undefined;
    }
  };
  const [agentPart, waitingPart, ordersPart, bookingsPart, conversationsPart] = await Promise.all([
    part("agent", agent), part("waiting", async () => { const rows = await waiting; return { total: rows.length, rows: rows.slice(0, ROWS) }; }),
    part("orders", orders), part("bookings", bookings), part("conversations", conversations),
  ]);
  return { sections, agent: agentPart, waiting: waitingPart, orders: ordersPart, bookings: bookingsPart, conversations: conversationsPart, unavailable };
}
