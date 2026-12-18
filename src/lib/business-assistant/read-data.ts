/**
 * Progressive Verified Data, Stage 1 (docs/research/progressive-verified-data-stage1-spec.md; contract amendment 2,
 * progressive-streaming-m0-contract.md §14), and Stage 2a, Progressive Tool Results for follow-ups and order reads
 * (docs/research/progressive-tool-results-stage2-spec.md; amendment 3, §15, 2a scope). Pure: datasets and reader codes
 * in, surfaces and codes out. No model, reader, query or I/O.
 *
 * Two products, both built only from datasets an allowlisted reader of this turn already returned:
 * - a live unit: one reading's datasets as a display-only surface, sent before the answer as data read so far;
 * - the supplementary section: one section of the datasets the turn read that the answer does not show. After an answer
 *   with a visual of its own it is closed and comes after Sources; after one without, it is open, after the text and
 *   before the values and Sources (`sectionPlace`). It is not the answer's evidence: it carries no citation numbers and no
 *   model text, and it is left out of the stored message text (so history, copy and the next model turns are unchanged).
 *
 * Every surface here is made by `defaultComponent` (no control, no signed query, no prose) and checked by `readSurface`
 * for this business before it leaves the server. The answer's text and blocks are never changed: the section is added
 * after them only when every one of them is still stored whole, otherwise it is left out and the reason is counted.
 */
import { defaultComponent } from "@/lib/presentation/composition";
import { SURFACE_VERSION, type Component, type Dataset, type Surface } from "@/lib/presentation/protocol";
import { readSurface } from "@/lib/presentation/validate";
import { MAX_BLOCKS_BYTES, PREFERRED_BLOCKS, storableBlocks, type MessageBlock } from "./blocks";

/**
 * Every reader this code can send, and the shapes each may send (amendment 3 §15.2). Which of them a request uses is the
 * server's setting (stream-policy.ts `dataReaders`): Stage 1 is analytics alone. Discovery is not here: it has its own
 * gate (stored AI interpretations; the evidence class on every component first).
 */
export const READ_DATA_SHAPES = {
  analytics: ["scalar", "series", "distribution", "records"],
  follow_up: ["distribution"],
  // Only the order's total (§15.8, owner decision R1): its items can carry the business website's product names and its
  // timeline the website's and the courier's own labels, text no platform mapping controls. Both stay bindable by the
  // answer and in its supplementary section, exactly as before; they are never sent before it.
  order_detail: ["scalar"],
} as const satisfies Record<string, readonly Dataset["shape"][]>;
export type ReadDataReader = keyof typeof READ_DATA_SHAPES;
export const READ_DATA_READERS = Object.keys(READ_DATA_SHAPES) as readonly ReadDataReader[];
export const isReadDataReader = (kind: unknown): kind is ReadDataReader => typeof kind === "string" && Object.hasOwn(READ_DATA_SHAPES, kind);
/** Stage 1's allowlist: what a request uses when nothing else is set, or the setting is not understood. */
export const STAGE1_READERS: readonly ReadDataReader[] = ["analytics"];
/** UI text of the stored section's heading, in the request's dashboard language (owner decision B3). Digit-free. */
export const READ_DATA_HEADING = { sq: "Të dhëna shtesë të lexuara", en: "Additional data read" } as const;
export type ReadDataLanguage = keyof typeof READ_DATA_HEADING;

/** One unit whose datasets were collected this turn: the reader, its dataset ids in the reader's order, and how many model
 * requests had started when they were collected (a later request carried them, see `withReadData`). An analytics unit is
 * one reading with every currency part; any other reader's unit is one dataset (amendment 3 §15.3). */
export type ReadUnit = { kind: ReadDataReader; ids: string[]; at: number };

/** Why an allowlisted read's datasets were not collected (amendment 3 §15.4): codes only. */
export type Skipped = "fit" | "standing";

/** What happened to a unit in the final reply. Presentation outcomes only: none of them says the reading was wrong. */
export type Disposition = "bound" | "sectioned" | `not_retained:${NotRetained}`;
export type NotRetained = "blocks" | "bytes" | "invalid" | "parity" | "partial_unit" | "unsent" | "shape";

