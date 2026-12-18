/**
 * SINTETIKE · Stage 2a scenarios for the isolated lab (development only). Every byte is made by the server's own code:
 * the reader-output shapes the real `order_detail` and `follow_up` readers return, `collectDatasets` (the real
 * builders), `eligibility`, `unitsOf`, `liveUnit`, the wire encoder and `withReadData` for the stored reply. Only the
 * reader outputs themselves are synthetic, and every dataset is marked synthetic. No model, no database, no network.
 */
import { collectDatasets } from "@/lib/business-assistant/reader-datasets";
import { allowed, eligibility, liveUnit, unitsOf, withReadData, type ReadDataReader, type ReadUnit } from "@/lib/business-assistant/read-data";
import { encodeEvent, type StreamEvent } from "@/lib/business-assistant/stream-protocol";
import { storableBlocks } from "@/lib/business-assistant/blocks";
import type { Dataset } from "@/lib/presentation/protocol";

export const LAB_BUSINESS = "00000000-0000-4000-8000-000000000000";
type Fact = { class: string; standing: string; at: string | null; values?: Record<string, unknown>; cite?: { type: string; id: string; label: string; href: string } };
type Output = { status: string; complete: boolean; reason?: string; facts: Fact[] };
export type LabEnd = "done" | "error" | "interrupted";
export type LabScenario = { key: string; title: string; frames: string; end: LabEnd; units: string[]; skipped: string[];
  final: { message: string; blocks: unknown[]; dispositions: Record<string, string> } | null };

const orderId = (n: number) => `00000000-0000-4000-8000-0000000${String(n).padStart(5, "0")}`;
/** What the real order reader returns (readers.ts orderDetail): the order's record first, then changes and parcel events. */
function order(n: number, o: { status?: string; complete?: boolean; items: [string, number][]; total: number; website?: string; courier?: string[]; changes?: string[] }): Output {
  const cite = { type: "order", id: orderId(n), label: `Porosia #${n}`, href: `/b/lab/orders?order=${orderId(n)}` };
  const facts: Fact[] = [{ class: "verified", standing: o.status === "pending_reconciliation" ? "incomplete" : "current", at: "2026-12-11T09:00:00Z", cite,
    values: { number: n, status: o.status ?? "submitted", items: o.items.map(([name, quantity]) => ({ name: `SINTETIKE · ${name}`, quantity })), total: o.total, currency: "ALL",
      createdAt: "2026-12-10T09:00:00Z", websiteStatus: o.website ? { label: o.website, at: "2026-12-11T10:00:00Z" } : null } }];
  for (const by of o.changes ?? []) facts.push({ class: "verified", standing: "current", at: "2026-12-11T08:00:00Z", cite, values: { change: "applied", by, fields: ["delivery"] } });
  for (const [i, label] of (o.courier ?? []).entries()) facts.push({ class: "verified", standing: "current", at: `2026-12-1${2 + i}T09:00:00Z`, cite, values: { courierEvent: label } });
  return { status: "read", complete: o.complete ?? true, ...(o.complete === false ? { reason: "shipment_unavailable" } : {}), facts };
}
/** What the real follow-up reader returns: one fact per item, cited by kind (registry labels only reach the dataset). */
const followUps = (kinds: string[], more = 0): Output => ({ status: "read", complete: more === 0, ...(more ? { reason: `more_items:${more}` } : {}),
  facts: kinds.map((kind, i) => ({ class: "verified", standing: "current", at: "2026-12-16T09:00:00Z", values: { kind },
    cite: { type: "follow_up", id: `fu-${i}`, label: kind === "conversation" ? "Propozim i pambyllur" : "Ndjekje", href: "/b/lab" } })) });

type Read = { kind: ReadDataReader; out: Output };
/** `bind`: the order total the answer's own surface binds, or null for an answer with no visual of its own (its text
 * and Sources only, as when the model chose no presentation): the readings then stay open in its place. */
