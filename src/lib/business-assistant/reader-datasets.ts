/**
 * Presentation datasets from what a Step 1a reader returned: the same server facts the planner reads as evidence,
 * shaped as protocol datasets so a composition can bind them. Nothing is computed beyond grouping and counting the
 * facts themselves; every label is written here from server fields (order numbers, dates, registry labels), never
 * from customer or AI text, as the readers' source labels are.
 *
 * Presentation only: a dataset authorizes nothing, and the readers stay the one source of the facts.
 */
import { albanianDate } from "@/lib/dates/albanian-date";
import { formatMoment } from "@/lib/presentation/format";
import { detectorLabels, isDetector } from "./attention-model";
import type { Dataset, DatasetOf } from "@/lib/presentation/protocol";
import { Dataset as DatasetSchema, LIMITS, TONES } from "@/lib/presentation/protocol";
import { ORDER_STATUSES } from "@/lib/orders/status";
import { productImage } from "@/lib/products/photo-link";
import { customerPriceText, priceMode } from "@/lib/products/pricing";

/** The parts of a reader's output this needs (readers.ts ReaderOutput), kept structural so readers.ts imports nothing back. */
type Fact = { class: string; standing?: string; at: string | null; text?: string; values?: Record<string, unknown>; cite?: { type: string; id: string; label: string } };
/** datasets: a reader that builds its own protocol datasets (analytics) hands them in by id; the others are built here from facts. */
type Output = { status: string; complete: boolean; facts: Fact[]; datasets?: Record<string, Dataset>; media?: { image?: string } };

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

/** Findings offered as cards, in the reader's order (safety first, then still observed, then newest); within LIMITS.datasets. */
const FINDINGS_OFFERED = 4;
/** A dataset label (≤ 200): the finding's kind and date as the reader cites it, then what was found, then what the number
 * counts. A statement that does not fit ends with "…", so a shortened one is never read as the whole finding; what the
 * number counts is never cut, so a lower bound always says so next to its value. */
function findingLabel(f: Output["facts"][number], counts: string) {
  const statement = str(f.text);
  const head = statement ? `${f.cite!.label}: ${statement}` : f.cite!.label;
  const room = 200 - counts.length;
  return `${head.length <= room ? head : `${head.slice(0, room - 1).trimEnd()}…`}${counts}`;
}

/**
 * Each offered finding's support as one count (scalar), never as a split of the customers read. A split cannot be drawn
 * faithfully from what is stored: supporters are identified customers (a lower bound when a quote has no identified
 * customer or the evidence is at its cap, customer-count.ts); the customers read in that window count every unidentified
 * writer as one; and what contradicts a finding is counted in quotes, not customers. Subtracting them would place
 * uncertain supporters among "others" and mix units. So the value is the supporters, labelled "të paktën" when it is a
 * lower bound, and the note gives the window's customers and the contradicting quotes, each in its own unit. Safe to
 * show before the answer: the dataset carries its own bound, evidence class and staleness.
 */
function discoveryDatasets(out: Output, businessId: string, timezone?: string): Record<string, Dataset> {
  const data: Record<string, Dataset> = {};
  const findings = out.facts.filter(f => f.cite?.type === "finding" && f.values?.support).slice(0, FINDINGS_OFFERED);
  findings.forEach(f => {
    const s = f.values!.support as { customers?: unknown; exact?: unknown; ofCustomers?: unknown; contradictingQuotes?: unknown };
    const supports = num(s.customers);
    if (supports === null) return;
    const exact = s.exact === true, of = num(s.ofCustomers), against = num(s.contradictingQuotes) ?? 0;
    const window = of ? `Klientë që shkruan në atë lexim: ${of}.` : null, contra = against ? `Citime kundër: ${against}.` : null,
      bound = exact ? null : "Disa citime nuk kanë klient të identifikuar, ndaj mund të jenë më shumë.",
      stale = f.standing === "stale" ? "Nuk u pa në leximin e fundit." : null;
    const whole = [window, contra, bound, stale].filter(Boolean).join(" ");
    // S7: when all of it does not fit the protocol's 160, by importance (whether it still stands, whether the count is a
    // lower bound, what contradicts it, then the window's customers), whole sentences only: one left out, never cut.
    const note = whole.length <= 160 ? whole : wholeSentences([stale, bound, contra, window], 160);
    // Who supports a finding is the discovery run's reading of the conversations: AI interpretation, never a verified record.
    // Keyed by the finding's own id (S2), never its place in this read: another read (another filter) cannot shadow it.
    data[findingSupportId(f.cite!.id)] = { shape: "scalar", provenance: { ...provenance("discovery", businessId, !out.complete || !exact, timezone), evidence: "ai_interpretation" },
      label: findingLabel(f, exact ? " · klientë që e mbështesin" : " · klientë që e mbështesin, të paktën"), unit: "count", value: supports,
      ...(note ? { note } : {}) };
  });
  return data;
}

