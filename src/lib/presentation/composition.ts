/**
 * Constrained composition: the contract a model would fill to lay out a surface over the datasets the server read
 * for this turn. Every binding is an enum of what was offered (dataset ids by shape, row handles, field keys, graph
 * and step keys), so strict structured output cannot carry a literal value, a dataset that was not offered or a
 * component bound to the wrong kind of data. The layout itself is free: any nesting of the registered primitives.
 *
 * Prototype only: no model is called with it yet. The contract is exercised by tests and by the isolated lab.
 * Text the model writes (headings, captions, prose) is still checked by readSurface like any other surface.
 */
import { z } from "zod";
import { ACCEPTS, ADJUST, LIMITS, SURFACE_VERSION, TONES, type Component, type Dataset, type DatasetShape, type QueryDescriptor, type Surface } from "./protocol";
import { readSurface, type SurfaceIssue } from "./validate";

type Offer = Record<string, Dataset>;
const nonEmpty = (values: string[]) => values.length ? values as [string, ...string[]] : null;

function enums(offer: Offer) {
  const byShape = (shape: DatasetShape) => nonEmpty(Object.entries(offer).filter(([, d]) => d.shape === shape).map(([k]) => k));
  const records = Object.values(offer).filter(d => d.shape === "records");
  const labels = Object.entries(offer).flatMap(([k, d]) => d.shape === "graph" ? d.nodes.map(n => `${k}:${n.key}`)
    : d.shape === "steps" ? d.steps.map(s => `${k}:${s.key}`) : []);
  return {
    byShape,
    handles: nonEmpty([...new Set(records.flatMap(d => d.rows.map(r => r.handle)))]),
    fields: nonEmpty([...new Set(records.flatMap(d => d.fields.map(f => f.key)))]),
    labels: nonEmpty(labels),
  };
}

