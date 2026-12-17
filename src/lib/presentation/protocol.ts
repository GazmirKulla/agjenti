/**
 * Presentation surface, version 2 (prototype). A surface is a flat list of components laid out by id, and a set of
 * datasets that only server readers create. Data-bearing components never hold values: they bind to a dataset by id
 * and to its rows and fields by handle, so a composition (by code today, by a model later) cannot invent a number,
 * a name or a price. Headings and figure captions are the only free text besides prose, and they may not carry
 * digits: numbers reach the owner only through bindings.
 *
 * Display only: nothing here authorizes an action. Isolated prototype: no production path produces or stores a
 * surface yet (docs/research/generative-ui-architecture.md, §19–§21).
 */
import { z } from "zod";

export const SURFACE_VERSION = 2;
export const LIMITS = {
  components: 48, depth: 6, children: 12, datasets: 8,
  rows: 60, fields: 8, recordFields: 16, groups: 6, series: 6, categories: 366, parts: 8, steps: 12,
  /** Entities one collection shows (the rest are counted, never dropped silently) and items one checklist holds. */
  collection: 24, checklist: 24,
  graphNodes: 24, graphEdges: 40, shapes: 40, compared: 4,
  heading: 120, caption: 40, prose: 2000, bytes: 65536,
  /** Phase 4b: inputs and results of one calculation, and fields of one form. */
  calcInputs: 8, calcOutputs: 8, formFields: 16, options: 50,
} as const;
/** The figure's coordinate space: integers, so a shape cannot be placed outside it or with absurd precision. */
export const FIGURE = { width: 100, height: 60 } as const;

const key = z.string().regex(/^[a-z][a-z0-9_]{0,47}$/);
const handle = z.string().regex(/^r[1-9][0-9]{0,2}$/);
const label = z.string().trim().min(1).max(200);
/** Free text that must not carry numbers: those come only from bindings. */
const noDigits = (max: number) => z.string().trim().min(1).max(max).refine(v => !/\p{Nd}/u.test(v), "digits");
const amount = z.number().finite();
const currency = z.string().regex(/^[A-Z]{3}$/);
export const UNITS = ["count", "money", "percent"] as const;
export const TONES = ["accent", "muted", "success", "warning", "danger"] as const;
/**
 * Where a value comes from, as the owner must read it (Phase 4a): a stored record ("verified"), what a customer said
 * about themself ("declared"), or the Agent's own reading of conversations ("ai_interpretation"). Written by the reader,
 * never by a composition; the renderer and the text form name the last two wherever such a value is shown.
 */
export const EVIDENCE = ["verified", "declared", "ai_interpretation", "owner_declared"] as const;
/**
 * The evidence values a stored surface may carry (blocks.ts storableBlocks enforces this list). A new value is first
 * read by every client and only then added here. owner_declared (what the owner told the business's records, not a
 * customer: "declared" means the customer) was released on 17 Dec 2026: a web tab still running an earlier version
 * rejects a surface with it and shows the reply's stored text whole in its place (owner-declared-compat.test.ts).
 */
export const STORED_EVIDENCE: readonly (typeof EVIDENCE)[number][] = ["verified", "declared", "ai_interpretation", "owner_declared"];

export const Provenance = z.strictObject({
  reader: z.string().min(1).max(80),
  businessId: z.uuid(),
  /** Null only for blocks stored before version 2, which did not record when they were read. PostgreSQL writes the
   * offset ("…+00:00"), so an ISO time with an offset is as valid as one ending in Z. */
  generatedAt: z.iso.datetime({ offset: true }).nullable(),
  timezone: z.string().max(100).optional(),
  partial: z.boolean(),
  /** Where every value of the dataset comes from (Phase 4a; absent: verified records). A records field may name its own. */
  evidence: z.enum(EVIDENCE).optional(),
  /** Invented data for the isolated lab; never set by a production reader. */
  synthetic: z.literal(true).optional(),
});