/** The sentences, in the order given, that fit whole within max characters (joined by a space); the rest are left out. */
function wholeSentences(sentences: (string | null)[], max: number) {
  let note = "";
  for (const sentence of sentences) {
    if (!sentence) continue;
    const next = note ? `${note} ${sentence}` : sentence;
    if (next.length <= max) note = next;
  }
  return note;
}

/** A finding's support dataset id (S2): from the finding's own id, so it is the same in every read and attempt. */
export const findingSupportId = (findingId: string) => `finding_${idKey(findingId)}_support`;
/** The same finding's longer id, used only when its short id is held by another finding (a hash collision). */
const findingSupportLongId = (findingId: string) => `finding_${idKey(findingId)}${idKey(`${findingId}#2`)}_support`;

/** A stable key part from any record id (FNV-1a, 8 hex): the same id always gives the same key, and no text of the record. */
function idKey(id: string) {
  let h = 0x811c9dc5;
  for (let i = 0; i < id.length; i++) h = Math.imul(h ^ id.charCodeAt(i), 0x01000193);
  return (h >>> 0).toString(16).padStart(8, "0");
}

/**
 * The id a dataset enters the offer under (S2). A dataset's logical identity is the entity it describes (an order's
 * number, a finding's or a product's id, an analytics query), carried by its key; a reading is one read of it. The same
 * reading again (equal but for when it was generated) keeps the key and adds nothing; a reading of the same entity that
 * differs (the record changed, a cut read then a whole one) is a new reading of it, `<key>_r2`, `_r3`, …, so it is never
 * shown as the earlier one and never shadowed by it. `entity` is the entity's own identity when the key is a hash of it
 * (a finding): a key held by another entity (a hash collision) is never taken for a reading of this one; the entity
 * gets its longer key instead (`alternate`), or is left out (its evidence stays). Null: already offered as this
 * reading, or no id is free.
 * Any new hashed key (another reader building keys from a hash) must pass `entity` too: without it, a collision
 * falls through to a reading version (_r2) of the other entity.
 */
export function readingId(key: string, dataset: Dataset, offer: Record<string, Dataset>,
  identity: { entity?: string; entities?: Record<string, string>; alternate?: string; reading?: { of?: string; previous?: string } } = {}): string | null {
  const same = (held: Dataset | undefined) => held !== undefined
    && JSON.stringify({ ...held, provenance: { ...held.provenance, generatedAt: null } }) === JSON.stringify({ ...dataset, provenance: { ...dataset.provenance, generatedAt: null } });
  const { entity, entities } = identity;
  // A key held by another entity: not a reading of this one.
  if (entity !== undefined && entities && key in entities && entities[key] !== entity)
    return identity.alternate && identity.alternate !== key ? readingId(identity.alternate, dataset, offer, { entity, entities, reading: identity.reading }) : null;
  if (!(key in offer)) return key;
  // Bounded: an offer never holds more than LIMITS.datasets, so no more readings of one key can be needed. The suffix is
  // kept whole and the key shortened instead, so a long key (workflow_…, up to 48) never truncates back to a held id.
  // Compared with the latest reading only: a record that changes back (A, B, then A again) is a third reading, never the
  // first one again, so the latest reading is always the record as last read.
  let latest = key;
  for (let n = 2; n <= LIMITS.datasets + 1; n++) {
    const suffix = `_r${n}`;
    const id = `${key.slice(0, 48 - suffix.length)}${suffix}`;
    if (id in offer) { latest = id; continue; }
    if (same(offer[latest])) return null;
    if (identity.reading) { identity.reading.of = key; identity.reading.previous = latest; }
    return id;
  }
  return null;
}

