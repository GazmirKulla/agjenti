/**
 * Presentation datasets from what a Step 1a reader returned: the same server facts the planner reads as evidence,
 * shaped as protocol datasets so a composition can bind them. Nothing is computed beyond grouping and counting the
 * facts themselves; every label is written here from server fields (order numbers, dates, registry labels), never
 * from customer or AI text, as the readers' source labels are.
 *
 * Presentation only: a dataset authorizes nothing, and the readers stay the one source of the facts.
 */
import { albanianDate } from "@/lib/dates/albanian-date";
import { detectorLabels, isDetector } from "./attention-model";
import type { Dataset } from "@/lib/presentation/protocol";
import { LIMITS, TONES } from "@/lib/presentation/protocol";

/** The parts of a reader's output this needs (readers.ts ReaderOutput), kept structural so readers.ts imports nothing back. */
type Fact = { class: string; at: string | null; values?: Record<string, unknown>; cite?: { type: string; id: string; label: string } };
/** datasets: a reader that builds its own protocol datasets (analytics) hands them in by id; the others are built here from facts. */
type Output = { status: string; complete: boolean; facts: Fact[]; datasets?: Record<string, Dataset> };

/** timezone: the business's own, so the time it was read and every date in a label are shown in it, never in the server's. */
const provenance = (kind: string, businessId: string, partial: boolean, timezone?: string) =>
  ({ reader: `assistant.reader.${kind}`, businessId, generatedAt: new Date().toISOString(), partial, ...(timezone ? { timezone } : {}) });
const str = (v: unknown) => typeof v === "string" && v.trim() ? v.trim() : null;
const num = (v: unknown) => typeof v === "number" && Number.isFinite(v) ? v : null;
/** Who recorded an order change (order_changes.source), as the owner reads it. */
const CHANGE_BY: Record<string, string> = { owner: "Ndryshim nga ti", agent: "Ndryshim nga Agjenti", website: "Ndryshim nga faqja e biznesit" };
const PART_TONES = ["accent", "warning", "success", "muted", "danger"] as const satisfies readonly (typeof TONES)[number][];

