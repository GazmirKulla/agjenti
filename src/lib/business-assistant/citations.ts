import type { MetricsBlock } from "./blocks";
import { MAX_METRICS, storableHref } from "./blocks";
import type { EvidenceClass, ReaderTurn } from "./readers";
import { formatValue } from "@/lib/presentation/format";
import { defaultComponent } from "@/lib/presentation/composition";
import { LIMITS, type Component, type Dataset, type Surface } from "@/lib/presentation/protocol";
import { EVIDENCE_LABEL } from "@/lib/presentation/fields";
import { readSurface } from "@/lib/presentation/validate";

/** How each evidence class is named to the owner beside its source. Display labels only. */
const CLASS_LABEL: Record<EvidenceClass, string> = {
  verified: "Fakt i verifikuar", customer_declared: "Thënë nga klienti", ai_interpretation: "Interpretim i AI-së",
  recurring_observation: "Vëzhgim i përsëritur (AI)", hypothesis: "Hipotezë (AI)", measured_outcome: "Rezultat i matur", lesson: "Mësim (AI)",
  owner_declared: "Deklaruar nga ti", owner_edited: "Nga një burim, ndryshuar nga ti", source_declared: "Nga një burim (jo nga ti), pa ndryshim nga ti",
};
/** A cite or quote marker as the reader results give it (c1, q1 …): a format, like an id, never read for meaning. */
const MARKER = /\s?\[([cq]\d{1,3})\]/g;

/**
 * Turns the markers of a reply into what the owner sees. A cite marker becomes a numbered reference to a record this
 * turn's readers returned; a quote marker becomes the customer's exact words, in quotation marks, with a reference to
 * their conversation: the planner never types a customer's words itself. A marker no reader gave is removed and counted.
 * The records referenced are listed in a Sources block (the metrics block's links, built by the server). A reply that
 * references none, although readers returned records, lists the records read instead, titled as read, not as support.
 *
 * This checks that a marker names a record read in this turn; it cannot check that the record says what the sentence
 * around it says.
 */
/** The evidence a text references: the cite markers and quote markers a reader of this turn gave (a quote is the
 * customer's words, so it is evidence of its own). Markers no reader gave are left out. Formats only, never meaning. */
export function referencedEvidence(text: string, turn: Pick<ReaderTurn, "citations" | "quotes">): Set<string> {
  const known = new Set([...turn.citations.values()].map(c => c.marker));
  return new Set([...text.matchAll(MARKER)].map(m => m[1]).filter(marker => marker.startsWith("q") ? turn.quotes.has(marker) : known.has(marker)));
}

const withHref = (href: string | undefined) => href === undefined ? {} : { href };