const unitOf = { unit: z.enum(UNITS), currency: currency.optional() };
const Scalar = z.strictObject({ shape: z.literal("scalar"), provenance: Provenance, label, ...unitOf,
  value: amount.nullable(), previous: amount.nullable().optional(),
  /** Why the comparison needs care (the period before began before the business existed), written by the reader. */
  previousNote: z.string().trim().min(1).max(160).optional(),
  /** Why the value is missing (a module is off), written by the reader; shown in place of a null value. */
  note: z.string().trim().min(1).max(160).optional() });
const Series = z.strictObject({ shape: z.literal("series"), provenance: Provenance, label, ...unitOf,
  categories: z.array(z.strictObject({ key, label })).min(1).max(LIMITS.categories),
  series: z.array(z.strictObject({ key, label, tone: z.enum(TONES).optional(),
    values: z.array(z.number().finite().nonnegative().nullable()) })).min(1).max(LIMITS.series) });
const Distribution = z.strictObject({ shape: z.literal("distribution"), provenance: Provenance, label,
  parts: z.array(z.strictObject({ key, label, tone: z.enum(TONES), value: z.number().int().nonnegative() })).min(1).max(LIMITS.parts),
  /** How the parts relate, as the reader knows it. exclusive: every counted item is in exactly one part (a status, a
   * channel), so the parts are a whole, have a total and may be drawn as slices (donut). overlapping: an item can be in
   * several parts (interests the Agent read from conversations), so there is no total and no slices. Absent (stored
   * before Phase 4a): shown as before, never as slices. */
  split: z.enum(["exclusive", "overlapping"]).optional(),
  /** A coverage limit written by the reader, shown with the parts. */
  note: z.string().trim().min(1).max(160).optional() });
/** date: an ISO moment shown as a day in the business's zone. image: an https link the reader read from the record. */
export const FIELD_TYPES = ["text", "count", "money", "percent", "date", "image"] as const;
/** title names the entity on a card (else the first text field); subtitle is a short line under it; status a badge. */
export const FIELD_ROLES = ["title", "subtitle", "status"] as const;
const Records = z.strictObject({ shape: z.literal("records"), provenance: Provenance, label,
  entity: z.enum(["product", "service", "order", "booking", "customer", "knowledge"]),
  fields: z.array(z.strictObject({ key, label, type: z.enum(FIELD_TYPES), currency: currency.optional(),
    /** Text that holds a figure already written by the server (version 1 tables): aligned as a number. */
    align: z.literal("end").optional(),
    role: z.enum(FIELD_ROLES).optional(),
    /** Absent: the dataset's own (provenance.evidence), else verified. */
    evidence: z.enum(EVIDENCE).optional(),
    /** Money fields that are one measure in different currencies (order value in ALL and in EUR) share a measure:
     * wherever one is shown, all are (presentation/fields.ts), so one currency never stands for the whole. */
    measure: key.optional(),
    /** The detail section the field belongs to on an entity card (groups below). */
    group: key.optional() })).min(1).max(LIMITS.recordFields),
  rows: z.array(z.strictObject({ handle, id: z.uuid(), values: z.record(z.string(), z.union([z.string().max(300), amount, z.null()])) })).max(LIMITS.rows),
  total: z.number().int().nonnegative().nullable(),
  /** Sections of an entity card, in order; a field without a group is shown at the top. */
  groups: z.array(z.strictObject({ key, label: z.string().trim().min(1).max(60) })).max(LIMITS.groups).optional(),
  /** Set by the server reader only: each row's id is that entity's own record in this business, read under its access,
   * so the renderer may link the row to the record's page (a fixed route per entity, never a URL from data). */
  linked: z.literal(true).optional(),
  note: z.string().trim().min(1).max(160).optional() });
