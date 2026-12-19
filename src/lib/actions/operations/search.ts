import { createServiceSupabase } from "@/lib/supabase/service";
import { operationActor } from "./access";
import { uuid } from "@/lib/calendar/model";
import { readChannelHealth } from "./channel-health";
import { OperationError } from "./error";
import { COUNTED_ORDER_STATUSES } from "@/lib/business-assistant/analytics/catalog";
const sources = {
  plan: { table: "business_operation_plans", columns: "id,title,state,created_at,updated_at", name: "title", module: "settings", date: "updated_at" },
  order: { table: "orders", columns: "id,order_number,conversation_id,customer_id,status,total_amount,currency,created_at", name: "status", module: "orders", date: "created_at" },
  // A customer or a conversation is found by its name or by the account's username: many chats have only the username.
  customer: { table: "customers", columns: "id,display_name,phone,username,created_at", name: "display_name", username: "username", module: "customers", date: "created_at" },
  conversation: { table: "conversations", columns: "id,customer_id,participant_display_name,participant_username,status,channel,auto_reply,updated_at", name: "participant_display_name", username: "participant_username", module: "inbox", date: "updated_at" },
  training: { table: "agent_training_memories", columns: "id,kind,instruction,is_active,revision,updated_at", name: "instruction", module: "agents", date: "updated_at" },
  /** Questions customers asked that the agent's knowledge did not answer; status open waits for the owner. */
  question: { table: "knowledge_requests", columns: "id,question,status,scope,created_at,resolved_at", name: "question", module: "knowledge", date: "created_at" },
} as const;
const PAGE = 30;
/** Orders read for the summary at most; past it the summary says it is partial instead of undercounting silently. */
const SUMMARY_LIMIT = 5000;
/** Rows per read: at most the API's own cap (PostgREST max_rows, 1000 in the local configuration), so no read is cut. */
const SUMMARY_PAGE = 1000;
type OrderLine = { status: unknown; currency: unknown; total_amount: unknown; created_at: unknown };

/** What the summary's amounts are: the orders' stated totals. Agjenti keeps no payment record (analytics payments.collected,
 * revenue.realized: not_recorded), so nothing here is money paid, an outstanding amount or revenue. */
export const ORDER_VALUE_MEANING = "Stated order totals (with delivery, after discount), per currency, never converted. Money paid, outstanding amounts and realized revenue are not recorded.";

/**
 * What every matching order adds up to, counted by the server, so a count or a date span never comes from a page of rows.
 * Without a status asked for, counted, byCurrency, firstAt and lastAt are the orders placed (confirmed, submitted: the
 * definition of analytics orders.*, Raportet and the briefing), and apart says how many matches were left out: awaiting
 * reconciliation, or not placed (draft, failed, any other status). With a status asked for, they count that status.
 * byStatus always shows every match read.
 */
export function orderSummary(lines: OrderLine[], complete: boolean, status?: string) {
  const placed = new Set<string>(COUNTED_ORDER_STATUSES);
  const byStatus: Record<string, number> = {};
  const byCurrency: Record<string, { count: number; amount: number; withoutAmount?: number }> = {};
  const apart = { pending_reconciliation: 0, not_placed: 0 };
  let counted = 0, firstAt: string | null = null, lastAt: string | null = null;
  for (const line of lines) {
    const lineStatus = typeof line.status === "string" ? line.status : "unknown";
    byStatus[lineStatus] = (byStatus[lineStatus] ?? 0) + 1;
    if (status ? lineStatus !== status : !placed.has(lineStatus)) {
      if (lineStatus === "pending_reconciliation") apart.pending_reconciliation++; else apart.not_placed++;
      continue;
    }
    counted++;
    const currency = typeof line.currency === "string" && line.currency ? line.currency : "unknown";
    const amount = line.total_amount === null || line.total_amount === undefined || line.total_amount === "" ? NaN : Number(line.total_amount);
    const entry = byCurrency[currency] ??= { count: 0, amount: 0 };
    entry.count++;
    // An order without a stated total is counted but adds nothing: the amount is then a lower bound, and says so.
    if (Number.isFinite(amount)) entry.amount = Math.round((entry.amount + amount) * 100) / 100;
    else entry.withoutAmount = (entry.withoutAmount ?? 0) + 1;
    if (typeof line.created_at === "string") {
      if (!firstAt || line.created_at < firstAt) firstAt = line.created_at;
      if (!lastAt || line.created_at > lastAt) lastAt = line.created_at;
    }
  }
  return { counts: status ?? "placed", counted, read: lines.length, complete, byCurrency, firstAt, lastAt, byStatus,
    ...(status ? {} : { apart }), value: ORDER_VALUE_MEANING,
    // Said in words, not only by the flag: a partial count is never a business total.
    ...(complete ? {} : { partial: `Counted only the newest ${lines.length} matching orders, not all of them: these totals are not the business's totals.` }) };
}
/** A LIKE pattern for text anywhere in a column: %, _ and \ in it match only themselves. */
const contains = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
/**
 * The or() filter that finds text in the name or the username (PostgREST syntax, each value quoted so a comma or a
 * parenthesis in it is never read as syntax). "@faqekuqe_" finds the username faqekuqe_: the @ is how it is written.
 */