/** The strict contract for one turn's offer. Optional parts are nullable, as strict mode requires. */
export function compositionContract(offer: Offer, options: { figure?: boolean } = {}) {
  const e = enums(offer);
  const id = z.string();
  const children = z.array(id);
  const variants: z.ZodType[] = [
    z.strictObject({ id, type: z.literal("stack"), direction: z.enum(["vertical", "horizontal"]), children }),
    z.strictObject({ id, type: z.literal("grid"), columns: z.union([z.literal(2), z.literal(3), z.literal(4)]), children }),
    z.strictObject({ id, type: z.literal("section"), heading: z.string().nullable(), collapsed: z.boolean().nullable(), children }),
    z.strictObject({ id, type: z.literal("prose"), text: z.string() }),
  ];
  const ref = (component: keyof typeof ACCEPTS) => nonEmpty(ACCEPTS[component]!.flatMap(shape => e.byShape(shape) ?? []));
  const add = (component: keyof typeof ACCEPTS, shape: (data: z.ZodEnum) => z.ZodType) => {
    const ids = ref(component);
    if (ids) variants.push(shape(z.enum(ids)));
  };
  // adjust: controls that read the same query again with another period, comparison or limit (kept only where the
  // server holds that dataset's query).
  const adjust = z.array(z.enum(ADJUST)).nullable();
  add("metric", data => z.strictObject({ id, type: z.literal("metric"), data, delta: z.boolean(), adjust }));
  add("chart", data => z.strictObject({ id, type: z.literal("chart"), data, kind: z.enum(["line", "bar"]), adjust }));
  add("status", data => z.strictObject({ id, type: z.literal("status"), data }));
  // Slices only over a distribution its reader marked whole: the contract cannot bind a donut to overlapping parts.
  const wholes = nonEmpty(Object.entries(offer).filter(([, d]) => d.shape === "distribution" && d.split === "exclusive").map(([k]) => k));
  if (wholes) variants.push(z.strictObject({ id, type: z.literal("donut"), data: z.enum(wholes) }));
  add("checklist", data => z.strictObject({ id, type: z.literal("checklist"), data }));
  add("progress", data => z.strictObject({ id, type: z.literal("progress"), data }));
  add("timeline", data => z.strictObject({ id, type: z.literal("timeline"), data }));
  add("diagram", data => z.strictObject({ id, type: z.literal("diagram"), data }));
  // Phase 4b: a calculation or a form the server offered for this turn. The model places it; its inputs, formula,
  // fields and operation are the server's, so the contract has nothing else to fill.
  add("calculator", data => z.strictObject({ id, type: z.literal("calculator"), data }));
  add("form", data => z.strictObject({ id, type: z.literal("form"), data }));
  if (e.handles && e.fields) {
    const rows = z.array(z.enum(e.handles)), fields = z.array(z.enum(e.fields)), field = z.enum(e.fields);
    add("table", data => z.strictObject({ id, type: z.literal("table"), data, fields, rows: rows.nullable(), sort: z.boolean().nullable(), filter: z.boolean().nullable(), adjust }));
    add("comparison", data => z.strictObject({ id, type: z.literal("comparison"), data, rows, fields }));
    add("plot", data => z.strictObject({ id, type: z.literal("plot"), data, mark: z.enum(["bar", "dot", "lollipop"]), category: field, value: field, rows: rows.nullable(), adjust }));
    add("collection", data => z.strictObject({ id, type: z.literal("collection"), data, layout: z.enum(["carousel", "grid", "list"]), rows: rows.nullable(), fields: fields.nullable() }));
    add("entity", data => z.strictObject({ id, type: z.literal("entity"), data, row: z.enum(e.handles!) }));
  }
  const label = z.union([
    ...(e.labels ? [z.strictObject({ ref: z.enum(e.labels) })] : []),
    z.strictObject({ caption: z.string() }),
  ]).nullable();
  if (options.figure === false) return z.strictObject({ root: id, components: z.array(z.union(variants as [z.ZodType, z.ZodType, ...z.ZodType[]])) });
  const box = { id, x: z.number().int(), y: z.number().int(), w: z.number().int(), h: z.number().int(), tone: z.enum(TONES), label };
  variants.push(z.strictObject({ id, type: z.literal("figure"), title: z.string(), shapes: z.array(z.union([
    z.strictObject({ kind: z.literal("box"), ...box, round: z.boolean() }),
    z.strictObject({ kind: z.literal("ellipse"), ...box }),
    z.strictObject({ kind: z.literal("connector"), id, from: id, to: id, dashed: z.boolean(), label }),
    z.strictObject({ kind: z.literal("text"), id, x: z.number().int(), y: z.number().int(), label }),
  ])) }));
  return z.strictObject({ root: id, components: z.array(z.union(variants as [z.ZodType, z.ZodType, ...z.ZodType[]])) });
}

type RawLabel = { ref: string } | { caption: string } | null;
const label = (raw: RawLabel) => raw === null ? undefined : "caption" in raw ? { caption: raw.caption }
  : { data: raw.ref.slice(0, raw.ref.indexOf(":")), key: raw.ref.slice(raw.ref.indexOf(":") + 1) };

/**
 * The surface a composition describes, with the server's offer as its data. Nullable parts become absent. The result
 * is a candidate only: it must still pass readSurface (graph, bounds, digits, tenant) before it is stored or shown.
 */
export function surfaceFromComposition(composition: { root: string; components: Record<string, unknown>[] }, offer: Offer): Surface {
  const components = composition.components.slice(0, LIMITS.components + 1).map(raw => {
    const c: Record<string, unknown> = { ...raw };
    for (const optional of ["heading", "rows", "collapsed", "sort", "filter", "adjust", ...(raw.type === "collection" ? ["fields"] : [])]) if (c[optional] === null || c[optional] === false && optional !== "delta") delete c[optional];
    if (Array.isArray(c.adjust)) c.adjust = [...new Set(c.adjust as string[])];
    if (Array.isArray(c.adjust) && !(c.adjust as string[]).length) delete c.adjust;
    // An empty pick is no pick: the component shows its defaults rather than failing the whole surface.
    if (c.type === "collection") for (const pick of ["rows", "fields"]) if (Array.isArray(c[pick]) && !(c[pick] as unknown[]).length) delete c[pick];
    if (c.type === "figure" && Array.isArray(c.shapes)) c.shapes = c.shapes.map((s: Record<string, unknown>) => {
      const shape = { ...s };
      const read = label(shape.label as RawLabel);
      if (read) shape.label = read; else delete shape.label;
      return shape;
    });
    return c as Component;
  });
  return { type: "surface", version: SURFACE_VERSION, root: composition.root, components, data: offer };
}