function build(key: string, title: string, reads: Read[], end: LabEnd, bind: string | null): LabScenario {
  const offer: Record<string, Dataset> = {};
  const units: ReadUnit[] = [], skipped: string[] = [], events: StreamEvent[] = [{ type: "ready", protocol: 1 }, { type: "status", stage: "begun" }, { type: "status", stage: "model" }];
  for (const [i, read] of reads.entries()) {
    events.push({ type: "status", stage: "search", reader: read.kind });
    const before = new Set(Object.keys(offer));
    collectDatasets(read.kind, read.out, LAB_BUSINESS, offer, undefined, { timezone: "Europe/Tirane" });
    const ids = Object.keys(offer).filter(id => !before.has(id));
    for (const id of ids) offer[id] = { ...offer[id], provenance: { ...offer[id].provenance, synthetic: true } } as Dataset;
    const why = eligibility(read.kind, read.out);
    if (why) { skipped.push(`${read.kind}#${i + 1}:${why}`); continue; }
    // As service.ts readDataCollected: a dataset of a shape its reader may not send never becomes a unit (§15.8).
    for (const unit of unitsOf(read.kind, read.kind === "analytics" ? ids : ids.filter(id => allowed(read.kind, offer[id])), 0)) {
      const made = liveUnit(unit.ids, offer, LAB_BUSINESS, read.kind);
      if ("invalid" in made) throw new Error(`lab unit ${unit.ids} invalid: ${made.invalid}`);
      units.push(unit);
      events.push({ type: "data", unit: made.unit, surface: made.surface });
    }
    events.push({ type: "status", stage: "model" });
  }
  let final: LabScenario["final"] = null;
  if (end === "done") {
    // The answer shows the order's items (never sent before it, §15.8) and binds its total (a unit, so "bound").
    const items = bind?.replace(/_total$/, "_items");
    const answer = bind && items ? [{ type: "surface", version: 2, root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["c", "t"] },
      { id: "c", type: "table", data: items, fields: ["product", "quantity"] }, { id: "t", type: "metric", data: bind, delta: false }],
      data: { [items]: offer[items], [bind]: offer[bind] } }]
      : [{ type: "metrics", version: 1, title: "Burimet", items: [{ label: "1. SINTETIKE · Porosia #123", value: null, note: "Fakt i verifikuar" }] }];
    // The answer's blocks as finish hands them over: already stored-form (formatOwnerReply → storableBlocks).
    const made = withReadData({ message: "SINTETIKE · Porosia dhe punët për t’u ndjekur, si u lexuan.", blocks: storableBlocks(answer, LAB_BUSINESS) }, {
      units, datasets: offer, businessId: LAB_BUSINESS, modelStarted: 1, language: "sq" });
    final = { message: made.reply.message, blocks: made.reply.blocks ?? [], dispositions: made.outcome.dispositions };
    events.push({ type: "done", result: { message: made.reply.message } });
  } else if (end === "error") events.push({ type: "error", status: 503, body: { error: "SINTETIKE · Gabim i qëllimshëm pas të dhënave." } });
  return { key, title, end, units: units.map(u => u.ids.join(",")), skipped, final, frames: events.map((e, i) => encodeEvent(e, i + 1)).join("") };
}

const reads = (): Read[] => [
  { kind: "order_detail", out: order(123, { items: [["Fustan liri", 2], ["Shall leshi", 1]], total: 4500, website: "Në përpunim", courier: ["Pranuar në depo", "Në dorëzim"], changes: ["owner"] }) },
  { kind: "order_detail", out: order(124, { items: [["Këmishë pambuku", 1]], total: 1200, complete: false }) },
  { kind: "order_detail", out: order(125, { status: "pending_reconciliation", items: [["Xhaketë dimri", 1]], total: 9800 }) },
  { kind: "follow_up", out: followUps(["unanswered_customer", "unanswered_customer", "stalled_order", "conversation"], 3) },
];

/** stage2: every 2a shape (order totals, follow-ups; items and timeline only in the answer), a partial order, a refused (pending) order, several units, the stored reply; error and
 * interrupted: the same units, then a terminal error, or the stream ends with no terminal event. */
export function labScenarios(): Record<string, LabScenario> {
  return {
    text_only: build("text_only", "Përgjigje pa pamje të vetën: të dhënat mbeten të hapura, para Burimeve", reads(), "done", null),
    stage2: build("stage2", "Stage 2a: porosi, ndjekje, e pjesshme, e refuzuar, përgjigjja e ruajtur", reads(), "done", "order123_total"),
    error: build("error", "Stage 2a: gabim përfundimtar pas të dhënave", reads(), "error", "order123_total"),
    interrupted: build("interrupted", "Stage 2a: rrjedha ndërpritet pa fund", reads(), "interrupted", "order123_total"),
  };
}