export function nameOrUsernameFilter(name: string, username: string, text: string) {
  const quoted = (value: string) => `"${value.replace(/["\\]/g, "\\$&")}"`;
  const plain = text.trim();
  const handle = plain.replace(/^@+/, "") || plain;
  return `${name}.ilike.${quoted(contains(plain))},${username}.ilike.${quoted(contains(handle))}`;
}
export function isOperationalSearch(kind: string): kind is keyof typeof sources | "channel" { return kind === "channel" || Object.hasOwn(sources, kind); }
/** The workspace module an operational kind reads (null: the business's own channels, read for every module); undefined when it is not one. */
export function operationalSearchModule(kind: string): string | null | undefined {
  return kind === "channel" ? null : Object.hasOwn(sources, kind) ? sources[kind as keyof typeof sources].module : undefined;
}
/** Fields an operational search reads; filters, grouping and sorting exist for products only (product-query.ts). */
export const OPERATIONAL_SEARCH_FIELDS = ["kind", "query", "offset", "customer_id", "status"] as const;
/**
 * Every refusal here is a controlled OperationError with the code invalid_input, so the Assistant can repair its search
 * instead of the turn ending as an unexpected failure. A missing query means every record of the kind, as "*" does.
 */
export async function searchOperations(businessId: string, userId: string, input: { kind: string; query?: string; offset?: string; customer_id?: string; status?: string }, accessToken?: string) {
  await operationActor(businessId, userId, accessToken);
  // The business's own Instagram and WhatsApp: connection, token expiry and recent sends, never a credential.
  if (input.kind === "channel") {
    const rows = await readChannelHealth(businessId);
    return { kind: input.kind, query: input.query ?? "*", rows, partial: false, nextOffset: null };
  }
  if (!Object.hasOwn(sources, input.kind)) throw new OperationError("Kërkim i pambështetur.", "invalid_input");
  const source = sources[input.kind as keyof typeof sources]; const offset = Number(input.offset ?? 0);
  const text = input.query ?? "*";
  if (!Number.isInteger(offset) || offset < 0 || offset > 10000) throw new OperationError("Faqja e kërkimit nuk është e vlefshme.", "invalid_input");
  if (typeof text !== "string" || text.length > 120) throw new OperationError("Teksti i kërkimit nuk është i vlefshëm.", "invalid_input");
  if (input.customer_id && (!uuid(input.customer_id) || !["order", "conversation"].includes(input.kind))) throw new OperationError("Filtri i klientit nuk është i vlefshëm.", "invalid_input");
  if (input.status && (!["order", "conversation", "question"].includes(input.kind) || !/^[a-z_]{1,50}$/.test(input.status))) throw new OperationError("Status i pavlefshëm.", "invalid_input");
  // The same filters for the page and for the summary.
  const filtered = (columns: string, count?: "exact") => {
    let query = createServiceSupabase().from(source.table as string).select(columns, count ? { count } : undefined).eq("business_id", businessId);
    if (input.kind === "plan") query = query.eq("user_id", userId);
    if (/^[0-9a-f]{8}-[0-9a-f-]{27}$/i.test(text)) query = query.eq("id", text);
    else if (text.trim() && text !== "*") query = "username" in source
      ? query.or(nameOrUsernameFilter(source.name, source.username, text))
      : query.ilike(source.name, contains(text.trim()));
    if (input.customer_id) query = query.eq("customer_id", input.customer_id);
    if (input.status) query = query.eq("status", input.status);
    return query;
  };
  // Newest first, so a page is the latest records rather than an arbitrary sample; total counts every match.
  const result = await filtered(source.columns as string, "exact").order(source.date, { ascending: false }).order("id")
    .range(offset, offset + PAGE).returns<Record<string, unknown>[]>();
  if (result.error) throw new OperationError("Kërkimi nuk u përfundua.", "unavailable");
  const rows = result.data ?? [];
  const page = { kind: input.kind, query: text, total: result.count ?? null, offset, rows: rows.slice(0, PAGE), partial: rows.length > PAGE, nextOffset: rows.length > PAGE ? offset + PAGE : null };
  if (input.kind !== "order") return page;
  // Pages by (created_at, id), newest first: an order created meanwhile cannot shift a page and be counted twice.
  const counted: (OrderLine & { id: string })[] = [];
  while (counted.length < SUMMARY_LIMIT) {
    const want = Math.min(SUMMARY_PAGE, SUMMARY_LIMIT - counted.length), last = counted.at(-1);
    let query = filtered("id,status,currency,total_amount,created_at");
    if (last) query = query.or(`created_at.lt."${last.created_at}",and(created_at.eq."${last.created_at}",id.lt.${last.id})`);
    const lines = await query.order("created_at", { ascending: false }).order("id", { ascending: false }).limit(want).returns<(OrderLine & { id: string })[]>();
    if (lines.error) return { ...page, summary: null };
    counted.push(...lines.data ?? []);
    if ((lines.data ?? []).length < want) break;
  }
  // Complete only when it counted every match the exact count found.
  return { ...page, summary: orderSummary(counted, page.total !== null && counted.length === page.total, input.status) };
}