export function applyCitations(message: string, turn: ReaderTurn, shown: string[] = []):
  { message: string; shown: string[]; block: MetricsBlock | null; cited: number; citedUnique: number; omitted: number; fabricated: number; quoted: number } {
  const known = new Map([...turn.citations.values()].map(c => [c.marker, c]));
  const order: string[] = [];
  let fabricated = 0, quoted = 0;
  const reference = (marker: string) => {
    if (!order.includes(marker)) order.push(marker);
    // Every reference keeps its number: one past the Sources' 8 items is named in their note, never removed.
    return ` [${order.indexOf(marker) + 1}]`;
  };
  // `counted` is the text the owner sees: the composed prose when there is one, otherwise the message.
  const resolve = (input: string, counted: boolean) => input.replace(MARKER, (match, marker: string) => {
    if (marker.startsWith("q")) {
      const quote = turn.quotes.get(marker);
      if (!quote) { if (counted) fabricated++; return ""; }
      if (counted) quoted++;
      const lead = match.startsWith(" ") ? " " : "";
      return `${lead}“${quote.text}”${quote.cite && known.has(quote.cite) ? reference(quote.cite) : ""}`;
    }
    if (!known.has(marker)) { if (counted) fabricated++; return ""; }
    return reference(marker);
  }).replace(/( \[(\d+)\])(?: \[\2\])+/g, "$1"); // a quote's reference followed by the same reference again shows once
  // Shown texts first, so their references are numbered in reading order; the message reuses the same numbers.
  const resolvedShown = shown.map(t => resolve(t, true));
  const text = resolve(message, !shown.length);

  const item = (c: { citation: { label: string; href: string }; cls: EvidenceClass }, i: number) => ({ label: `${i + 1}. ${c.citation.label}`.slice(0, 200), value: null, note: CLASS_LABEL[c.cls], ...withHref(storableHref(c.citation.href)) });
  if (order.length) {
    // Unique cited records, numbered in reading order; the block holds 8 items, the rest are named in its note
    // (omissionNote, the same wording as partsWithSources), so every [n] in the text resolves to an item or to the note.
    const all = order.map(marker => item(known.get(marker)!, order.indexOf(marker)));
    const shownItems = all.slice(0, MAX_METRICS), rest = all.slice(MAX_METRICS);
    const note = rest.length ? omissionNote(undefined, rest, MAX_METRICS, all.length) : null;
    return { message: text, shown: resolvedShown, block: { type: "metrics", version: 1, title: "Burimet", items: shownItems, ...(note ? { note } : {}) },
      cited: shownItems.length, citedUnique: all.length, omitted: rest.length, fabricated, quoted };
  }
  const read = [...turn.citations.values()].slice(0, MAX_METRICS);
  return { message: text, shown: resolvedShown, block: read.length ? { type: "metrics", version: 1, title: "Burimet e lexuara", note: "Të lexuara për këtë përgjigje, jo të lidhura me fjali të veçanta.", items: read.map(item) } : null,
    cited: 0, citedUnique: 0, omitted: 0, fabricated, quoted };
}

/**
 * Every currency of a result split by currency, from the server's own totals, for a reply that does not show them all:
 * a text-only answer (by choice, a refused composition or surfaces off) or a surface that left a part out. Deterministic:
 * nothing reads the reply's words, so a currency the text did not name is still in the reply, its history and its copy.
 * `listed` is the dataset ids of the readings the block shows whole: every total of the reading is one of its items
 * (a reading cut by the item limit is not listed). Identities are the readings' own dataset ids, never labels or values.
 */
export function currencyParts(turn: Pick<ReaderTurn, "readings">, bound: ReadonlySet<string>): { block: MetricsBlock | null; listed: string[] } {
  const missing = turn.readings.filter(r => !r.ids.length || r.ids.some(id => !bound.has(id)));
  if (!missing.length) return { block: null, listed: [] };
  const items = missing.flatMap(r => r.totals.map(t => ({ label: `${r.label} · ${t.currency}`.slice(0, 200), value: null, note: formatValue(t.value, "money", t.currency) })))
    .slice(0, MAX_METRICS);
  let used = 0;
  const listed = missing.flatMap(r => (used += r.totals.length) <= MAX_METRICS ? r.ids : []);
  return { block: { type: "metrics", version: 1, title: PARTS_TITLE, items,
    note: `${PARTS_NOTE}${missing.some(r => !r.complete) ? " Të dhëna të paplota: shih shënimet e përgjigjes." : ""}` }, listed };
}

const PARTS_TITLE = "Vlerat sipas monedhës", PARTS_NOTE = "Monedhat mbahen veç dhe nuk mblidhen.";

/**
 * P0-3: a partial reply's single values (a count, one currency's amount), from the turn's analytics datasets the caller
 * found eligible (fitted, not cut, not already a currency part), as items of the same metrics block as the currency
 * parts. Each item is the dataset's own label and value (money as its formatted amount and currency, never summed), its
 * evidence class when it is not a verified record, and "të dhëna të paplota" when its reading was incomplete. The block
 * note says the values are readings, not an answer: an incomplete answer is never shown as complete, apart from any
 * dataset's own incompleteness. Items beyond the block's limit are left out and counted in the note.
 */