/**
 * Layout as the model writes it, made into the protocol's form without touching any binding: ids become keys
 * ([a-z][a-z0-9_], unique), a section heading with digits loses its heading, and a component placed under more than one parent stays where it is first reached from
 * the root (depth first, in order), so a repeated reference cannot fail the whole surface. Data, text and the order of
 * everything else are unchanged; anything else readSurface still refuses.
 */
function normalizeLayout(raw: { root: string; components: Record<string, unknown>[] }) {
  const ids = new Map<string, string>(), used = new Set<string>();
  const key = (id: string) => {
    if (ids.has(id)) return ids.get(id)!;
    let k = id.toLowerCase().replace(/[^a-z0-9_]+/g, "_").replace(/^_+|_+$/g, "");
    if (!/^[a-z]/.test(k)) k = `c_${k}`;
    k = k.slice(0, 44);
    let unique = k, n = 2;
    while (used.has(unique)) unique = `${k}_${n++}`;
    used.add(unique); ids.set(id, unique);
    return unique;
  };
  const components = raw.components.map(c => {
    const out: Record<string, unknown> = { ...c, id: key(String(c.id)) };
    if (Array.isArray(c.children)) out.children = (c.children as unknown[]).map(x => key(String(x)));
    // A heading may not carry digits (numbers come only from bound data): one that does is left out, not the surface.
    if (c.type === "section" && typeof c.heading === "string" && /\p{Nd}/u.test(c.heading)) out.heading = null;
    if (c.type === "figure" && Array.isArray(c.shapes)) out.shapes = (c.shapes as Record<string, unknown>[]).map(shape =>
      shape.kind === "connector" ? { ...shape, from: String(shape.from), to: String(shape.to) } : shape);
    return out;
  });
  let root = key(raw.root);
  let byId = new Map(components.map(c => [c.id as string, c]));
  // A root that names no component: the one component nothing contains becomes the root, or those top components
  // are stacked vertically in the order they were written.
  if (!byId.has(root)) {
    const contained = new Set(components.flatMap(c => Array.isArray(c.children) ? c.children as string[] : []));
    const tops = components.filter(c => !contained.has(c.id as string)).map(c => c.id as string);
    if (tops.length === 1) root = tops[0];
    else if (tops.length > 1) {
      root = key("root_stack");
      components.unshift({ id: root, type: "stack", direction: "vertical", children: tops });
      byId = new Map(components.map(c => [c.id as string, c]));
    }
  }
  const placed = new Set<string>([root]);
  const visit = (id: string) => {
    const c = byId.get(id);
    if (!c || !Array.isArray(c.children)) return;
    c.children = (c.children as string[]).filter(child => !placed.has(child) && byId.has(child) && (placed.add(child), true));
    for (const child of c.children as string[]) visit(child);
  };
  visit(root);
  return { root, components };
}

/** Optional fields (nullable in the strict contract), filled as absent for compositions written without them. */
const LATER_FIELDS: Record<string, string[]> = { section: ["heading", "collapsed"], metric: ["adjust"], chart: ["adjust"], table: ["rows", "sort", "filter", "adjust"], plot: ["rows", "adjust"],
  collection: ["rows", "fields"] };
function withOptionalFields(raw: unknown): unknown {
  if (!raw || typeof raw !== "object" || !Array.isArray((raw as { components?: unknown }).components)) return raw;
  const r = raw as { components: Record<string, unknown>[] };
  return { ...r, components: r.components.map(c => {
    if (!c || typeof c !== "object") return c;
    const fill = LATER_FIELDS[String(c.type)] ?? [];
    return { ...Object.fromEntries(fill.map(k => [k, null])), ...c };
  }) };
}