/** A stable key part from a record id: its first 8 hex digits. */
const short = (id: string) => id.replace(/[^0-9a-f]/gi, "").slice(0, 8).toLowerCase() || "x";
/** Coverage as a label suffix: the reader's own date, so an incomplete count is never read as complete. */
const coverageNote = (values: Record<string, unknown> | undefined) => {
  const c = values?.coverage as { recordsFrom?: unknown; current?: unknown } | undefined;
  return c && c.current !== "complete" && typeof c.recordsFrom === "string" ? ` (regjistrohet nga ${albanianDate(c.recordsFrom)})` : "";
};
const AI = " (interpretim i AI)";
const countTotal = (values: Record<string, unknown> | undefined) => typeof values?.total === "number" ? values.total : null;

function productDetailDatasets(out: Output, businessId: string, timezone?: string): Record<string, Dataset> {
  const main = out.facts[0], id = main?.cite?.type === "product" ? main.cite.id : null;
  if (!id) return {};
  const v = main.values ?? {}, key = `product_${short(id)}`, name = str(v.product) ?? "Produkt";
  const p = (partial: boolean) => provenance("product_detail", businessId, partial, timezone);
  // The product as an entity: its own record, read for this business (linked to its page), its own photo when it has one.
  const image = out.media?.image ?? null;
  const data: Record<string, Dataset> = {
    [key]: { shape: "records", provenance: p(false), label: name, entity: "product", total: 1, linked: true,
      fields: [...(image ? [{ key: "image", label: "Foto", type: "image" as const }] : []), { key: "name", label: "Produkti", type: "text", role: "title" },
        { key: "status", label: "Statusi", type: "text", role: "status" }, { key: "price", label: "Çmimi", type: "text", align: "end" },
        { key: "availability", label: "Disponueshmëria", type: "text" }, { key: "stock", label: "Stoku", type: "text" }],
      rows: [{ handle: "r1", id, values: { ...(image ? { image } : {}), name, price: str(v.price), status: str(v.status), availability: str(v.availability), stock: str(v.stock) } }] },
  };
  const metric = (name: string) => out.facts.find(f => f.values?.productMetric === name)?.values;
  const ordered = metric("ordered");
  if (ordered) data[`${key}_units`] = { shape: "scalar", provenance: p(ordered.coverage !== undefined), label: `${name} · njësi të porositura, 30 ditët e fundit${coverageNote(ordered)}`.slice(0, 200),
    unit: "count", value: countTotal(ordered) };
  // The interest classes count distinct customers each; one customer can be in all three, so they are overlapping
  // parts with no total. A class whose count is unknown is left out and the reading marked partial, never a zero.
  const classes = [["presented", "Agjenti ia paraqiti"], ["referenced", "E tregoi vetë klienti"], ["requested", `Nisi ta porosisë${AI}`]] as const;
  const read = classes.map(([c, label]) => ({ c, label, m: metric(c) })).filter(x => x.m);
  const parts = read.flatMap(({ c, label, m }) => { const n = countTotal(m); return n === null ? [] : [{ key: c, label, tone: "accent" as const, value: n }]; });
  const first = read[0]?.m;
  if (parts.length) data[`${key}_interest`] = { shape: "distribution", split: "overlapping",
    provenance: p(parts.length < read.length || read.some(x => x.m?.coverage !== undefined)),
    label: `${name} · klientë sipas evidencës, 30 ditët e fundit${coverageNote(first)}`.slice(0, 200), parts,
    note: "Një klient mund të jetë në disa klasa. Nuk tregon shitje të humbura apo shkak." };
  return data;
}

const DECLARED: Record<string, string> = { name: "Emri", phone: "Telefoni", email: "Email-i", city: "Qyteti", address: "Adresa" };
const CHANNELS: Record<string, string> = { instagram: "Instagram", whatsapp: "WhatsApp", panel: "Paneli" };
const isoOrNull = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null;
/**
 * One customer as one entity card: the record on top (verified), what the customer gave (declared: which fields,
 * never the values) and the agent's latest reading (AI interpretation) in their own sections, the value of the
 * orders placed as one measure in every currency it has (never added). No link: the dashboard has no page for one
 * customer. Contact values, phone and address never enter.
 */
