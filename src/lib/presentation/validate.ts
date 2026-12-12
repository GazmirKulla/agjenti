/**
 * The checks a surface passes before it is stored or shown, beyond its schema: the component graph (one root,
 * every component reachable, no cycles, bounded depth and size), the bindings (each data component names a dataset
 * of a shape it accepts, and only rows and fields that dataset has), tenant isolation (every dataset was read for
 * this business) and units (money always has a currency). A surface that fails any check is refused whole and the
 * message keeps its text: a partial picture of the data could mislead.
 */
import { ACCEPTS, FIGURE, LIMITS, Surface, type Component, type Dataset } from "./protocol";
import { safeImage } from "./fields";

export type SurfaceIssue = { code: string; at?: string };
export type SurfaceRead = { ok: true; surface: Surface } | { ok: false; issues: SurfaceIssue[] };

const childrenOf = (c: Component): string[] => "children" in c ? c.children : [];

function checkBindings(component: Component, data: Record<string, Dataset>, issues: SurfaceIssue[], queries?: Surface["queries"]) {
  const at = component.id;
  if (component.type === "figure") {
    const ids = new Set<string>();
    for (const shape of component.shapes) {
      if (ids.has(shape.id)) issues.push({ code: "duplicate_shape", at: `${at}.${shape.id}` });
      ids.add(shape.id);
      if ("w" in shape && (shape.x + shape.w > FIGURE.width || shape.y + shape.h > FIGURE.height || shape.w === 0 || shape.h === 0))
        issues.push({ code: "shape_out_of_bounds", at: `${at}.${shape.id}` });
      const label = shape.label;
      if (label && "data" in label) {
        const source = data[label.data];
        const known = source?.shape === "graph" ? source.nodes.some(n => n.key === label.key)
          : source?.shape === "steps" ? source.steps.some(s => s.key === label.key) : false;
        if (!known) issues.push({ code: "unbound_label", at: `${at}.${shape.id}` });
      }
    }
    for (const shape of component.shapes)
      if (shape.kind === "connector" && (!ids.has(shape.from) || !ids.has(shape.to) || shape.from === shape.to))
        issues.push({ code: "dangling_connector", at: `${at}.${shape.id}` });
    return;
  }
  const accepts = ACCEPTS[component.type];
  if (!accepts || !("data" in component)) return;
  if ("adjust" in component && component.adjust && !queries?.[component.data]) issues.push({ code: "adjust_without_query", at });
  const dataset = data[component.data];
  if (!dataset) return void issues.push({ code: "unbound", at });
  if (!accepts.includes(dataset.shape)) return void issues.push({ code: "shape_mismatch", at });
  // The shared chart renderer prints plain numbers: a series with a unit (money, percent) waits for unit support.
  if (component.type === "chart" && dataset.shape === "series" && dataset.unit !== "count") return void issues.push({ code: "chart_unit_unsupported", at });
  // Slices claim a whole: only a distribution whose reader said its parts do not overlap.
  if (component.type === "donut" && dataset.shape === "distribution" && dataset.split !== "exclusive") return void issues.push({ code: "donut_not_whole", at });
  if (dataset.shape !== "records") return;
  const fields = new Map(dataset.fields.map(f => [f.key, f]));
  const handles = new Set(dataset.rows.map(r => r.handle));
  const askedFields = component.type === "plot" ? [component.category, component.value]
    : component.type === "table" || component.type === "comparison" ? component.fields
    : component.type === "collection" ? component.fields ?? [] : [];
  for (const field of askedFields) if (!fields.has(field)) issues.push({ code: "unknown_field", at: `${at}.${field}` });
  if (component.type === "plot" && ["text", "date", "image"].includes(fields.get(component.value)?.type ?? "")) issues.push({ code: "non_numeric_value", at });
  const askedRows = "rows" in component ? component.rows ?? [] : component.type === "entity" ? [component.row] : [];
  for (const row of askedRows) if (!handles.has(row)) issues.push({ code: "unknown_row", at: `${at}.${row}` });
  if (new Set(askedRows).size !== askedRows.length) issues.push({ code: "duplicate_row", at });
}