const Graph = z.strictObject({ shape: z.literal("graph"), provenance: Provenance, label,
  nodes: z.array(z.strictObject({ key, label: z.string().trim().min(1).max(80), kind: z.enum(["start", "step", "condition", "confirm", "handoff", "end"]) })).min(1).max(LIMITS.graphNodes),
  edges: z.array(z.strictObject({ from: key, to: key, label: z.string().trim().min(1).max(40).optional() })).max(LIMITS.graphEdges),
  /** What the graph is: the business's published process, the platform's own fixed lifecycle (order statuses), or an
   * explanation that is neither (shown as illustrative, never as the business's configuration). Absent: as stored
   * before Phase 4a, shown without a claim. */
  origin: z.enum(["published", "system", "illustrative"]).optional() });
const Steps = z.strictObject({ shape: z.literal("steps"), provenance: Provenance, label,
  steps: z.array(z.strictObject({ key, label: z.string().trim().min(1).max(80), state: z.enum(["done", "current", "pending", "failed"]) })).min(1).max(LIMITS.steps) });

/**
 * A checklist of defined steps (Phase 4a): done is verified by the server, pending is an existing open item or a
 * missing piece the server found, unknown is a step whose state could not be read, suggested is the Agent's
 * recommendation and not a step (it never counts toward progress). Display only: no item is completed from here.
 */
export const CHECK_STATES = ["done", "pending", "unknown", "suggested"] as const;
const Checklist = z.strictObject({ shape: z.literal("checklist"), provenance: Provenance, label,
  items: z.array(z.strictObject({ key, label: z.string().trim().min(1).max(120), state: z.enum(CHECK_STATES),
    note: z.string().trim().min(1).max(160).optional() })).min(1).max(LIMITS.checklist) });

/** A registered operation's key as the catalog names it (product.edit, knowledge.save). */
const operationKey = z.string().regex(/^[a-z]+(\.[a-z_]+)+$/).max(60);
/**
 * Where a calculation input comes from (Phase 4b): read from the business's records by the server ("verified"), or a
 * value the owner or the Assistant supposes ("hypothetical"). Results are as verified as their least verified input.
 */
export const INPUT_ORIGINS = ["verified", "hypothetical"] as const;
const Calculation = z.strictObject({ shape: z.literal("calculation"), provenance: Provenance, label,
  /** The calculator's id in the shared calculation registry: the only place its formula exists. */
  calculator: key,
  /** value null: not known (a cost the business never recorded is never invented); the owner gives it. */
  inputs: z.array(z.strictObject({ key, label: z.string().trim().min(1).max(80), ...unitOf, value: amount.nullable(), origin: z.enum(INPUT_ORIGINS),
    /** The owner may change it here; bounds and step are the server's, the slider never leaves them. */
    editable: z.boolean(), min: amount.optional(), max: amount.optional(), step: z.number().finite().positive().optional() })).min(1).max(LIMITS.calcInputs),
  /** The results the server computed for the inputs as given; null when they cannot be computed (a zero price). */
  outputs: z.array(z.strictObject({ key, label: z.string().trim().min(1).max(80), ...unitOf, value: amount.nullable() })).min(1).max(LIMITS.calcOutputs),
  /** The operation the result can become. Choosing it prepares that operation on the server: a preview to confirm, never a change. */
  action: z.strictObject({ operation: operationKey, label: z.string().trim().min(1).max(60) }).optional(),
  note: z.string().trim().min(1).max(160).optional() });
/** Field kinds a form offers (Phase 4b), from the operation's registered field definitions. */
export const FORM_FIELD_TYPES = ["text", "multiline", "number", "money", "currency", "select", "radio", "checkbox", "date", "date_range", "entity"] as const;
const FormField = z.strictObject({ key, label: z.string().trim().min(1).max(80), type: z.enum(FORM_FIELD_TYPES), required: z.boolean(),
  help: z.string().trim().min(1).max(160).optional(),
  /** The value the form starts with: a stored one (editing) or one the owner already gave. A date range is "from/to". */
  value: z.union([z.string().max(4000), amount, z.boolean(), z.null()]).optional(),
  /** Choices for select, radio, currency and entity (the entity's own records, read by the server). */
  options: z.array(z.strictObject({ value: z.string().min(1).max(120), label: z.string().trim().min(1).max(120) })).max(LIMITS.options).optional(),
  min: amount.optional(), max: amount.optional(), currency: currency.optional(), maxLength: z.number().int().positive().max(4000).optional(),
  /** A money field whose currency is another field of the same form (the product's own currency choice). */
  currencyField: key.optional() });
