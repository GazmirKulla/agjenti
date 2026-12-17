/**
 * What happened after a "Sugjerim nga Agjenti" (reply_suggestions): measurement only, from stored records, no model.
 *
 * For each suggestion, the first event after it in the same conversation decides, inside a window that ends at the
 * window length or at the conversation's next suggestion, whichever comes first:
 * - the business's own delivered message (the owner's reply, sent from Agjenti.app or from the Instagram/WhatsApp app)
 *   → `exact` when its text equals the suggestion's (whitespace and Unicode form aside), else `different`;
 * - a customer message or an Agent message first → `interrupted` (the suggestion no longer answered the latest state);
 * - the next suggestion first → `superseded`;
 * - nothing, and the window has ended → `no_reply`; nothing yet, and the window is still open → `window_open` (never
 *   counted as no reply).
 * An empty suggestion (nothing was open) is `nothing_suggested`. Only messages of the suggestion's own business count.
 * Ties are ordered conservatively: at the same instant a customer message comes before the owner's (→ interrupted); a
 * message at the very instant of a suggestion belongs to neither that suggestion nor the one before.
 * `now` is the end of what was observed (the present, or where a capped read stopped): nothing at or after it counts,
 * and a window that reaches past it is `window_open`, never `no_reply`.
 *
 * Guarantees: one owner message is attributed to at most one suggestion (each window ends where the next suggestion
 * begins); a suggestion is attributed at most one owner message (the first). What it does not say: `different` is not
 * an edit, a rejection or a wrong suggestion (the owner may have answered something else), and `exact` is not proof
 * that the suggestion was factually correct, only that the owner sent its text unchanged.
 */

export const SUGGESTION_WINDOW_MS = 2 * 3600_000;

export type StoredSuggestion = { id: string; business_id: string; conversation_id: string; reply: string; created_at: string };
export type StoredMessage = {
  business_id: string; conversation_id: string; direction: string; source: string; sent_via: string | null; delivery_status: string | null;
  body: string | null; created_at: string;
};

export const SUGGESTION_OUTCOMES = ["exact", "different", "interrupted", "superseded", "no_reply", "window_open", "nothing_suggested"] as const;
export type SuggestionOutcomeKind = (typeof SUGGESTION_OUTCOMES)[number];
/** Where the owner's message was written: in Agjenti.app (no sent_via), or in the channel's own app (an echo). */
export type ReplyChannel = "agjenti" | "instagram_app" | "whatsapp_app" | "other";
export type SuggestionOutcome = { id: string; businessId: string; outcome: SuggestionOutcomeKind; channel: ReplyChannel | null; afterMs: number | null };

const DELIVERED = new Set(["sent", "delivered", "read"]);
const NOT_A_REPLY = new Set(["campaign", "marketing_preference"]);

/** The business's own message that reached the customer: not the Agent's, not a campaign or an offer-preference notice. */
const ownerReply = (m: StoredMessage) => m.direction === "outbound" && m.source === "staff" && DELIVERED.has(m.delivery_status ?? "")
  && !NOT_A_REPLY.has(m.sent_via ?? "");
/** Something after which the suggestion no longer answered the latest state of the conversation. */
const interruption = (m: StoredMessage) => m.direction === "inbound" || (m.direction === "outbound" && m.source === "agent" && DELIVERED.has(m.delivery_status ?? ""));
const channelOf = (m: StoredMessage): ReplyChannel => !m.sent_via ? "agjenti" : m.sent_via === "instagram_app" ? "instagram_app" : m.sent_via === "whatsapp_app" ? "whatsapp_app" : "other";
/** Text equality only: the same characters once whitespace runs and the Unicode form are made uniform. */
export const sameText = (a: string, b: string) => a.normalize("NFC").replace(/\s+/g, " ").trim() === b.normalize("NFC").replace(/\s+/g, " ").trim();
const time = (value: string) => Date.parse(value);

/** Same instant: inbound first, then the Agent, then the owner, so a tie never credits the owner over an interruption. */
const TIE = (m: StoredMessage) => m.direction === "inbound" ? 0 : m.source === "agent" ? 1 : 2;

export function suggestionOutcomes(suggestions: readonly StoredSuggestion[], messages: readonly StoredMessage[], now: number, windowMs = SUGGESTION_WINDOW_MS): SuggestionOutcome[] {
  const byConversation = new Map<string, StoredMessage[]>();
  for (const m of messages) {
    if (!Number.isFinite(time(m.created_at))) continue;
    const list = byConversation.get(m.conversation_id) ?? [];
    list.push(m);
    byConversation.set(m.conversation_id, list);
  }
  for (const list of byConversation.values()) list.sort((a, b) => time(a.created_at) - time(b.created_at) || TIE(a) - TIE(b));
  const ordered = [...suggestions].filter(s => Number.isFinite(time(s.created_at)))
    .sort((a, b) => a.conversation_id.localeCompare(b.conversation_id) || time(a.created_at) - time(b.created_at) || a.id.localeCompare(b.id));

  return ordered.map((s, index): SuggestionOutcome => {
    const base = { id: s.id, businessId: s.business_id };
    if (!s.reply.trim()) return { ...base, outcome: "nothing_suggested", channel: null, afterMs: null };
    const start = time(s.created_at);
    const next = ordered[index + 1]?.conversation_id === s.conversation_id ? time(ordered[index + 1].created_at) : Infinity;
    const end = Math.min(start + windowMs, next);
    const first = (byConversation.get(s.conversation_id) ?? []).find(m => {
      const at = time(m.created_at);
      return m.business_id === s.business_id && at > start && at < end && at < now && (ownerReply(m) || interruption(m));
    });
    if (!first) return { ...base, outcome: next <= start + windowMs && next <= now ? "superseded" : start + windowMs > now ? "window_open" : "no_reply", channel: null, afterMs: null };
    if (!ownerReply(first)) return { ...base, outcome: "interrupted", channel: null, afterMs: null };
    return { ...base, outcome: sameText(first.body ?? "", s.reply) ? "exact" : "different", channel: channelOf(first), afterMs: time(first.created_at) - start };
  });
}

export type OutcomeSummary = {
  total: number;
  outcomes: Record<SuggestionOutcomeKind, number>;
  /** Attributed owner replies (exact + different) by where they were written. */
  channels: Record<ReplyChannel, { exact: number; different: number }>;
  /** Median time from the suggestion to the attributed owner reply. */
  medianAfterMs: number | null;
};

export function summarizeOutcomes(rows: readonly SuggestionOutcome[]): OutcomeSummary {
  const outcomes = Object.fromEntries(SUGGESTION_OUTCOMES.map(k => [k, 0])) as Record<SuggestionOutcomeKind, number>;
  const channels: OutcomeSummary["channels"] = { agjenti: { exact: 0, different: 0 }, instagram_app: { exact: 0, different: 0 }, whatsapp_app: { exact: 0, different: 0 }, other: { exact: 0, different: 0 } };
  const after: number[] = [];
  for (const row of rows) {
    outcomes[row.outcome]++;
    if (row.channel && (row.outcome === "exact" || row.outcome === "different")) channels[row.channel][row.outcome]++;
    if (row.afterMs !== null) after.push(row.afterMs);
  }
  after.sort((a, b) => a - b);
  const medianAfterMs = after.length ? (after.length % 2 ? after[(after.length - 1) / 2] : (after[after.length / 2 - 1] + after[after.length / 2]) / 2) : null;
  return { total: rows.length, outcomes, channels, medianAfterMs };
}
