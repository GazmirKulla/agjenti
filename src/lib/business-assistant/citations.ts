import type { MetricsBlock } from "./blocks";
import { MAX_METRICS } from "./blocks";
import type { EvidenceClass, ReaderTurn } from "./readers";

/** How each evidence class is named to the owner beside its source. Display labels only. */
const CLASS_LABEL: Record<EvidenceClass, string> = {
  verified: "Fakt i verifikuar", customer_declared: "Thënë nga klienti", ai_interpretation: "Interpretim i AI-së",
  recurring_observation: "Vëzhgim i përsëritur (AI)", hypothesis: "Hipotezë (AI)", measured_outcome: "Rezultat i matur", lesson: "Mësim (AI)",
};
/** A cite marker as the reader results give it (c1, c2 …): a format, like an id, never read for meaning. */
const MARKER = /\s?\[(c\d{1,3})\]/g;

/**
 * Turns the cite markers of a reply into numbered references to the records this turn's readers returned, and lists
 * those records in a Sources block (the metrics block's links: inside this business's panel, built by the server). A
 * marker no reader gave this turn is removed and counted: the reply never points at a record nobody read.
 */
export function applyCitations(message: string, turn: ReaderTurn): { message: string; block: MetricsBlock | null; cited: number; fabricated: number } {
  const known = new Map([...turn.citations.values()].map(c => [c.marker, c]));
  const order: string[] = [];
  let fabricated = 0;
  const text = message.replace(MARKER, (_match, marker: string) => {
    if (!known.has(marker)) { fabricated++; return ""; }
    if (!order.includes(marker)) order.push(marker);
    const n = order.indexOf(marker) + 1;
    return n <= MAX_METRICS ? ` [${n}]` : "";
  });
  const shown = order.slice(0, MAX_METRICS).map(marker => known.get(marker)!);
  const block: MetricsBlock | null = shown.length ? { type: "metrics", version: 1, title: "Burimet", items: shown.map((c, i) => ({
    label: `${i + 1}. ${c.citation.label}`.slice(0, 200), value: null, note: CLASS_LABEL[c.cls], href: c.citation.href })) } : null;
  return { message: text, block, cited: shown.length, fabricated };
}