/** Per-request state of Stage 1, carried explicitly on `access.session` (never in AsyncLocalStorage, rule R1). */
export type ReadDataSession = {
  /** The switch (ASSISTANT_STREAM_DATA) admits this request. Decides the stored section, whatever the transport. */
  on: boolean;
  language: ReadDataLanguage;
  /** A streamed response's writer: true only when the event was enqueued on the response stream (never delivery). */
  emit?: (unit: string, surface: Surface) => boolean;
  /** performance.now() at the handler's start: `firstEnqueuedMs` is measured from it, like the timing line's totalMs. */
  startedAt: number;
  /** The readers this request may collect (stream-policy.ts `dataReaders`); Stage 1 is analytics alone. */
  readers: readonly ReadDataReader[];
  /** Units (readings of an allowlisted reader) whose datasets this turn collected, live or not. */
  collected: number;
  /** Reads of an allowlisted reader left out by an eligibility rule, by code (never sent, never in the section). */
  skipped: Partial<Record<Skipped, number>>;
  /** Transport, codes and numbers only: units built, refused as invalid (never sent), enqueued on the response stream,
   * and refused by the writer. `enqueued` is server emission, never browser receipt. */
  transport: { attempted: number; invalid: number; enqueued: number; dropped: number; firstEnqueuedMs?: number };
  /** Set by `finish` for a `clarify` reply; absent for any other outcome. */
  dispositions?: Record<string, Disposition>;
};

export function readDataSession(on: boolean, language: ReadDataLanguage, startedAt = performance.now(),
  readers: readonly ReadDataReader[] = STAGE1_READERS): ReadDataSession {
  return { on, language, startedAt, readers, collected: 0, skipped: {}, transport: { attempted: 0, invalid: 0, enqueued: 0, dropped: 0 } };
}

/** The server code `fit` (readers.ts) gives a read when the evidence budget left some of its facts out of the model's input. */
export const EVIDENCE_BUDGET_REASON = "evidence_budget:";
/** What a reader returned for this request, as runReader gives it to the planner: its status, its reason code and the
 * facts that reached the model (fitted), each with its standing. */
export type ReadResult = { status?: unknown; reason?: unknown; facts?: readonly { standing?: unknown }[] };

/**
 * Whether an allowlisted read's datasets may be collected (amendment 3 §15.4), from codes only:
 * - analytics: always, exactly as Stage 1 (its datasets carry their own coverage and currency parts);
 * - fit: every fact of the read reached the model (no evidence-budget omission), so nothing is shown the model did not read;
 * - standing: the read is `read` and every fact that reached the model stands `current`. All facts, not the first: an
 *   order's own record (pending verification with its order system reads `incomplete`), each recorded change and each
 *   parcel event must all hold as read, or none of the order is shown early.
 * Returns null when eligible, else the code.
 */
export function eligibility(kind: ReadDataReader, read: ReadResult): Skipped | null {
  if (kind === "analytics") return null;
  if (typeof read.reason === "string" && read.reason.startsWith(EVIDENCE_BUDGET_REASON)) return "fit";
  const facts = read.facts ?? [];
  if (read.status !== "read" || !facts.length || !facts.every(f => f.standing === "current")) return "standing";
  return null;
}

/** The units of one read: an analytics reading is one unit (its currency parts together); any other reader's datasets
 * are one unit each, so an answer that shows one of them never holds the others back. */
export function unitsOf(kind: ReadDataReader, ids: readonly string[], at: number): ReadUnit[] {
  return kind === "analytics" ? [{ kind, ids: [...ids], at }] : ids.map(id => ({ kind, ids: [id], at }));
}

/** Sends one live unit when this request streams; counts it as attempted, invalid, enqueued or dropped. Never throws. */
export function emitUnit(session: ReadDataSession | undefined, ids: readonly string[], datasets: Record<string, Dataset>, businessId: string,
  kind: ReadDataReader = "analytics") {
  if (!session?.on || !session.emit) return;
  const t = session.transport;
  try {
    t.attempted++;
    const made = liveUnit(ids, datasets, businessId, kind);
    if ("invalid" in made) { t.invalid++; return; }
    if (session.emit(made.unit, made.surface)) {
      t.enqueued++;
      t.firstEnqueuedMs ??= Math.round(performance.now() - session.startedAt);
    } else t.dropped++;
  } catch { t.dropped++; /* The transport never affects the turn. */ }
}