/** The answer call's contract: the primitives that bind data and lay out prose, without free figures. */
export const answerContract = (offer: Offer) => compositionContract(offer, { figure: false });

/** The component a dataset is shown with when the server places it itself (a part the composition left out, or the
 * fallback): the one primitive that holds its shape whole. */
export function defaultComponent(id: string, data: string, dataset: Dataset): Component {
  switch (dataset.shape) {
    case "scalar": return { id, type: "metric", data, delta: dataset.previous !== undefined && dataset.previous !== null };
    case "series": return { id, type: "chart", data, kind: "line" };
    case "distribution": return { id, type: "status", data };
    case "records": return { id, type: "table", data, fields: dataset.fields.map(f => f.key) };
    case "steps": return { id, type: "timeline", data };
    case "graph": return { id, type: "diagram", data };
    case "checklist": return { id, type: "checklist", data };
    case "calculation": return { id, type: "calculator", data };
    case "form": return { id, type: "form", data };
  }
}

/**
 * Completeness (deterministic, no model): the parts of one result (an analytics reading split by currency) are shown
 * together. For each component bound to a part whose other parts nothing binds, the same component is added beside it
 * for each missing part, so "56 950 ALL" is never shown alone as the whole when the result also holds "363 EUR". A
 * subset is legitimate only when it was read as one (the query's own filter, e.g. currency ALL, which yields no other
 * parts and says so in the dataset's label). Row handles belong to one dataset, so a copy shows the part's own rows.
 * Returns the components and the parts it added.
 */
export function completeParts(root: string, components: Component[], offer: Offer, parts: Record<string, string[]>): { root: string; components: Component[]; added: string[] } {
  const out = components.map(c => ({ ...c })) as Component[];
  const bound = new Set(out.flatMap(c => "data" in c ? [c.data] : []));
  const ids = new Set(out.map(c => c.id));
  const fresh = (base: string) => { let k = base.slice(0, 44), n = 2; while (ids.has(k)) k = `${base.slice(0, 40)}_${n++}`; ids.add(k); return k; };
  const added: string[] = [];
  let top = root;
  for (const c of [...out]) {
    if (!("data" in c)) continue;
    const missing = (parts[c.data] ?? []).filter(p => !bound.has(p) && offer[p] && offer[p].shape === offer[c.data]?.shape);
    if (!missing.length) continue;
    const copies = missing.map(p => {
      bound.add(p); added.push(p);
      const id = fresh(`${c.id}_part`);
      const d = offer[p];
      // The part's own leading rows, as many as the original compares (its handles name the other part's records).
      if (c.type === "comparison") return d.shape === "records" && d.rows.length >= 2 ? { ...c, id, data: p, rows: d.rows.slice(0, Math.max(2, c.rows.length)).map(r => r.handle) }
        : defaultComponent(id, p, d);
      if (c.type === "table" || c.type === "plot" || c.type === "collection") { const { rows: _rows, ...rest } = c; void _rows; return { ...rest, id, data: p }; }
      if (c.type === "entity") return d.shape === "records" && d.rows.length ? { ...c, id, data: p, row: d.rows[0].handle } : defaultComponent(id, p, d);
      return { ...c, id, data: p };
    }) as Component[];
    out.push(...copies);
    const group = [c.id, ...copies.map(x => x.id)];
    const parent = out.find(x => "children" in x && x.children.includes(c.id)) as Extract<Component, { children: string[] }> | undefined;
    if (parent && parent.children.length + copies.length <= LIMITS.children) {
      const at = parent.children.indexOf(c.id);
      parent.children = [...parent.children.slice(0, at + 1), ...copies.map(x => x.id), ...parent.children.slice(at + 1)];
    } else {
      // No room beside it (or it is the root): it and its parts become one vertical stack in its place.
      const stack = { id: fresh(`${c.id}_parts`), type: "stack", direction: "vertical", children: group } as Component;
      out.push(stack);
      if (parent) parent.children = parent.children.map(x => x === c.id ? stack.id : x);
      else if (top === c.id) top = stack.id;
    }
  }
  return { root: top, components: out, added };
}