function customerDetailDatasets(out: Output, businessId: string, timezone?: string): Record<string, Dataset> {
  const main = out.facts[0], id = main?.cite?.type === "customer" ? main.cite.id : null;
  if (!id) return {};
  const v = main.values ?? {}, key = `customer_${short(id)}`, name = str(v.customer) ?? "Klient";
  const orders = out.facts.find(f => f.values?.customerMetric === "orders")?.values;
  const totals = (Array.isArray(orders?.total) ? orders.total as { currency: string | null; value: number | null; records?: number }[] : [])
    .filter(t => t.currency && /^[A-Z]{3}$/.test(t.currency));
  const gaps = (orders?.gaps ?? {}) as Record<string, number>;
  const placed = orders ? totals.reduce((sum, t) => sum + (t.records ?? 0), 0) + (gaps.ordersWithoutValue ?? 0) : null;
  const channels = Array.isArray(v.channels) ? (v.channels as string[]).map(c => CHANNELS[c] ?? c).join(", ") : null;
  const declared = out.facts.find(f => f.class === "customer_declared")?.values?.declaredFields;
  const fields: DatasetOf<"records">["fields"] = [{ key: "name", label: "Klienti", type: "text", role: "title" }, { key: "channel", label: "Kanali", type: "text", role: "subtitle" },
    { key: "orders", label: "Porosi të bëra, 12 muajt e fundit", type: "count" },
    ...totals.slice(0, 4).map(t => ({ key: `value_${t.currency!.toLowerCase()}`, label: "Vlera e porosive të bëra, 12 muajt", type: "money" as const, currency: t.currency!, measure: "order_value" })),
    { key: "last", label: "Aktiviteti i fundit", type: "date" }, { key: "since", label: "Klient që nga", type: "date" }];
  const values: Record<string, string | number | null> = { name, channel: channels || null, orders: placed, last: isoOrNull(v.lastActivity), since: isoOrNull(main.at) };
  for (const t of totals.slice(0, 4)) values[`value_${t.currency!.toLowerCase()}`] = t.value;
  const groups: { key: string; label: string }[] = [];
  if (Array.isArray(declared) && declared.length) {
    groups.push({ key: "declared", label: "Çfarë dha vetë klienti" });
    fields.push({ key: "declared", label: "Fushat e dhëna", type: "text", evidence: "declared", group: "declared" });
    values.declared = (declared as string[]).map(f => DECLARED[f] ?? f).join(", ").slice(0, 300);
  }
  return { [key]: { shape: "records", provenance: provenance("customer_detail", businessId, !out.complete, timezone), label: name, entity: "customer", total: 1,
    fields, rows: [{ handle: "r1", id, values }], ...(groups.length ? { groups } : {}),
    ...(orders ? {} : { note: "Porositë e këtij klienti nuk u lexuan: numri dhe vlera nuk dihen (jo zero)." }) } };
}

const GRAPH_KINDS = ["start", "step", "condition", "confirm", "handoff", "end"] as const;
/** The business's own published process (published) or the one the server builds from its settings (system). */
function workflowDatasets(out: Output, businessId: string, timezone?: string): Record<string, Dataset> {
  const data: Record<string, Dataset> = {};
  for (const f of out.facts) {
    const v = f.values ?? {}, graph = v.graph as { nodes?: { key: string; label: string; kind: string }[]; edges?: { from: string; to: string; label?: string }[] } | undefined;
    const flow = str(v.flow);
    if (!flow || !graph?.nodes?.length) continue;
    const key = `workflow_${flow.toLowerCase().replace(/[^a-z0-9_]/g, "_")}`.slice(0, 48);
    data[key] = { shape: "graph", provenance: provenance("workflow", businessId, v.cut === true, timezone), label: `Procesi: ${str(v.label) ?? flow}`.slice(0, 200),
      origin: v.source === "own" ? "published" : "system",
      nodes: graph.nodes.map(n => ({ key: n.key, label: n.label.slice(0, 80), kind: (GRAPH_KINDS as readonly string[]).includes(n.kind) ? n.kind as (typeof GRAPH_KINDS)[number] : "step" })),
      edges: (graph.edges ?? []).map(e => ({ from: e.from, to: e.to, ...(e.label ? { label: e.label.slice(0, 40) } : {}) })) };
  }
  return data;
}

/**
 * What the automatic process can do now, as a checklist over the server's own capabilities: done when the server
 * reads it as ready, pending with what it still needs, unknown when its state was not read (never a failure).
 * Suggestions never come from here; the progress is over these items only.
 */