/** The unit's identity on the wire and in tracking: its dataset ids, sorted, joined by ",". */
export const unitKey = (ids: readonly string[]) => [...ids].sort().join(",");

/** A dataset in a shape its reader may send; for a Stage 2 reader, also one that reader built (its own provenance). The
 * analytics rule is Stage 1's, unchanged. */
export const allowed = (kind: ReadDataReader, dataset: Dataset | undefined): dataset is Dataset => !!dataset
  && (READ_DATA_SHAPES[kind] as readonly string[]).includes(dataset.shape)
  && (kind === "analytics" || dataset.provenance.reader === `assistant.reader.${kind}`);

/** A surface of `ids` in order: `defaultComponent` per dataset under one container, nothing else. */
function surfaceOf(root: Component, prefix: string, ids: readonly string[], datasets: Record<string, Dataset>): Surface {
  const children = ids.map((dataId, i) => defaultComponent(`${prefix}_${i + 1}`, dataId, datasets[dataId]));
  return { type: "surface", version: SURFACE_VERSION, root: root.id,
    components: [{ ...root, children: children.map(c => c.id) } as Component, ...children],
    data: Object.fromEntries(ids.map(dataId => [dataId, datasets[dataId]])) };
}

/**
 * A live unit for one reading, or the reason it cannot be sent. Every currency part of the reading travels together:
 * the unit is all of the reading's datasets or nothing.
 */
export function liveUnit(ids: readonly string[], datasets: Record<string, Dataset>, businessId: string, kind: ReadDataReader = "analytics"):
  { unit: string; surface: Surface } | { invalid: string } {
  if (!ids.length || ids.length > 8) return { invalid: "size" };
  if (!ids.every(id => allowed(kind, datasets[id]))) return { invalid: "shape" };
  const read = readSurface(surfaceOf({ id: "read_unit", type: "stack", direction: "vertical", children: [] }, "ru", ids, datasets), businessId);
  return read.ok ? { unit: unitKey(ids), surface: read.surface } : { invalid: read.issues[0]?.code ?? "invalid" };
}

/** `collapsed`: closed under its heading (after an answer that has a visual of its own), or shown open (in its place). */
function section(ids: readonly string[], datasets: Record<string, Dataset>, language: ReadDataLanguage, collapsed: boolean): Surface {
  return surfaceOf({ id: "read_data", type: "section", heading: READ_DATA_HEADING[language], ...(collapsed ? { collapsed: true } : {}), children: [] },
    "rd", ids, datasets);
}

/**
 * Where the section goes in the answer's blocks, and whether it is closed (progressive continuity, 2026-12-18).
 * - The answer has a visual of its own (a surface, table or chart): the section is supplementary detail, closed, after
 *   every block, Sources included (Stage 1, unchanged).
 * - It has none (only its text, the currency values and Sources, all `rich_text` / `metrics`): the readings the owner just
 *   saw while it was prepared are the reply's only visual, so they stay open, right after the text and any other block,
 *   before the trailing values and Sources. Never inside a run of them, so the Sources still close the reply.
 * Decided from block types only; the readings themselves are the ones the rules above admitted.
 */