export function valuesRead(parts: MetricsBlock | null, datasets: Record<string, Dataset>, ids: readonly string[]): MetricsBlock | null {
  const scalars = ids.flatMap(id => { const d = datasets[id]; return d?.shape === "scalar" ? [d] : []; });
  if (!scalars.length) return parts;
  const items = scalars.map(d => {
    const count = d.unit === "count" && typeof d.value === "number" && Number.isSafeInteger(d.value) && d.value >= 0;
    const evidence = d.provenance.evidence ? EVIDENCE_LABEL[d.provenance.evidence] : null;
    const note = [count ? null : formatValue(d.value, d.unit, d.currency), evidence, d.provenance.partial ? "Nga të dhëna të paplota" : null, d.note]
      .filter(Boolean).join(" · ").slice(0, 400);
    return { label: d.label.slice(0, 200), value: count ? d.value as number : null, ...(note ? { note } : {}) };
  });
  const all = [...parts?.items ?? [], ...items];
  const shown = all.slice(0, MAX_METRICS), left = all.length - shown.length;
  const note = [READ_NOTE, parts?.note, left ? `${left} vlera të tjera të lexuara nuk u shfaqën.` : null].filter(Boolean).join(" ").slice(0, 400);
  return { type: "metrics", version: 1, title: READ_TITLE, items: shown, note };
}

const READ_TITLE = "Vlerat e lexuara", READ_NOTE = "Të lexuara para se përgjigjja të ndërpritej: të dhëna, jo përgjigje e plotë.";

/**
 * The Sources left out of a block, named in its note: their numbered labels (without link or class) as far as 400
 * characters hold, past that by number only. `rest` are the items after the first `room`, of `total` in all.
 * Null when even the numbers do not fit beside `base`.
 */
function omissionNote(base: string | undefined, rest: { label: string }[], room: number, total: number): string | null {
  const lead = [base, rest.length === 1 ? "Pa vend si burim më vete:" : "Pa vend si burime më vete:"].filter(Boolean).join(" ");
  const labels = rest.map(i => i.label);
  for (let n = labels.length; n >= 0; n--) {
    const listed = labels.slice(0, n), unlisted = rest.length - n;
    const tail = unlisted === 0 ? "" : n === 0 ? (rest.length === 1 ? ` burimi ${room + 1}.` : ` burimet ${room + 1}–${total}.`)
      : unlisted === 1 ? ` Edhe burimi ${total}.` : ` Edhe burimet ${room + n + 1}–${total}.`;
    const text = `${lead}${n ? ` ${listed.join("; ")}.` : ""}${tail}`;
    if (text.length <= 400) return text;
  }
  return null;
}

/**
 * P0-4 residual: the currency parts and the Sources as one metrics block, for a reply that would otherwise have more
 * blocks than are stored (MAX_BLOCKS) and lose its last one (the Sources) when the fold into the surface steps back.
 * Same items, labels, links and notes, in the same order (values first, then the numbered Sources the text's [n] refer
 * to); nothing is summed or relabelled. When both do not fit one block whole, every value stays and the Sources fill
 * the room left (none when the values fill all 8 items); every one left out is named in the note, by its label where
 * the note holds it, else by number. Null only when the values' own note leaves no room even for the numbers: the
 * caller then keeps the blocks as they were.
 */
/** Whether the currency parts and the Sources fit one metrics block whole (every item, both notes). */
export const fitsOneBlock = (parts: MetricsBlock, sources: MetricsBlock) =>
  parts.items.length + sources.items.length <= MAX_METRICS && [parts.note, sources.note].filter(Boolean).join(" ").length <= 400;