/**
 * A model's composition on the answer call, made into a surface for this business. The raw output is untrusted: it
 * is checked against this turn's contract, given only the datasets it binds, marked narrative when it carries prose,
 * and passes readSurface whole or not at all. `prose` lets the caller turn cite markers into references first.
 */
export function composedSurface(raw: unknown, offer: Offer, businessId: string, prose: (texts: string[]) => string[] = t => t, queries: Record<string, QueryDescriptor> = {},
  parts: Record<string, string[]> = {}):
  ({ ok: true; surface: Surface } | { ok: false; issues: SurfaceIssue[] }) & { completed?: string[]; fallback?: boolean } {
  const parsed = answerContract(offer).safeParse(withOptionalFields(raw));
  if (!parsed.success) return { ok: false, issues: [{ code: "contract" }] };
  const laid = surfaceFromComposition(normalizeLayout(parsed.data as { root: string; components: Record<string, unknown>[] }), offer);
  const complete = completeParts(laid.root, laid.components, offer, parts);
  const candidate: Surface = { ...laid, root: complete.root, components: complete.components };
  const made = finishSurface(candidate, offer, businessId, prose, queries);
  if (made.ok || !complete.added.length) return { ...made, ...(complete.added.length ? { completed: complete.added } : {}) };
  // The parts added made the layout invalid (too many components, too deep): the same prose and every bound part, each
  // with its own primitive, in one stack. Accurate, and still no model call; failing that, the reply keeps its text.
  const bound = [...new Set(complete.components.flatMap(c => "data" in c ? [c.data] : []))];
  const texts = laid.components.filter((c): c is Extract<Component, { type: "prose" }> => c.type === "prose");
  const fallback: Surface = { ...laid, root: "root", components: [
    { id: "root", type: "stack", direction: "vertical", children: [...texts.map((_, i) => `p${i + 1}`), ...bound.map((_, i) => `d${i + 1}`)] },
    ...texts.map((t, i) => ({ id: `p${i + 1}`, type: "prose" as const, text: t.text })),
    ...bound.map((data, i) => defaultComponent(`d${i + 1}`, data, offer[data])),
  ] };
  return { ...finishSurface(fallback, offer, businessId, prose, {}), completed: complete.added, fallback: true };
}

function finishSurface(candidate: Surface, offer: Offer, businessId: string, prose: (texts: string[]) => string[], queries: Record<string, QueryDescriptor>):
  { ok: true; surface: Surface } | { ok: false; issues: SurfaceIssue[] } {
  const proseAt = candidate.components.flatMap((c, i) => c.type === "prose" ? [i] : []);
  const texts = prose(proseAt.map(i => (candidate.components[i] as { text: string }).text));
  proseAt.forEach((at, n) => { (candidate.components[at] as { text: string }).text = texts[n]; });
  // A prose component left empty by the references (only unknown markers) is refused by the schema, as any empty text.
  const bound = new Set(candidate.components.flatMap(c => "data" in c ? [c.data] : []));
  // A control that reads again stays only where the server holds the dataset's query; its descriptor goes with it.
  for (const c of candidate.components) if ("adjust" in c && c.adjust && !queries[c.data]) delete (c as { adjust?: unknown }).adjust;
  const adjusted = new Set(candidate.components.flatMap(c => "adjust" in c && c.adjust ? [c.data] : []));
  const kept = Object.fromEntries(Object.entries(queries).filter(([k]) => adjusted.has(k)));
  const surface: Surface = { ...candidate, data: Object.fromEntries(Object.entries(offer).filter(([k]) => bound.has(k))), ...(proseAt.length ? { narrative: true as const } : {}),
    ...(Object.keys(kept).length ? { queries: kept } : {}) };
  if (!Object.keys(surface.data).length) return { ok: false, issues: [{ code: "no_data_bound" }] };
  return readSurface(surface, businessId);
}