function readinessDatasets(out: Output, businessId: string, timezone?: string): Record<string, Dataset> {
  const items = out.facts.filter(f => f.cite?.type === "readiness").slice(0, LIMITS.checklist).map(f => {
    const v = f.values ?? {}, detail = str(v.detail);
    return { key: String(v.capability ?? "x").toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 48), label: (str(v.label) ?? "Aftësi").slice(0, 120),
      state: v.ready === true ? "done" as const : v.ready === false ? "pending" as const : "unknown" as const,
      ...(detail && v.ready !== true ? { note: detail.slice(0, 160) } : {}) };
  });
  return items.length ? { readiness: { shape: "checklist", provenance: provenance("readiness", businessId, !out.complete, timezone), label: "Çfarë mund të bëjë Agjenti tani", items } } : {};
}

const BUILDERS: Record<string, (out: Output, businessId: string, timezone?: string) => Record<string, Dataset>> = {
  order_detail: orderDatasets, follow_up: followUpDatasets, discovery: discoveryDatasets,
  product_detail: productDetailDatasets, customer_detail: customerDetailDatasets, workflow: workflowDatasets, readiness: readinessDatasets,
};

/** Adds what a read reader returned to the turn's presentation offer, at most LIMITS.datasets in all. Never throws.
 * The datasets of one analytics reading are the parts of one result (one per currency): they enter the offer together
 * or not at all, and each records the others in `parts`, so a composition that shows one part cannot leave the rest
 * out unnoticed (presentation/composition.ts completeParts). */
export function collectDatasets(kind: string, out: Output, businessId: string, offer: Record<string, Dataset>,
  /** Phase 3: the reader's checked arguments by dataset id, for a reader whose query can be read again (analytics). */
  queries?: { args: unknown; into: Record<string, { kind: string; args: Record<string, unknown> }> },
  turn: { timezone?: string; parts?: Record<string, string[]>; entities?: Record<string, string>; versions?: Record<string, string>; superseded?: string[] } = {}) {
  if (out.status !== "read" || !(out.datasets || BUILDERS[kind])) return;
  try {
    // A dataset the protocol cannot hold is left out (the evidence stays); the readers' own are already parsed.
    const built = Object.entries(out.datasets ?? BUILDERS[kind](out, businessId, turn.timezone)).filter(([, d]) => DatasetSchema.safeParse(d).success);
    // A finding's key is a hash of its id: the id itself is its identity (a collision is another entity, not a reading).
    const findingOf = new Map(kind === "discovery" ? out.facts.flatMap(f => f.cite?.type === "finding" ? [[findingSupportId(f.cite.id), f.cite.id] as const] : []) : []);
    // Analytics ids are already the query's own hash, and a result's parts enter together: first holder kept, as before.
    const fresh = kind === "analytics" ? built.filter(([key]) => !(key in offer))
      : built.flatMap(([key, dataset]) => {
        const entity = findingOf.get(key);
        const reading: { of?: string; previous?: string } = {};
        const id = readingId(key, dataset, offer, { reading, ...(entity ? { entity, entities: turn.entities, alternate: findingSupportLongId(entity) } : {}) });
        return id ? [[id, dataset, entity, reading] as const] : [];
      });
    // The record a reading is about, as its citation key (type:id): a finding's own; for a reader of one record, that
    // record (its own fact comes first, before what it links to, such as an order's conversation); else the one record a
    // read cites. Null otherwise: the reading is still labelled earlier, but no fact's standing is changed.
    const cites = [...new Set(out.facts.flatMap(f => f.cite ? [`${f.cite.type}:${f.cite.id}`] : []))];
    const findingCite = new Map(out.facts.flatMap(f => f.cite?.type === "finding" ? [[f.cite.id, `${f.cite.type}:${f.cite.id}`] as const] : []));
    const citeOf = (entity?: string) => entity ? findingCite.get(entity) ?? null : RECORD_READERS.has(kind) || cites.length === 1 ? cites[0] ?? null : null;
    const together = kind === "analytics" && built.length > 1;
    if (together && Object.keys(offer).length + fresh.length > LIMITS.datasets) return; // a part alone would misstate the result; the evidence stays
    for (const [key, dataset, entity, reading] of fresh as (readonly [string, Dataset, string?, { of?: string; previous?: string }?])[])
      if (Object.keys(offer).length < LIMITS.datasets) {
        offer[key] = dataset;
        // A later reading of a changed record: the one it replaces is labelled as an earlier reading, with when it was
        // read, wherever it is shown (a component bound to it, the supplementary section, the text form, the offer), and
        // the record's earlier facts are marked superseded by the caller. The later reading is not assumed to be more
        // complete: each reading keeps its own partial flag.
        if (reading?.of && reading.previous && reading.previous in offer) {
          if (turn.versions) turn.versions[key] = reading.of;
          offer[reading.previous] = earlierReading(offer[reading.previous], turn.timezone);
          const cite = citeOf(entity);
          if (cite && turn.superseded && !turn.superseded.includes(cite)) turn.superseded.push(cite);
        }
        if (entity && turn.entities) for (const id of [key, key.replace(/_r\d+$/, "")]) turn.entities[id] ??= entity;
        if (queries && out.datasets && kind === "analytics" && queries.args && typeof queries.args === "object")
          queries.into[key] = { kind, args: queries.args as Record<string, unknown> };
      }
    if (together && turn.parts) for (const [key] of built) turn.parts[key] = built.map(([k]) => k).filter(k => k !== key);
  } catch { /* a dataset that cannot be built is left out; the evidence stays */ }
}