/**
 * A form for one registered operation (Phase 4b). Submitting it prepares the operation on the server with the
 * owner's values; the server's own validation decides, and nothing changes before the owner confirms the preview.
 */
const Form = z.strictObject({ shape: z.literal("form"), provenance: Provenance, label, operation: operationKey,
  fields: z.array(FormField).min(1).max(LIMITS.formFields), submit: z.string().trim().min(1).max(60).optional() });
export type FormField = z.infer<typeof FormField>;

export const Dataset = z.discriminatedUnion("shape", [Scalar, Series, Distribution, Records, Graph, Steps, Checklist, Calculation, Form]);
export type Dataset = z.infer<typeof Dataset>;
export type DatasetShape = Dataset["shape"];
export type DatasetOf<S extends DatasetShape> = Extract<Dataset, { shape: S }>;

const id = key;
/** Server-backed changes a component may offer on an analytics dataset (Phase 3): read again, never written. */
export const ADJUST = ["period", "compare", "limit"] as const;
const adjust = z.array(z.enum(ADJUST)).min(1).max(ADJUST.length).optional();
const children = z.array(id).min(1).max(LIMITS.children);
const coord = (max: number) => z.number().int().min(0).max(max);
const FigureLabel = z.union([
  /** A label read from a graph node or a step: the figure arranges them, the server wrote them. */
  z.strictObject({ data: key, key }),
  z.strictObject({ caption: noDigits(LIMITS.caption) }),
]);
const Shape = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("box"), id: key, x: coord(FIGURE.width), y: coord(FIGURE.height), w: coord(FIGURE.width), h: coord(FIGURE.height),
    tone: z.enum(TONES), round: z.boolean(), label: FigureLabel.optional() }),
  z.strictObject({ kind: z.literal("ellipse"), id: key, x: coord(FIGURE.width), y: coord(FIGURE.height), w: coord(FIGURE.width), h: coord(FIGURE.height),
    tone: z.enum(TONES), label: FigureLabel.optional() }),
  /** Connects two shapes by id: the renderer computes the endpoints, so a connector always touches what it joins. */
  z.strictObject({ kind: z.literal("connector"), id: key, from: key, to: key, dashed: z.boolean(), label: FigureLabel.optional() }),
  z.strictObject({ kind: z.literal("text"), id: key, x: coord(FIGURE.width), y: coord(FIGURE.height), label: FigureLabel }),
]);
export type Shape = z.infer<typeof Shape>;