function orderDatasets(out: Output, businessId: string, timezone?: string): Record<string, Dataset> {
  const main = out.facts[0];
  const v = main?.values ?? {};
  const number = num(v.number), id = main?.cite?.type === "order" ? main.cite.id : null;
  if (number === null || !id) return {};
  const key = `order${number}`, name = `Porosia #${number}`, p = provenance("order_detail", businessId, !out.complete, timezone);
  const data: Record<string, Dataset> = {};
  const items = Array.isArray(v.items) ? (v.items as { name?: unknown; quantity?: unknown }[]).slice(0, LIMITS.rows) : [];
  if (items.length) data[`${key}_items`] = { shape: "records", provenance: p, label: `${name} · artikujt`, entity: "order", total: items.length,
    fields: [{ key: "product", label: "Produkti", type: "text" }, { key: "quantity", label: "Sasia", type: "count" }],
    // Each row is a line of this order: the order is the record it links to.
    rows: items.map((item, i) => ({ handle: `r${i + 1}`, id, values: { product: str(item.name) ?? "Produkt", quantity: num(item.quantity) ?? 1 } })) };
  const total = num(v.total), currency = str(v.currency);
  if (total !== null && currency && /^[A-Z]{3}$/.test(currency))
    data[`${key}_total`] = { shape: "scalar", provenance: p, label: `${name} · totali`, unit: "money", currency, value: total };
  // The order's path: what happened, oldest first (created, each recorded change, the parcel's events), then where the
  // order is now. state: a step that says where the order is (created, the website's status, the parcel); a recorded
  // change does not. Dates are the business's days, not the server's.
  type Step = { at: string; label: string; state: boolean };
  const steps: Step[] = [];
  const dated = (label: string, at: string) => at ? `${label} · ${albanianDate(at, timezone)}` : label;
  const created = str(v.createdAt);
  if (created) steps.push({ at: created, label: dated("Krijuar", created), state: true });
  for (const f of out.facts.slice(1)) {
    const at = f.at ?? "";
    if (f.values?.change !== undefined) steps.push({ at, label: dated(CHANGE_BY[String(f.values.by)] ?? "Ndryshim i regjistruar", at), state: false });
    const event = str(f.values?.courierEvent);
    if (event) steps.push({ at, label: dated(`Korrieri: ${event.slice(0, 50)}`, at), state: true });
  }
  const website = v.websiteStatus as { label?: unknown; at?: unknown } | null | undefined;
  const websiteLabel = str(website?.label);
  if (websiteLabel) steps.push({ at: str(website?.at) ?? "", label: dated(`Në faqen e biznesit: ${websiteLabel.slice(0, 40)}`, str(website?.at) ?? ""), state: true });
  // By the moment itself (stored times differ in form: "…Z", "…+00:00", "… 10:00:00+00"); a step without a time keeps its place.
  const instant = (s: Step) => { const t = Date.parse(s.at); return Number.isNaN(t) ? Number.POSITIVE_INFINITY : t; };
  const chronological = steps.map((s, i) => ({ s, i })).sort((a, b) => instant(a.s) - instant(b.s) || a.i - b.i).map(x => x.s);
  // "Now" is the latest step that says where the order is. It is shown last, as the current state; every other step
  // (changes recorded before or after it included) is history in the order it happened, so a done step never
  // follows the current one.
  const at = chronological.map(s => s.state).lastIndexOf(true);
  const current = chronological[at < 0 ? chronological.length - 1 : at];
  const ordered = current ? [...chronological.filter(s => s !== current).slice(-(LIMITS.steps - 1)), current] : [];
  if (ordered.length > 1) data[`${key}_timeline`] = { shape: "steps", provenance: p, label: `${name} · rruga deri tani`,
    steps: ordered.map((s, i) => ({ key: `s${i + 1}`, label: s.label.slice(0, 80), state: i === ordered.length - 1 ? "current" : "done" })) };
  return data;
}

function followUpDatasets(out: Output, businessId: string, timezone?: string): Record<string, Dataset> {
  // Grouped by the item's kind; a detector is named by its registry label, any other kind by its source label (both server text).
  const counts = new Map<string, number>();
  for (const f of out.facts) {
    if (f.cite?.type !== "follow_up") continue;
    const kind = String(f.values?.kind ?? "");
    const label = isDetector(kind) ? detectorLabels[kind] : f.cite.label;
    counts.set(label, (counts.get(label) ?? 0) + 1);
  }
  if (!counts.size) return {};
  const parts = [...counts].sort((a, b) => b[1] - a[1]).slice(0, LIMITS.parts)
    .map(([label, value], i) => ({ key: `k${i + 1}`, label: label.slice(0, 60), tone: PART_TONES[i % PART_TONES.length], value }));
  return { follow_ups: { shape: "distribution", provenance: provenance("follow_up", businessId, !out.complete, timezone), label: "Punët për t’u ndjekur sipas llojit", parts } };
}

function discoveryDatasets(out: Output, businessId: string, timezone?: string): Record<string, Dataset> {
  const data: Record<string, Dataset> = {};
  const findings = out.facts.filter(f => f.cite?.type === "finding" && f.values?.support).slice(0, 2);
  findings.forEach((f, i) => {
    const s = f.values!.support as { customers?: unknown; ofCustomers?: unknown; contradicting?: unknown };
    const supports = num(s.customers) ?? 0, contradicting = num(s.contradicting) ?? 0, of = num(s.ofCustomers) ?? 0;
    const rest = Math.max(0, of - supports - contradicting);
    if (!of) return;
    data[`finding${i + 1}_support`] = { shape: "distribution", provenance: provenance("discovery", businessId, !out.complete, timezone),
      label: `${f.cite!.label} · klientët e lexuar`,
      parts: ([{ key: "supports", label: "E mbështesin", tone: "success", value: supports }, { key: "contradicts", label: "E kundërshtojnë", tone: "danger", value: contradicting },
        { key: "other", label: "Të tjerë", tone: "muted", value: rest }] as const).map(part => ({ ...part })).filter(part => part.value > 0) };
  });
  return data;
}

