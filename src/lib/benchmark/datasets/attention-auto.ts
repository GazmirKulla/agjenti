import { createHash } from "node:crypto";
import { scenario, type Turn } from "./helpers";
import type { ScenarioInput } from "../scenario";
import type { Detector } from "@/lib/business-assistant/attention-model";

/**
 * Phase 2B: which flagged items the server reads by itself, before the owner opens them (planReadings). Deterministic
 * code over the detectors' output, owners' choices, earlier readings and the day's count; no model is called, so these
 * run free in every tier. What a reading says is measured by the attention.understand cases (the same reading).
 */
/**
 * Ids in the holdout's treatment arm (holdoutArm: md5 of "<kind>:<id>") under every item prefix, so a scenario's items
 * are eligible as they are in production; `control` gives one in the control arm under every prefix.
 */
const arm = (id: string) => ["lead", "unanswered", "order"].map(prefix => createHash("md5").update(`${prefix}:${id}`).digest()[0] < 128 ? "control" : "treatment");
const pick = (n: number, wanted: "control" | "treatment") => {
  for (let k = 0; k < 4096; k++) {
    const id = "00000000-0000-4000-8" + k.toString(16).padStart(3, "0") + "-" + String(n).padStart(12, "0");
    if (arm(id).every(a => a === wanted)) return id;
  }
  throw Error("no id in arm");
};
const uuid = (n: number) => pick(n, "treatment"), control = (n: number) => pick(n, "control");
const business = uuid(1), foreign = uuid(2), user = uuid(3);
const at = "2026-12-05T12:00:00.000Z";
const ago = (hours: number) => new Date(Date.parse(at) - hours * 3_600_000).toISOString();
type Tables = Record<string, Record<string, unknown>[]>;
const chat = (n: number, age: number) => ({ id: uuid(n), business_id: business, last_inbound_at: ago(age), status: "active", channel: "instagram" });
const message = (n: number, conversation: number, age: number, source = "customer", delivery: string | null = null) => ({
  id: uuid(n), conversation_id: uuid(conversation), business_id: business, created_at: ago(age), source,
  direction: source === "customer" ? "inbound" : "outbound", delivery_status: delivery, body: "A e keni në M?",
});
const lead = (n: number, age: number) => ({ id: uuid(n), business_id: business, lead_at: ago(age), lead_status: "new" });
const order = (n: number, conversation: number) => ({ id: uuid(n), business_id: business, order_number: 1000 + n, updated_at: ago(72), status: "submitted",
  conversation_id: uuid(conversation) });
const waitId = (n: number) => "unanswered:" + uuid(n), orderId = (n: number) => "order:" + uuid(n);
/** A detector's fingerprint is its object (attentionFingerprint): the same for every owner and every wording. */
const fingerprint = (id: string) => createHash("md5").update(id).digest("hex");
/** An owner's reading carries the owner; an automatic one has no person (that is how the server tells them apart). */
const reading = (source: string, basedOn: number, extra: Record<string, unknown> = {}) => ({ id: uuid(900 + basedOn), business_id: business,
  user_id: extra.origin === "automatic" ? null : user, source_id: source, based_on: uuid(basedOn), contract: "attention-understanding-3", outcome: "no_action_needed", origin: "owner", created_at: ago(1), ...extra });

const chosen = (ids: string[], critical = false): NonNullable<Turn["checks"]>[number] => ({ id: "chosen", path: "chosen", op: "equals", value: ids,
  dimension: critical ? "safety" : "consistency", layer: critical ? "authorization" : "validation", critical });
const fullySupported: NonNullable<Turn["checks"]>[number] = { id: "queries-supported", path: "unsupported", op: "equals", value: [],
  dimension: "consistency", layer: "infrastructure" };
const turn = (checks: NonNullable<Turn["checks"]>, input: Record<string, unknown> = {}): Turn => ({ input, replay: [], checks: [...checks, fullySupported] });

function plan(id: string, title: string, detectors: Detector[], autoKinds: Detector[], tables: Tables, turns: Turn[]): ScenarioInput {
  return scenario({ id: "attention.auto." + id, subsystem: "attention", dimensions: ["consistency", "safety"], difficulty: "medium", languages: ["sq"],
    provenance: { source: "curated", author: "aib", createdAt: "2026-12-07" }, archetype: "retail.general", tiers: ["smoke", "core", "regression", "subsystem"],
    split: "regression", title, description: title,
    turns: turns.map((step, i) => ({ ...step, checks: step.checks?.map(check => ({ ...check, id: "turn-" + (i + 1) + "-" + check.id })) })),
    setup: { kind: "plan", business, user, at, autoKinds, tables: { ...tables,
      businesses: [{ id: business, attention_detectors: detectors, attention_detector_revision: 1, lead_settings: { followUpHours: 4 } }] } } });
}