function checkDataset(name: string, dataset: Dataset, businessId: string, issues: SurfaceIssue[]) {
  if (dataset.provenance.businessId !== businessId) issues.push({ code: "tenant_mismatch", at: name });
  if ((dataset.shape === "scalar" || dataset.shape === "series") && dataset.unit === "money" && !dataset.currency)
    issues.push({ code: "money_without_currency", at: name });
  if (dataset.shape === "series" && dataset.series.some(s => s.values.length !== dataset.categories.length))
    issues.push({ code: "series_length", at: name });
  if (dataset.shape === "records") {
    if (dataset.fields.some(f => f.type === "money" && !f.currency)) issues.push({ code: "money_without_currency", at: name });
    const keys = new Set(dataset.fields.map(f => f.key));
    if (dataset.rows.some(r => Object.keys(r.values).some(k => !keys.has(k)))) issues.push({ code: "row_field_unknown", at: name });
    if (new Set(dataset.rows.map(r => r.handle)).size !== dataset.rows.length) issues.push({ code: "duplicate_handle", at: name });
    // Entity fields (Phase 4a): a link to an image the reader read, a date that is a date, roles on text, one per
    // role, a measure only on money and in distinct currencies, and groups that exist.
    for (const f of dataset.fields) {
      const values = dataset.rows.map(r => r.values[f.key]).filter(v => v !== null && v !== undefined);
      if (f.type === "image" && values.some(v => !safeImage(v))) issues.push({ code: "image_invalid", at: `${name}.${f.key}` });
      if (f.type === "date" && values.some(v => typeof v !== "string" || Number.isNaN(Date.parse(v)))) issues.push({ code: "date_invalid", at: `${name}.${f.key}` });
      if (f.role && f.type !== "text") issues.push({ code: "role_invalid", at: `${name}.${f.key}` });
      if (f.measure && f.type !== "money") issues.push({ code: "measure_invalid", at: `${name}.${f.key}` });
      if (f.group && !dataset.groups?.some(g => g.key === f.group)) issues.push({ code: "group_unknown", at: `${name}.${f.key}` });
    }
    const roles = dataset.fields.flatMap(f => f.role ? [f.role] : []);
    if (new Set(roles).size !== roles.length) issues.push({ code: "role_invalid", at: name });
    const measures = new Map<string, string[]>();
    for (const f of dataset.fields) if (f.measure && f.currency) measures.set(f.measure, [...measures.get(f.measure) ?? [], f.currency]);
    if ([...measures.values()].some(c => new Set(c).size !== c.length)) issues.push({ code: "measure_invalid", at: name });
    if (dataset.groups && new Set(dataset.groups.map(g => g.key)).size !== dataset.groups.length) issues.push({ code: "group_unknown", at: name });
  }
  if (dataset.shape === "calculation") {
    const all = [...dataset.inputs, ...dataset.outputs];
    if (new Set(all.map(v => v.key)).size !== all.length) issues.push({ code: "calculation_invalid", at: name });
    if (all.some(v => v.unit === "money" && !v.currency)) issues.push({ code: "money_without_currency", at: name });
    // The server's bounds hold the value it gave: a slider never starts outside them or with them reversed.
    for (const input of dataset.inputs) if ((input.min !== undefined && input.max !== undefined && input.min > input.max)
      || (input.value !== null && input.min !== undefined && input.value < input.min) || (input.value !== null && input.max !== undefined && input.value > input.max))
      issues.push({ code: "bounds_invalid", at: `${name}.${input.key}` });
  }
  if (dataset.shape === "form") {
    if (new Set(dataset.fields.map(f => f.key)).size !== dataset.fields.length) issues.push({ code: "form_invalid", at: name });
    for (const f of dataset.fields) {
      const at = `${name}.${f.key}`;
      const choices = f.type === "select" || f.type === "radio" || f.type === "currency" || f.type === "entity";
      if (choices && !f.options?.length) issues.push({ code: "options_missing", at });
      if (!choices && f.options) issues.push({ code: "options_unexpected", at });
      if (f.options && new Set(f.options.map(o => o.value)).size !== f.options.length) issues.push({ code: "options_invalid", at });
      const currencyFrom = f.currencyField ? dataset.fields.find(x => x.key === f.currencyField) : undefined;
      if (f.currencyField && (!currencyFrom || currencyFrom.type !== "currency")) issues.push({ code: "currency_field_invalid", at });
      if (f.type === "money" && !f.currency && !f.currencyField) issues.push({ code: "money_without_currency", at });
      if (f.min !== undefined && f.max !== undefined && f.min > f.max) issues.push({ code: "bounds_invalid", at });
      // The starting value is of the field's kind, and a choice is one of its options.
      const v = f.value;
      if (v === undefined || v === null) continue;
      const fits = f.type === "checkbox" ? typeof v === "boolean"
        : f.type === "number" || f.type === "money" ? typeof v === "number"
        : typeof v === "string" && (!choices || Boolean(f.options?.some(o => o.value === v)));
      if (!fits) issues.push({ code: "value_invalid", at });
    }
  }
  if (dataset.shape === "checklist" && new Set(dataset.items.map(i => i.key)).size !== dataset.items.length) issues.push({ code: "checklist_invalid", at: name });
  if (dataset.shape === "graph") {
    const nodes = new Set(dataset.nodes.map(n => n.key));
    if (nodes.size !== dataset.nodes.length || dataset.edges.some(e => !nodes.has(e.from) || !nodes.has(e.to)))
      issues.push({ code: "graph_invalid", at: name });
  }
}