const BUILDERS: Record<string, (out: Output, businessId: string, timezone?: string) => Record<string, Dataset>> = {
  order_detail: orderDatasets, follow_up: followUpDatasets, discovery: discoveryDatasets,
};

/** Adds what a read reader returned to the turn's presentation offer, at most LIMITS.datasets in all. Never throws.
 * The datasets of one analytics reading are the parts of one result (one per currency): they enter the offer together
 * or not at all, and each records the others in `parts`, so a composition that shows one part cannot leave the rest
 * out unnoticed (presentation/composition.ts completeParts). */
export function collectDatasets(kind: string, out: Output, businessId: string, offer: Record<string, Dataset>,
  /** Phase 3: the reader's checked arguments by dataset id, for a reader whose query can be read again (analytics). */
  queries?: { args: unknown; into: Record<string, { kind: string; args: Record<string, unknown> }> },
  turn: { timezone?: string; parts?: Record<string, string[]> } = {}) {
  if (out.status !== "read" || !(out.datasets || BUILDERS[kind])) return;
  try {
    const built = Object.entries(out.datasets ?? BUILDERS[kind](out, businessId, turn.timezone));
    const fresh = built.filter(([key]) => !(key in offer));
    const together = kind === "analytics" && built.length > 1;
    if (together && Object.keys(offer).length + fresh.length > LIMITS.datasets) return; // a part alone would misstate the result; the evidence stays
    for (const [key, dataset] of fresh)
      if (Object.keys(offer).length < LIMITS.datasets) {
        offer[key] = dataset;
        if (queries && out.datasets && kind === "analytics" && queries.args && typeof queries.args === "object")
          queries.into[key] = { kind, args: queries.args as Record<string, unknown> };
      }
    if (together && turn.parts) for (const [key] of built) turn.parts[key] = built.map(([k]) => k).filter(k => k !== key);
  } catch { /* a dataset that cannot be built is left out; the evidence stays */ }
}

/** What the model reads about the offer: ids, shapes, labels and the keys it may bind; values are in the evidence. */
export function describeOffer(offer: Record<string, Dataset>, adjustable: ReadonlySet<string> = new Set(), parts: Record<string, string[]> = {}) {
  return Object.entries(offer).map(([id, d]) => ({ id, shape: d.shape, label: d.label, ...(adjustable.has(id) ? { adjustable: true } : {}),
    // The same result in another currency: shown together (the server adds a part left out).
    ...("currency" in d && d.currency ? { currency: d.currency } : {}),
    ...(parts[id]?.length ? { partsWith: parts[id] } : {}),
    ...(d.shape === "records" ? { entity: d.entity, fields: d.fields.map(f => f.key), rows: d.rows.map(r => r.handle),
      ...(d.fields.some(f => f.type === "image") ? { photos: true } : {}), ...(d.groups?.length ? { sections: d.groups.map(g => g.label) } : {}) } : {}),
    ...(d.shape === "distribution" && d.split ? { split: d.split } : {}),
    ...(d.provenance.evidence && d.provenance.evidence !== "verified" ? { evidence: d.provenance.evidence } : {}),
    ...(d.shape === "checklist" ? { items: d.items.length } : {}),
    ...(d.shape === "graph" && d.origin ? { origin: d.origin } : {}),
    ...(d.shape === "scalar" ? { hasPrevious: d.previous !== undefined && d.previous !== null } : {}),
    ...(d.shape === "series" ? { categories: d.categories.length } : {}),
    ...(d.shape === "steps" ? { steps: d.steps.length } : {}),
    ...(d.provenance.partial ? { partial: true } : {}) }));
}