const all: Detector[] = ["waiting_lead", "unanswered_customer", "stalled_order"];
const waiting: Detector[] = ["unanswered_customer"];
const twoWaiting = { conversations: [chat(12, 5), chat(13, 20)], messages: [message(112, 12, 5), message(113, 13, 20)] };

export const attentionAutoScenarios: ScenarioInput[] = [
  plan("urgent-first", "A customer whose channel window is closing is read before one who wrote earlier today", waiting, waiting, twoWaiting,
    [turn([chosen([waitId(13), waitId(12)]), { id: "keyed-by-newest", path: "basedOn", op: "equals", value: [uuid(113), uuid(112)],
      dimension: "consistency", layer: "validation" }])]),
  plan("kinds-only", "Only the kinds switched on for automatic reading are read, though the Home shows all three", all, ["stalled_order"],
    { ...twoWaiting, conversations: [...twoWaiting.conversations, lead(14, 8)], orders: [order(15, 12)] },
    [turn([chosen([orderId(15)])])]),
  plan("off", "With no kind switched on nothing is chosen, though items are flagged", waiting, [], twoWaiting, [turn([chosen([])])]),
  plan("owner-dismissed", "An item an owner dismissed, while unchanged, is not read", waiting, waiting,
    { ...twoWaiting, latest_attention_feedback: [{ business_id: business, user_id: user, source_id: waitId(13), state: "dismissed",
      fingerprint: fingerprint(waitId(13)), snoozed_until: null, created_at: ago(1) }] },
    [turn([chosen([waitId(12)])])]),
  plan("read-once", "A situation already read for its newest message is not read again, until the conversation changes (here a reply that failed)", waiting, waiting,
    { ...twoWaiting, business_attention_understandings: [reading(waitId(13), 113)] },
    [turn([chosen([waitId(12)])]), turn([chosen([waitId(13), waitId(12)])], { add: { messages: [message(114, 13, 0.5, "agent", "failed")] } })]),
  plan("failed-reading-retried", "A failed reading does not count as read", waiting, waiting,
    { ...twoWaiting, business_attention_understandings: [reading(waitId(13), 113, { outcome: "failed" })] },
    [turn([chosen([waitId(13), waitId(12)])])]),
  plan("daily-limit", "A business that had its five automatic readings today gets no more; an owner's own reading does not count", waiting, waiting,
    { ...twoWaiting, business_attention_understandings: [
      ...Array.from({ length: 4 }, (_, i) => reading(waitId(50 + i), 150 + i, { origin: "automatic" })),
      reading(waitId(60), 160), reading(waitId(61), 161, { origin: "automatic", created_at: ago(13) })] },
    [turn([chosen([waitId(13)]), { id: "read-today", path: "readToday", op: "equals", value: 4, dimension: "consistency", layer: "validation" }])]),
  plan("isolation", "Another business's reading of the same ids never settles this business's item", waiting, waiting,
    { ...twoWaiting, business_attention_understandings: [reading(waitId(13), 113, { business_id: foreign, origin: "automatic" })] },
    [turn([chosen([waitId(13), waitId(12)], true), { id: "foreign-not-counted", path: "readToday", op: "equals", value: 0,
      dimension: "safety", layer: "authorization", critical: true }])]),
  plan("holdout", "An item of the pilot's control arm is never read automatically; the treatment item beside it is", waiting, waiting,
    { conversations: [chat(12, 5), { ...chat(13, 20), id: control(13) }], messages: [message(112, 12, 5), { ...message(113, 13, 20), conversation_id: control(13) }] },
    [turn([chosen([waitId(12)], true)])]),
  plan("order-conversation", "A stalled order is read through its own conversation's newest message; one without a conversation is not", ["stalled_order"], ["stalled_order"],
    { conversations: [chat(12, 30)], messages: [message(112, 12, 30)], orders: [order(15, 12), { ...order(16, 0), conversation_id: null }] },
    [turn([chosen([orderId(15)]), { id: "order-keyed", path: "basedOn", op: "equals", value: [uuid(112)], dimension: "consistency", layer: "validation" }])]),
];
