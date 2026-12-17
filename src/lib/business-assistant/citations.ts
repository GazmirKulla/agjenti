import type { MetricsBlock } from "./blocks";
import { MAX_METRICS } from "./blocks";
import type { EvidenceClass, ReaderTurn } from "./readers";
import { formatValue } from "@/lib/presentation/format";

/** How each evidence class is named to the owner beside its source. Display labels only. */
const CLASS_LABEL: Record<EvidenceClass, string> = {
  verified: "Fakt i verifikuar", customer_declared: "Thënë nga klienti", ai_interpretation: "Interpretim i AI-së",
  recurring_observation: "Vëzhgim i përsëritur (AI)", hypothesis: "Hipotezë (AI)", measured_outcome: "Rezultat i matur", lesson: "Mësim (AI)",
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

export function applyCitations(message: string, turn: ReaderTurn, shown: string[] = []):
  { message: string; shown: string[]; block: MetricsBlock | null; cited: number; fabricated: number; quoted: number } {
  const known = new Map([...turn.citations.values()].map(c => [c.marker, c]));
  const order: string[] = [];
  let fabricated = 0, quoted = 0;
  const reference = (marker: string) => {
    if (!order.includes(marker)) order.push(marker);
    const n = order.indexOf(marker) + 1;
    return n <= MAX_METRICS ? ` [${n}]` : "";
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

  const item = (c: { citation: { label: string; href: string }; cls: EvidenceClass }, i: number) => ({ label: `${i + 1}. ${c.citation.label}`.slice(0, 200), value: null, note: CLASS_LABEL[c.cls], href: c.citation.href });
  if (order.length) {
    const listed = order.slice(0, MAX_METRICS).map(marker => known.get(marker)!);
    return { message: text, shown: resolvedShown, block: { type: "metrics", version: 1, title: "Burimet", items: listed.map(item) }, cited: listed.length, fabricated, quoted };
  }
  const read = [...turn.citations.values()].slice(0, MAX_METRICS);
  return { message: text, shown: resolvedShown, block: read.length ? { type: "metrics", version: 1, title: "Burimet e lexuara", note: "Të lexuara për këtë përgjigje, jo të lidhura me fjali të veçanta.", items: read.map(item) } : null,
    cited: 0, fabricated, quoted };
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
  return { block: { type: "metrics", version: 1, title: "Vlerat sipas monedhës", items,
    note: `Monedhat mbahen veç dhe nuk mblidhen.${missing.some(r => !r.complete) ? " Të dhëna të paplota: shih shënimet e përgjigjes." : ""}` }, listed };
}