export function sectionPlace(answer: readonly MessageBlock[]): { at: number; collapsed: boolean } {
  if (answer.some(block => block.type !== "rich_text" && block.type !== "metrics")) return { at: answer.length, collapsed: true };
  let at = answer.length;
  while (at > 0 && answer[at - 1].type === "metrics") at--;
  return { at, collapsed: false };
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

export type ReadDataOutcome = {
  dispositions: Record<string, Disposition>;
  /** Datasets placed in the section, and the JSON bytes the section added to the stored blocks. */
  sectioned: number;
  bytes: number;
};

/**
 * The reply with the supplementary section in its place (`sectionPlace`), or the reply unchanged. `reply` is what `formatOwnerReply`
 * returned for a `clarify` answer: its message and blocks are kept exactly (the message is never rebuilt).
 *
 * `modelStarted`: model requests started when `finish` runs. A unit collected before the last of them was in that
 * request's planning context and offer (askModel sends the whole context); one collected after it (`at` not lower) was
 * never sent and is left out, so the section never holds data no model request carried.
 */
export function withReadData(reply: { message: string; blocks?: MessageBlock[] }, input: {
  units: readonly ReadUnit[]; datasets: Record<string, Dataset>; businessId: string; modelStarted: number; language: ReadDataLanguage;
  /** Dataset ids of readings the answer shows outside its surfaces: the stored currency block's readings, whole
   * (citations.ts currencyParts). They count as bound, so the section never repeats a reading the answer shows. */
  shown?: readonly string[];
}): { reply: { message: string; blocks?: MessageBlock[] }; outcome: ReadDataOutcome } {
  const answer = reply.blocks ?? [];
  const bound = new Set([...answer.flatMap(block => block.type === "surface" ? Object.keys(block.data) : []), ...input.shown ?? []]);
  const dispositions: Record<string, Disposition> = {};
  const candidates: ReadUnit[] = [];
  for (const unit of input.units) {
    const key = unitKey(unit.ids);
    if (key in dispositions) continue;
    const shown = unit.ids.filter(id => bound.has(id)).length;
    if (shown === unit.ids.length) dispositions[key] = "bound";
    // A reading's parts are shown together or not at all: never one part in the answer and another below it.
    else if (shown) dispositions[key] = "not_retained:partial_unit";
    else if (unit.at >= input.modelStarted) dispositions[key] = "not_retained:unsent";
    else if (!unit.ids.every(id => allowed(unit.kind, input.datasets[id]))) dispositions[key] = "not_retained:shape";
    else candidates.push(unit);
  }
  const unchanged = { reply, outcome: { dispositions, sectioned: 0, bytes: 0 } };
  if (!candidates.length) return unchanged;
  const omit = (units: readonly ReadUnit[], reason: NotRetained) => { for (const u of units) dispositions[unitKey(u.ids)] = `not_retained:${reason}`; };
  // F1: the answer's blocks are always kept whole and in order; the section takes a block only if one is left.
  // Within the composed size (PREFERRED_BLOCKS): the 5th block is for the answer's own Sources, never for the section.
  if (answer.length + 1 > PREFERRED_BLOCKS) { omit(candidates, "blocks"); return unchanged; }
  const baseline = bytes(answer);
  const place = sectionPlace(answer);
  const placed = (surface: Surface) => [...answer.slice(0, place.at), surface, ...answer.slice(place.at)];
  // F2/F3: the most units that validate and fit, dropping whole units from the end (reader order is kept).
  for (let n = candidates.length; n > 0; n--) {
    const kept = candidates.slice(0, n);
    const read = readSurface(section(kept.flatMap(u => u.ids), input.datasets, input.language, place.collapsed), input.businessId);
    const reason: NotRetained | null = !read.ok ? "invalid" : bytes(placed(read.surface)) > MAX_BLOCKS_BYTES ? "bytes" : null;
    if (!read.ok || reason) { omit(candidates.slice(n - 1, n), reason ?? "invalid"); continue; }
    // F4: exactly the answer's blocks, unchanged and in order, with the section in its place, as persistence will store them.
    const stored = storableBlocks(placed(read.surface), input.businessId);
    if (stored.length !== answer.length + 1 || JSON.stringify(stored.filter((_, i) => i !== place.at)) !== JSON.stringify(answer)) {
      omit(candidates, "parity");
      return unchanged;
    }
    for (const u of kept) dispositions[unitKey(u.ids)] = "sectioned";
    return { reply: { message: reply.message, blocks: stored },
      outcome: { dispositions, sectioned: kept.reduce((n, u) => n + u.ids.length, 0), bytes: bytes(stored) - baseline } };
  }
  return unchanged;
}

/** One tracking reason in the event code alphabet (≤ 80): counts by disposition. */
export function dispositionCounts(dispositions: Record<string, Disposition> | undefined) {
  const values = Object.values(dispositions ?? {});
  return {
    bound: values.filter(d => d === "bound").length,
    sectioned: values.filter(d => d === "sectioned").length,
    notRetained: values.filter(d => d.startsWith("not_retained:")).length,
  };
}