/** Readers of one record (by its id): every dataset of a read describes that record. */
const RECORD_READERS = new Set(["order_detail", "product_detail", "customer_detail"]);

/** The server's own label of a reading a later one replaced: "Lexim i mëparshëm (<when read>) · <label>". */
export const EARLIER_READING = "Lexim i mëparshëm";
function earlierReading(d: Dataset, timezone?: string): Dataset {
  if (d.label.startsWith(EARLIER_READING)) return d;
  const at = d.provenance.generatedAt ? ` (${formatMoment(d.provenance.generatedAt, d.provenance.timezone ?? timezone)})` : "";
  return { ...d, label: `${EARLIER_READING}${at} · ${d.label}`.slice(0, 200) } as Dataset;
}

/** What the model reads about the offer: ids, shapes, labels and the keys it may bind; values are in the evidence. */
export function describeOffer(offer: Record<string, Dataset>, adjustable: ReadonlySet<string> = new Set(), parts: Record<string, string[]> = {},
  /** S2: a later reading's id → the id of the first reading of the same entity (collectDatasets). */
  versions: Record<string, string> = {}) {
  // The readings of one entity in the order read: the first id, then each later one. Only the last is current.
  const readingsOf = new Map<string, string[]>();
  for (const [id, of] of Object.entries(versions)) if (id in offer && of in offer) readingsOf.set(of, [...readingsOf.get(of) ?? [of], id]);
  const current = new Map([...readingsOf.values()].flatMap(ids => ids.slice(0, -1).map(old => [old, ids.at(-1)!] as const)));
  return Object.entries(offer).map(([id, d]) => ({ id, shape: d.shape, label: d.label, ...(adjustable.has(id) ? { adjustable: true } : {}),
    // A record read more than once and changed: which reading this is, and the later reading that replaces it.
    ...(versions[id] && versions[id] in offer ? { reading: (readingsOf.get(versions[id]) ?? []).indexOf(id) + 1 } : {}),
    ...(current.has(id) ? { supersededBy: current.get(id) } : {}),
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
    // A calculation the owner can change (calculator component): which inputs are theirs, and whether it can become a change.
    ...(d.shape === "calculation" ? { calculator: d.calculator, editable: d.inputs.filter(i => i.editable).map(i => i.key), ...(d.action ? { canApply: true } : {}) } : {}),
    ...(d.shape === "form" ? { operation: d.operation } : {}),
    ...(d.provenance.partial ? { partial: true } : {}) }));
}

type SearchRow = Record<string, unknown>;
const uuidOf = (v: unknown) => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v) ? v : null;
/** One money field when every row shares a currency; otherwise the amount with its currency as text (never added). */
function moneyField(rows: SearchRow[], amount: string, currency: string, label: string) {
  const currencies = new Set(rows.filter(r => num(r[amount]) !== null).map(r => str(r[currency])));
  const one = currencies.size === 1 ? [...currencies][0] : null;
  return one && /^[A-Z]{3}$/.test(one)
    ? { field: { key: "amount", label, type: "money" as const, currency: one }, value: (r: SearchRow) => num(r[amount]) }
    : { field: { key: "amount", label, type: "text" as const, align: "end" as const }, value: (r: SearchRow) => num(r[amount]) === null ? null : `${num(r[amount])} ${str(r[currency]) ?? ""}`.trim() };
}

