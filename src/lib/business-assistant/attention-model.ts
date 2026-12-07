export const detectorLabels = {
  waiting_lead: "Interesuar, pa përgjigje",
  unanswered_customer: "Klient pa përgjigje",
  stalled_order: "Porosi pa ndryshim",
} as const;
export type Detector = keyof typeof detectorLabels;
export const detectorIds = Object.keys(detectorLabels) as Detector[];
export const isDetector = (kind: string): kind is Detector => Object.hasOwn(detectorLabels, kind);
export const ATTENTION_LIMIT = 5;

/** Descriptive evidence only. Suggestions never carry an execution ticket. */
export type AttentionItem = {
  id: string;
  kind: Detector | "conversation" | "workflow" | "agent_draft" | "knowledge_review" | "handoff" | "booking_sync" | "operation_plan" | "knowledge_request";
  title: string;
  detail: string;
  href: string;
  action: string;
  conversationId?: string;
  evidence?: { objectId: string; since: string };
  severity?: "normal" | "urgent";
  /** The owner's latest choice for this item while it is unchanged: opened it, or marked it useful. */
  feedback?: "acknowledged" | "useful";
  /** Who and what the item is about, read for the owner's page only. Never checkpointed by the daily
   * monitor, never in a notice, never part of the fingerprint (a detector's identity is its id). */
  subject?: AttentionSubject;
};
export type AttentionSubject = {
  name: string;
  username?: string;
  channel?: string;
  avatarUrl?: string | null;
  conversationId?: string;
  /** The conversation's latest message, as the Inbox shows it. */
  preview?: string;
  /** What the customer is interested in, as already recorded on the conversation. */
  interest?: string;
  /** The order the item is about, or the customer's latest order. */
  order?: { id: string; number: number; status: string; total: number | null; currency: string | null; items: number };
};
/** A message in an item's detail, newest last. */
export type AttentionMessage = { id: string; from: "customer" | "agent" | "staff"; text: string; media: boolean; deleted: boolean; at: string };
export type AttentionDetail = { messages: AttentionMessage[]; order?: { lines: { name: string; quantity: number }[] };
  /** Phase 2B: the server's reading made before the owner opened the item, only while it is current (attention-auto-reading.ts). */
  analysis?: { id: string; understanding: unknown; reused: boolean; createdAt: string; origin: "automatic"; feedback: boolean } | { stale: true } };
export type AttentionSnapshot = {
  items: AttentionItem[];
  unavailable: string[];
  checkedAt: string;
  /** Counts include matching objects outside the visible five. */
  more?: Partial<Record<Detector, number>>;
  counts?: Partial<Record<Detector, number>>;
  /** Only a member of the business records choices and impressions; a platform admin viewing it does not. */
  canGiveFeedback?: boolean;
  /** "Kupto rastin" is switched on for this business (off by default). */
  understanding?: boolean;
};

export function workflowNeedsAttention(draft: unknown, published: unknown): boolean {
  if (!published) return Boolean(draft);
  // A deliberately disabled, unchanged version is not unfinished work.
  return JSON.stringify(draft) !== JSON.stringify(published);
}

/** What an owner can tell about an item. Resolved is not here: only the evidence says an item was resolved. */
export const ownerFeedbackStates = ["acknowledged", "useful", "dismissed", "snoozed"] as const;
export type OwnerFeedback = { state: "acknowledged" | "useful" | "snoozed" } | { state: "dismissed"; reason: "incorrect" | "not_important" };
export type FeedbackRow = { source_id: string; state: string; fingerprint: string; snoozed_until: string | null; created_at: string };
/** A snoozed item comes back after a day. */
export const SNOOZE_HOURS = 24;

/** Parses a request body; anything else is refused, never guessed. */
export function parseOwnerFeedback(value: unknown): { sourceId: string; feedback: OwnerFeedback } | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.sourceId !== "string" || !body.sourceId || body.sourceId.length > 200) return null;
  if (body.state === "dismissed")
    return body.reason === "incorrect" || body.reason === "not_important" ? { sourceId: body.sourceId, feedback: { state: "dismissed", reason: body.reason } } : null;
  if (body.state === "acknowledged" || body.state === "useful" || body.state === "snoozed")
    return body.reason === undefined ? { sourceId: body.sourceId, feedback: { state: body.state } } : null;
  return null;
}

/**
 * The items the owner sees: without those they dismissed (while the item is unchanged) or snoozed (until then), and
 * with their latest choice. Detector fingerprints identify the object. Legacy aggregates fingerprint the displayed evidence.
 */
export function applyOwnerFeedback(items: AttentionItem[], rows: FeedbackRow[], fingerprint: (item: AttentionItem) => string, now: number): AttentionItem[] {
  const latest = new Map<string, FeedbackRow>();
  for (const row of [...rows].sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))) latest.set(row.source_id, row);
  return items.flatMap(item => {
    const row = latest.get(item.id);
    if (!row) return [item];
    if (row.state === "snoozed" && row.snoozed_until && Date.parse(row.snoozed_until) > now) return [];
    const same = row.fingerprint === fingerprint(item);
    if (row.state === "dismissed" && same) return [];
    return [(row.state === "useful" || row.state === "acknowledged") && same ? { ...item, feedback: row.state } : item];
  });
}
