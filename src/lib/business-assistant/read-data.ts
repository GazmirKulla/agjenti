/**
 * Progressive Verified Data, Stage 1 (docs/research/progressive-verified-data-stage1-spec.md; contract amendment 2,
 * progressive-streaming-m0-contract.md §14). Pure: datasets in, surfaces and codes out. No model, reader, query or I/O.
 *
 * Two products, both built only from datasets an allowlisted reader of this turn already returned:
 * - a live unit: one reading's datasets as a display-only surface, sent before the answer as data read so far;
 * - the supplementary section: after the answer's own blocks, one closed section of the datasets the turn read that the
 *   answer does not show. It is not the answer's evidence: it comes after Sources, carries no citation numbers and no
 *   model text, and it is left out of the stored message text (so history, copy and the next model turns are unchanged).
 *
 * Every surface here is made by `defaultComponent` (no control, no signed query, no prose) and checked by `readSurface`
 * for this business before it leaves the server. The answer's text and blocks are never changed: the section is added
 * after them only when every one of them is still stored whole, otherwise it is left out and the reason is counted.
 */
import { defaultComponent } from "@/lib/presentation/composition";
import { SURFACE_VERSION, type Component, type Dataset, type Surface } from "@/lib/presentation/protocol";
import { readSurface } from "@/lib/presentation/validate";
import { MAX_BLOCKS, MAX_BLOCKS_BYTES, storableBlocks, type MessageBlock } from "./blocks";

/** Stage 1: analytics only. Its datasets carry their own provenance, coverage and currency parts. */
export const READ_DATA_READERS: readonly string[] = ["analytics"];
export const READ_DATA_SHAPES: readonly Dataset["shape"][] = ["scalar", "series", "distribution", "records"];
/** UI text of the stored section's heading, in the request's dashboard language (owner decision B3). Digit-free. */
export const READ_DATA_HEADING = { sq: "Të dhëna shtesë të lexuara", en: "Additional data read" } as const;
export type ReadDataLanguage = keyof typeof READ_DATA_HEADING;

/** One reading whose datasets were collected this turn: their ids in the reader's order, and how many model requests
 * had started when they were collected (a later request carried them, see `withReadData`). */
export type ReadUnit = { ids: string[]; at: number };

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
  /** Units (readings of an allowlisted reader) whose datasets this turn collected, live or not. */
  collected: number;
  /** Transport, codes and numbers only: units built, refused as invalid (never sent), enqueued on the response stream,
   * and refused by the writer. `enqueued` is server emission, never browser receipt. */
  transport: { attempted: number; invalid: number; enqueued: number; dropped: number; firstEnqueuedMs?: number };
  /** Set by `finish` for a `clarify` reply; absent for any other outcome. */
  dispositions?: Record<string, Disposition>;
};

export function readDataSession(on: boolean, language: ReadDataLanguage, startedAt = performance.now()): ReadDataSession {
  return { on, language, startedAt, collected: 0, transport: { attempted: 0, invalid: 0, enqueued: 0, dropped: 0 } };
}

/** Sends one live unit when this request streams; counts it as attempted, invalid, enqueued or dropped. Never throws. */
export function emitUnit(session: ReadDataSession | undefined, ids: readonly string[], datasets: Record<string, Dataset>, businessId: string) {
  if (!session?.on || !session.emit) return;
  const t = session.transport;
  try {
    t.attempted++;
    const made = liveUnit(ids, datasets, businessId);
    if ("invalid" in made) { t.invalid++; return; }
    if (session.emit(made.unit, made.surface)) {
      t.enqueued++;
      t.firstEnqueuedMs ??= Math.round(performance.now() - session.startedAt);
    } else t.dropped++;
  } catch { t.dropped++; /* The transport never affects the turn. */ }
}

/** The unit's identity on the wire and in tracking: its dataset ids, sorted, joined by ",". */
export const unitKey = (ids: readonly string[]) => [...ids].sort().join(",");

const allowed = (dataset: Dataset | undefined): dataset is Dataset => !!dataset && READ_DATA_SHAPES.includes(dataset.shape);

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
export function liveUnit(ids: readonly string[], datasets: Record<string, Dataset>, businessId: string):
  { unit: string; surface: Surface } | { invalid: string } {
  if (!ids.length || ids.length > 8) return { invalid: "size" };
  if (!ids.every(id => allowed(datasets[id]))) return { invalid: "shape" };
  const read = readSurface(surfaceOf({ id: "read_unit", type: "stack", direction: "vertical", children: [] }, "ru", ids, datasets), businessId);
  return read.ok ? { unit: unitKey(ids), surface: read.surface } : { invalid: read.issues[0]?.code ?? "invalid" };
}

function section(ids: readonly string[], datasets: Record<string, Dataset>, language: ReadDataLanguage): Surface {
  return surfaceOf({ id: "read_data", type: "section", heading: READ_DATA_HEADING[language], collapsed: true, children: [] }, "rd", ids, datasets);
}

const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;

export type ReadDataOutcome = {
  dispositions: Record<string, Disposition>;
  /** Datasets placed in the section, and the JSON bytes the section added to the stored blocks. */
  sectioned: number;
  bytes: number;
};

/**
 * The reply with the supplementary section after its blocks, or the reply unchanged. `reply` is what `formatOwnerReply`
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
    else if (!unit.ids.every(id => allowed(input.datasets[id]))) dispositions[key] = "not_retained:shape";
    else candidates.push(unit);
  }
  const unchanged = { reply, outcome: { dispositions, sectioned: 0, bytes: 0 } };
  if (!candidates.length) return unchanged;
  const omit = (units: readonly ReadUnit[], reason: NotRetained) => { for (const u of units) dispositions[unitKey(u.ids)] = `not_retained:${reason}`; };
  // F1: the answer's blocks always come first and stay whole; the section takes a block only if one is left.
  if (answer.length + 1 > MAX_BLOCKS) { omit(candidates, "blocks"); return unchanged; }
  const baseline = bytes(answer);
  // F2/F3: the most units that validate and fit, dropping whole units from the end (reader order is kept).
  for (let n = candidates.length; n > 0; n--) {
    const kept = candidates.slice(0, n);
    const read = readSurface(section(kept.flatMap(u => u.ids), input.datasets, input.language), input.businessId);
    const reason: NotRetained | null = !read.ok ? "invalid" : bytes([...answer, read.surface]) > MAX_BLOCKS_BYTES ? "bytes" : null;
    if (!read.ok || reason) { omit(candidates.slice(n - 1, n), reason ?? "invalid"); continue; }
    // F4: exactly the answer's blocks, unchanged and in order, then the section, as persistence will store them.
    const stored = storableBlocks([...answer, read.surface], input.businessId);
    if (stored.length !== answer.length + 1 || JSON.stringify(stored.slice(0, -1)) !== JSON.stringify(answer)) {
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