/**
 * Phase 4: an operational search's rows (Step 1a `search`: product, customer, order) as an entity collection the
 * presentation may bind. Only what the search read for this business, newest first as it read them; a customer is
 * shown by name or username (never a phone). A grouped product result is not a collection and is left out.
 */
export function searchDatasets(searched: { kind?: unknown; rows?: unknown; total?: unknown; matchedCount?: unknown; groups?: unknown; partial?: unknown; more?: unknown },
  businessId: string, timezone?: string): Record<string, Dataset> {
  const kind = searched.kind;
  if ((kind !== "product" && kind !== "customer" && kind !== "order") || !Array.isArray(searched.rows) || searched.groups) return {};
  const rows = (searched.rows as SearchRow[]).filter(r => uuidOf(r.id)).slice(0, LIMITS.rows);
  if (!rows.length) return {};
  const total = num(searched.total) ?? num(searched.matchedCount);
  const partial = Boolean(searched.partial || searched.more) || (total !== null && total > rows.length);
  const p = provenance(`search.${kind}`, businessId, partial, timezone);
  // The count shown against the total is the component's own (records total), never repeated in the label.
  let dataset: unknown;
  // Rows are this business's own records, read under its access: products and orders link to their pages (a fixed
  // route per entity); a customer has no page of its own. Dates go as the instant, shown in the business's zone.
  const at = (v: unknown) => typeof v === "string" && !Number.isNaN(Date.parse(v)) ? v : null;
  if (kind === "product") {
    // A price that is not one number (a range, "from", per unit) is shown as it is, never as its lowest amount.
    const one = rows.every(r => num(r.price_amount) === null || priceMode(r.price_mode) === "fixed" && !str(r.price_unit));
    const price = one ? moneyField(rows, "price_amount", "currency", "Çmimi") : { field: { key: "amount", label: "Çmimi", type: "text" as const, align: "end" as const },
      value: (r: SearchRow) => customerPriceText({ price_amount: num(r.price_amount), currency: str(r.currency), price_mode: str(r.price_mode), price_max: num(r.price_max), price_unit: str(r.price_unit) }) };
    const photos = rows.map(r => productImage(r.image_url, businessId));
    dataset = { shape: "records", provenance: p, label: "Produktet", entity: "product", total, linked: true,
      fields: [...(photos.some(Boolean) ? [{ key: "image", label: "Foto", type: "image" }] : []), { key: "name", label: "Produkti", type: "text", role: "title" }, price.field,
        { key: "status", label: "Statusi", type: "text", role: "status" }],
      rows: rows.map((r, i) => ({ handle: `r${i + 1}`, id: uuidOf(r.id)!, values: { ...(photos[i] ? { image: photos[i] } : {}), name: (str(r.name) ?? "Produkt").slice(0, 300), amount: price.value(r),
        status: r.archived_at ? "Arkivuar" : r.is_active === false ? "Joaktiv" : "Aktiv" } })) };
  } else if (kind === "customer") {
    dataset = { shape: "records", provenance: p, label: "Klientët", entity: "customer", total,
      fields: [{ key: "name", label: "Klienti", type: "text", role: "title" }, { key: "since", label: "Klient që nga", type: "date" }],
      rows: rows.map((r, i) => ({ handle: `r${i + 1}`, id: uuidOf(r.id)!, values: { name: (str(r.display_name) ?? (str(r.username) ? `@${str(r.username)}` : "Klient pa emër")).slice(0, 300),
        since: at(r.created_at) } })) };
  } else {
    const amount = moneyField(rows, "total_amount", "currency", "Totali");
    dataset = { shape: "records", provenance: p, label: "Porositë", entity: "order", total, linked: true,
      fields: [{ key: "number", label: "Porosia", type: "text", role: "title" }, { key: "status", label: "Statusi", type: "text", role: "status" }, amount.field,
        { key: "date", label: "Data", type: "date" }],
      rows: rows.map((r, i) => ({ handle: `r${i + 1}`, id: uuidOf(r.id)!, values: { number: num(r.order_number) !== null ? `#${num(r.order_number)}` : "Porosi",
        status: ORDER_STATUSES[String(r.status) as keyof typeof ORDER_STATUSES]?.label ?? null, amount: amount.value(r),
        date: at(r.created_at) } })) };
  }
  const parsed = DatasetSchema.safeParse(dataset);
  return parsed.success ? { [`${kind}s`]: parsed.data } : {};
}