export const Component = z.discriminatedUnion("type", [
  z.strictObject({ id, type: z.literal("stack"), direction: z.enum(["vertical", "horizontal"]), children }),
  z.strictObject({ id, type: z.literal("grid"), columns: z.union([z.literal(2), z.literal(3), z.literal(4)]), children }),
  /** collapsed: shown closed under its heading, opened in place (a local control). */
  z.strictObject({ id, type: z.literal("section"), heading: noDigits(LIMITS.heading).optional(), collapsed: z.boolean().optional(), children }),
  /** Model or server prose: rendered as text, never placed in a data slot. */
  z.strictObject({ id, type: z.literal("prose"), text: z.string().trim().min(1).max(LIMITS.prose) }),
  z.strictObject({ id, type: z.literal("metric"), data: key, delta: z.boolean(), adjust }),
  z.strictObject({ id, type: z.literal("chart"), data: key, kind: z.enum(["line", "bar"]), adjust }),
  z.strictObject({ id, type: z.literal("status"), data: key }),
  /** Slices of a whole: only a distribution whose reader marked it whole. */
  z.strictObject({ id, type: z.literal("donut"), data: key }),
  /** Records as entity cards: a carousel to browse a few, a grid for many, a compact list. rows: the ones shown (the
   * rest are counted); fields: the facts on each card besides its title, image and status. */
  z.strictObject({ id, type: z.literal("collection"), data: key, layout: z.enum(["carousel", "grid", "list"]),
    rows: z.array(handle).min(1).max(LIMITS.collection).optional(), fields: z.array(key).min(1).max(LIMITS.fields).optional() }),
  /** One record in detail: its facts, grouped sections closed under their headings. */
  z.strictObject({ id, type: z.literal("entity"), data: key, row: handle }),
  z.strictObject({ id, type: z.literal("checklist"), data: key }),
  /** Done steps of a checklist over its defined steps (suggestions excluded). */
  z.strictObject({ id, type: z.literal("progress"), data: key }),
  /** sort and filter: local controls over the rows already read; they never read more. */
  z.strictObject({ id, type: z.literal("table"), data: key, fields: z.array(key).min(1).max(LIMITS.fields), rows: z.array(handle).max(LIMITS.rows).optional(),
    sort: z.boolean().optional(), filter: z.boolean().optional(), adjust }),
  z.strictObject({ id, type: z.literal("comparison"), data: key, rows: z.array(handle).min(2).max(LIMITS.compared), fields: z.array(key).min(1).max(LIMITS.fields) }),
  /** A bounded plot grammar: marks encode a numeric field of bound rows; the renderer computes every scale. */
  z.strictObject({ id, type: z.literal("plot"), data: key, mark: z.enum(["bar", "dot", "lollipop"]), category: key, value: key, rows: z.array(handle).max(LIMITS.rows).optional(), adjust }),
  z.strictObject({ id, type: z.literal("timeline"), data: key }),
  /** A graph laid out by the renderer (layers from the start node). */
  z.strictObject({ id, type: z.literal("diagram"), data: key }),
  /** Free geometry for structure only: positions are layout, never data; labels are bound or digit-free captions. */
  z.strictObject({ id, type: z.literal("figure"), title: noDigits(LIMITS.heading), shapes: z.array(Shape).min(1).max(LIMITS.shapes) }),
  /** Phase 4b: a calculation the owner can change (its formula is the shared registry's), and a form for one operation. */
  z.strictObject({ id, type: z.literal("calculator"), data: key }),
  z.strictObject({ id, type: z.literal("form"), data: key }),
]);
export type Component = z.infer<typeof Component>;
export type ComponentType = Component["type"];

export const QueryDescriptor = z.strictObject({
  reader: z.literal("analytics"),
  args: z.record(z.string().regex(/^[a-z_]{1,24}$/), z.union([z.string().max(80), z.number().finite()])),
  signature: z.string().regex(/^[a-f0-9]{64}$/),
});
export type QueryDescriptor = z.infer<typeof QueryDescriptor>;

export const Surface = z.strictObject({
  type: z.literal("surface"),
  version: z.literal(SURFACE_VERSION),
  root: id,
  components: z.array(Component).min(1).max(LIMITS.components),
  data: z.record(key, Dataset),
  /** The model composed it from the reply: its prose components carry the answer in reading order, so the panel
   * shows the surface in place of the message text (which stays as the plain form for history and other channels). */
  narrative: z.literal(true).optional(),
  /** Phase 3: the server's own query behind an analytics dataset, signed for the business, so a control can read it
   * again with another period, comparison or limit. Written by the server when it stores the reply; never by a model. */
  queries: z.record(key, QueryDescriptor).optional(),
});
export type Surface = z.infer<typeof Surface>;

/** Which dataset shapes each data component accepts. Layout, prose and figures bind none. */
export const ACCEPTS: Partial<Record<ComponentType, readonly DatasetShape[]>> = {
  metric: ["scalar"], chart: ["series"], status: ["distribution"], donut: ["distribution"], table: ["records"], comparison: ["records"],
  plot: ["records"], collection: ["records"], entity: ["records"], timeline: ["steps"], diagram: ["graph"], checklist: ["checklist"], progress: ["checklist"],
  calculator: ["calculation"], form: ["form"],
};
export const LAYOUT_TYPES = ["stack", "grid", "section"] as const satisfies readonly ComponentType[];