/** Read a surface for one business. `raw` is untrusted: stored JSON, a fixture, or (later) a model's composition. */
export function readSurface(raw: unknown, businessId: string): SurfaceRead {
  let size: number;
  try { size = new TextEncoder().encode(JSON.stringify(raw)).length; } catch { return { ok: false, issues: [{ code: "not_json" }] }; }
  if (size > LIMITS.bytes) return { ok: false, issues: [{ code: "too_large" }] };
  const parsed = Surface.safeParse(raw);
  if (!parsed.success)
    return { ok: false, issues: parsed.error.issues.slice(0, 8).map(issue => ({ code: `schema:${issue.code}`, at: issue.path.join(".") })) };
  const surface = parsed.data;
  const issues: SurfaceIssue[] = [];
  if (Object.keys(surface.data).length > LIMITS.datasets) issues.push({ code: "too_many_datasets" });
  for (const [name, dataset] of Object.entries(surface.data)) checkDataset(name, dataset, businessId, issues);

  const byId = new Map<string, Component>();
  for (const component of surface.components) {
    if (byId.has(component.id)) issues.push({ code: "duplicate_id", at: component.id });
    byId.set(component.id, component);
  }
  if (!byId.has(surface.root)) issues.push({ code: "root_missing" });
  const reached = new Set<string>();
  const visit = (id: string, depth: number, path: Set<string>) => {
    if (path.has(id)) return void issues.push({ code: "cycle", at: id });
    if (depth > LIMITS.depth) return void issues.push({ code: "too_deep", at: id });
    const component = byId.get(id);
    if (!component) return void issues.push({ code: "dangling_child", at: id });
    if (reached.has(id)) return void issues.push({ code: "shared_child", at: id });
    reached.add(id);
    for (const child of childrenOf(component)) visit(child, depth + 1, new Set([...path, id]));
  };
  if (byId.has(surface.root)) visit(surface.root, 1, new Set());
  for (const id of byId.keys()) if (!reached.has(id)) issues.push({ code: "unreachable", at: id });
  for (const component of surface.components) checkBindings(component, surface.data, issues, surface.queries);
  for (const name of Object.keys(surface.queries ?? {})) if (!surface.data[name]) issues.push({ code: "query_unbound", at: name });
  return issues.length ? { ok: false, issues } : { ok: true, surface };
}

/** Read a stored surface where the business is not at hand (the browser, history): its datasets must all name the
 * same business. The tenant itself is checked with readSurface when the message is stored. */
export function readStoredSurface(raw: unknown): SurfaceRead {
  const data = raw && typeof raw === "object" && "data" in raw && raw.data && typeof raw.data === "object" ? Object.values(raw.data) : [];
  const owners = new Set(data.map(d => (d as { provenance?: { businessId?: unknown } })?.provenance?.businessId));
  const [owner] = owners;
  if (owners.size !== 1 || typeof owner !== "string") return { ok: false, issues: [{ code: "tenant_mismatch" }] };
  return readSurface(raw, owner);
}
