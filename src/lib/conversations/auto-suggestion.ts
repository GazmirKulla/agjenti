import { createServiceSupabase } from "@/lib/supabase/service";
import { capabilityRows, recordCapabilityEvents } from "@/lib/tracking/events";
import { instagramReplyWindow } from "@/lib/instagram/window";

/**
 * Automatic reply suggestion: the composer asks for the Agent's suggestion by itself, once, when the owner has the
 * conversation open and idle (inline-suggestion.tsx), through the same request as the ✦ button (suggestReply). Nothing
 * new decides whether to ask: only the deterministic rules below, checked again by the server on every request.
 *
 * Rollout: INBOX_AUTO_SUGGESTION, read at each request, is a comma list of business ids. Unset, empty or any other
 * value is off for every business (fails closed); there is deliberately no "all".
 *
 * Once per conversation state: the state is the conversation's newest message. Before the model is asked, the request
 * is written down (capability_events, customer.reply_suggestion_auto "requested", ref = that message), and a state with
 * such a mark, or with any stored suggestion for it (manual or automatic, used, dismissed, empty or expired), is never
 * asked for automatically again. A failure keeps its mark too, so nothing retries in a loop. A new message is a new state.
 * Limits: the mark is read, then written (no unique constraint, no migration), so two requests for the same state that
 * check at the same moment could both pass. Within one server process the route joins them into one (route.ts); the app
 * runs as one process today. Across processes it is at most once per process, not exactly once.
 */
export const AUTO_SUGGESTION_CAPABILITY = "customer.reply_suggestion_auto";

/** The model budget of automatic suggestions, per business and Europe/Tirane day (ai_budget_overrides can change it). */
export const AUTO_SUGGESTION_BUDGET = { scope: "inbox.reply_suggestion_auto", defaultDailyMicroUsd: 100_000, ttlSeconds: 120 } as const;

export function autoSuggestionEnabled(businessId: string, setting: string | undefined = process.env.INBOX_AUTO_SUGGESTION) {
  return (setting ?? "").split(",").map(id => id.trim()).filter(Boolean).includes(businessId);
}

export type AutoRefusal = "disabled" | "not_paused" | "not_awaiting" | "window_closed" | "stale" | "already_attempted" | "unavailable";
type Newest = { id: string; direction: string; source: string; customer_deleted_at: string | null; created_at: string };

/**
 * Why an automatic suggestion may not be asked for now, or null when it may. The Agent is paused (the owner answers);
 * the newest message is the customer's, not deleted, so nobody has answered it yet; the chat still lets the business
 * write; the composer saw that same message; and nothing was asked for that message before.
 */
export function autoRefusal(input: { enabled: boolean; status: string | null; channel: string | null; newest: Newest | null;
  basedOn: string | null; attempted: boolean; now?: Date }): AutoRefusal | null {
  if (!input.enabled) return "disabled";
  if (input.status !== "paused") return "not_paused";
  const newest = input.newest;
  if (!newest || newest.direction !== "inbound" || newest.source !== "customer" || newest.customer_deleted_at) return "not_awaiting";
  if (input.channel === "instagram" && instagramReplyWindow(newest.created_at, input.now) === "closed") return "window_closed";
  if (input.basedOn !== null && input.basedOn !== newest.id) return "stale";
  return input.attempted ? "already_attempted" : null;
}

/**
 * The conversation as an automatic suggestion sees it: the refusal (null when it may be asked for) and the newest
 * message. `basedOn` is the newest message the composer saw (null to judge the conversation as it is). Every read is
 * filtered by business and conversation; the caller has checked that the user belongs to the business.
 */
export async function autoSuggestionState(businessId: string, conversationId: string, basedOn: string | null):
  Promise<{ refusal: AutoRefusal | null; newestId: string | null }> {
  if (!autoSuggestionEnabled(businessId)) return { refusal: "disabled", newestId: null };
  const db = createServiceSupabase();
  const [conversation, newest] = await Promise.all([
    db.from("conversations").select("status,channel").eq("id", conversationId).eq("business_id", businessId).maybeSingle(),
    db.from("messages").select("id,direction,source,customer_deleted_at,created_at").eq("business_id", businessId).eq("conversation_id", conversationId)
      .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle(),
  ]);
  if (conversation.error || newest.error || !conversation.data) return { refusal: "unavailable", newestId: null };
  const row = newest.data as Newest | null;
  const base = { enabled: true, status: String(conversation.data.status ?? ""), channel: String(conversation.data.channel ?? ""), newest: row, basedOn };
  const early = autoRefusal({ ...base, attempted: false });
  if (early || !row) return { refusal: early ?? "not_awaiting", newestId: row?.id ?? null };
  const [stored, marked] = await Promise.all([
    db.from("reply_suggestions").select("id").eq("business_id", businessId).eq("conversation_id", conversationId).eq("based_on", row.id).limit(1),
    db.from("capability_events").select("id").eq("business_id", businessId).eq("conversation_id", conversationId)
      .eq("capability", AUTO_SUGGESTION_CAPABILITY).eq("point", "requested").eq("ref", row.id).limit(1),
  ]);
  // Unknown counts as asked: without the record, no automatic request.
  if (stored.error || marked.error) return { refusal: "unavailable", newestId: row.id };
  return { refusal: autoRefusal({ ...base, attempted: (stored.data ?? []).length > 0 || (marked.data ?? []).length > 0 }), newestId: row.id };
}

/** Writes the mark before the model is asked; false when it could not be written (then nothing is asked). */
export async function claimAutoSuggestion(businessId: string, conversationId: string, basedOn: string) {
  try {
    const { error } = await createServiceSupabase().from("capability_events").insert(capabilityRows([{ businessId,
      capability: AUTO_SUGGESTION_CAPABILITY, point: "requested", mode: "live", conversationId, ref: basedOn }]));
    return !error;
  } catch {
    return false;
  }
}

export type AutoExit = "generated" | "invalidated" | "budget_refused" | "failed";
/** How an automatic request ended, after its suggestion was stored (or not). Codes only, with the same ref as its mark. */
export function recordAutoExit(businessId: string, conversationId: string, basedOn: string, point: AutoExit, durationMs: number, reason?: string) {
  return recordCapabilityEvents([{ businessId, capability: AUTO_SUGGESTION_CAPABILITY, point, mode: "live", conversationId, ref: basedOn,
    durationMs, ...(reason ? { reason } : {}) }]);
}