export function partsWithSources(parts: MetricsBlock, sources: MetricsBlock): MetricsBlock | null {
  const items = [...parts.items, ...sources.items];
  const note = [parts.note, sources.note].filter(Boolean).join(" ");
  const title = `${parts.title} · ${sources.title}`.slice(0, 200);
  if (items.length <= MAX_METRICS && note.length <= 400) return { type: "metrics", version: 1, title, items, ...(note ? { note } : {}) };
  // Both cannot fit one block whole: every value stays, the Sources fill the room left, and every one left out is named
  // in the note, so no [n] in the reply text points at nothing. Named is not kept: an omitted Source loses its link and
  // its class. The Sources yield before any value does (assistant_messages holds 4 blocks).
  // With the values filling every item (room 0), no Source is shown as an item: all are named in the note.
  const room = Math.max(0, MAX_METRICS - parts.items.length);
  const shown = sources.items.slice(0, room), rest = sources.items.slice(room);
  const omitted = (base: string | undefined) => omissionNote(base, rest, room, sources.items.length);
  // Everything fits but the two notes together do not: the Sources' own note yields.
  const fitting = (text?: string) => text === undefined || text.length <= 400 ? text ?? "" : null;
  const finalNote = rest.length === 0 ? fitting(parts.note) : omitted(note || undefined) ?? omitted(parts.note);
  if (finalNote === null) return null;
  return { type: "metrics", version: 1, title, items: [...parts.items, ...shown], ...(finalNote ? { note: finalNote } : {}) };
}

/**
 * P0-4: the same currency parts inside the answer's own surface instead of a block of their own, for a reply that would
 * otherwise have more blocks than are stored (MAX_BLOCKS) and lose its last one (the Sources). Same content: each part
 * of each reading the surface does not show, as its own dataset (value, currency, label, partial footer), under one
 * section headed by the block's title and note. Nothing is summed, rounded or relabelled; the model's components are
 * kept as they are, and the section is added after them.
 *
 * Returns null, and the caller keeps today's blocks, when it cannot hold everything the block would: a reading without
 * datasets or one whose datasets are not in this turn's offer, or a surface that would no longer validate.
 */
export function currencyPartsInSurface(turn: Pick<ReaderTurn, "readings" | "datasets">, surface: Surface, businessId: string): Surface | null {
  const bound = new Set(Object.keys(surface.data));
  const missing = turn.readings.filter(r => !r.ids.length || r.ids.some(id => !bound.has(id)));
  // A reading that is not complete keeps its block: its note says so, and a section heading here could not (review #2).
  if (!missing.length || missing.some(r => !r.ids.length || !r.complete)) return null;
  const ids = [...new Set(missing.flatMap(r => r.ids.filter(id => !bound.has(id))))];
  if (!ids.every(id => turn.datasets[id])) return null;
  const taken = new Set(surface.components.map(c => c.id));
  const fresh = (base: string) => { let k = base, n = 2; while (taken.has(k)) k = `${base}_${n++}`; taken.add(k); return k; };
  const metrics = ids.map(id => defaultComponent(fresh("currency_part"), id, turn.datasets[id]));
  const section = { id: fresh("currency_parts"), type: "section", heading: `${PARTS_TITLE} · ${PARTS_NOTE}`, children: metrics.map(c => c.id) } as Component;
  const root = surface.components.find(c => c.id === surface.root);
  // Added inside the root only when it is a vertical stack or a section, so the values sit below the answer as a block
  // would; a grid or a horizontal stack is wrapped instead, never given a new cell or column (review #3).
  const vertical = root?.type === "section" || (root?.type === "stack" && (root as { direction?: string }).direction !== "horizontal");
  const room = vertical && "children" in root! && root.children.length < LIMITS.children;
  const stack = room ? null : { id: fresh("answer"), type: "stack", direction: "vertical", children: [surface.root, section.id] } as Component;
  const components = surface.components.map(c => room && c.id === surface.root ? { ...c, children: [...(c as { children: string[] }).children, section.id] } as Component : c);
  const read = readSurface({ ...surface, root: stack?.id ?? surface.root, components: [...components, ...(stack ? [stack] : []), section, ...metrics],
    data: { ...surface.data, ...Object.fromEntries(ids.map(id => [id, turn.datasets[id]])) } }, businessId);
  return read.ok ? read.surface : null;
}
