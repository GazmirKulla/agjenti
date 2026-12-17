/**
 * The text form of a validated surface: what history, copying, the model's next input and any client without the
 * renderer show. It is built from the same bindings and the same formatter as the web, so every value the owner
 * sees in the panel appears here with its unit, in the same order.
 */
import { change, formatChange, formatValue } from "./format";
import { cardFields, checklistProgress, detailSections, EVIDENCE_TEXT, labelWithEvidence, shareOf, statusField, subtitleField, titleField, withMeasures } from "./fields";
import { LIMITS, type Component, type DatasetOf, type Shape, type Surface } from "./protocol";

const STATE_MARK = { done: "✓", current: "→", pending: "○", failed: "✕" } as const;
const CHECK_MARK = { done: "✓", pending: "○", unknown: "?", suggested: "＋" } as const;
const CHECK_TEXT = { done: "kryer", pending: "në pritje", unknown: "gjendje e panjohur", suggested: "sugjerim i AI-së, jo hap" } as const;
const ORIGIN_TEXT = { published: "Procesi i publikuar i biznesit", system: "Cikli i paracaktuar i platformës", illustrative: "Shpjegim ilustrues, jo konfigurimi i biznesit" } as const;
export const TEXT_MAX = 8000;
/** Phase 4b: how the owner reads where an input comes from, and what a calculation or a form is (and is not). */
export const INPUT_ORIGIN_TEXT = { verified: "nga të dhënat e biznesit", hypothetical: "vlerë e supozuar" } as const;
export const CALCULATION_NOTICE = "Llogaritje: nuk ndryshon asgjë te biznesi.";
export const FORM_NOTICE = "Formular: asgjë nuk ndryshon pa parë ndryshimin dhe pa e konfirmuar.";
/** A result is as verified as its least verified input. */
export const calculationBasis = (d: DatasetOf<"calculation">) =>
  d.inputs.every(i => i.origin === "verified") ? "me të dhëna të verifikuara" : "llogaritje hipotetike";
/** A form field's starting value as text: a choice by its label, a range as from–to, nothing as "bosh". */
export function fieldValueText(f: DatasetOf<"form">["fields"][number], form?: DatasetOf<"form">): string {
  const v = f.value;
  if (v === undefined || v === null || v === "") return "bosh";
  if (typeof v === "boolean") return v ? "po" : "jo";
  if (f.options) return f.options.find(o => o.value === v)?.label ?? String(v);
  if (f.type === "money") {
    const chosen = f.currencyField ? form?.fields.find(x => x.key === f.currencyField)?.value : undefined;
    return formatValue(v, "money", f.currency ?? (typeof chosen === "string" ? chosen : undefined));
  }
  if (f.type === "date") return formatValue(v, "date");
  if (f.type === "date_range" && typeof v === "string") return v.split("/").map(d => formatValue(d, "date")).join(" – ");
  return String(v);
}

function recordLines(dataset: DatasetOf<"records">, fields: string[], rows: string[] | undefined) {
  const picked = rows ? rows.map(h => dataset.rows.find(r => r.handle === h)!) : dataset.rows;
  // As the panel shows them: every currency of a measure, no image links, evidence named.
  const defs = withMeasures(dataset, fields);
  const tz = dataset.provenance.timezone;
  const lines = picked.map(row => defs.map(f => `${labelWithEvidence(f, dataset)}: ${formatValue(row.values[f.key], f.type, f.currency, tz)}`).join(" · "));
  const total = dataset.total ?? dataset.rows.length;
  if (total > picked.length) lines.push(`(${picked.length} nga ${formatValue(total, "count")})`);
  if (dataset.note) lines.push(dataset.note);
  return lines;
}

/** One entity as a line: its name, status and the facts the card shows. */
function entityLine(d: DatasetOf<"records">, row: DatasetOf<"records">["rows"][number], fields: ReturnType<typeof withMeasures>) {
  const tz = d.provenance.timezone;
  const title = titleField(d), status = statusField(d), subtitle = subtitleField(d);
  const head = [title ? formatValue(row.values[title.key], "text") : null, subtitle && row.values[subtitle.key] ? formatValue(row.values[subtitle.key], "text") : null]
    .filter(Boolean).join(" · ");
  const state = status && row.values[status.key] ? ` [${formatValue(row.values[status.key], "text")}]` : "";
  const facts = fields.map(f => `${labelWithEvidence(f, d)}: ${formatValue(row.values[f.key], f.type, f.currency, tz)}`).join(" · ");
  return `${head || "Pa emër"}${state}${facts ? ` — ${facts}` : ""}`;
}

/** A dataset's evidence class in a line of text, when it is not a verified record (as the card shows it). */
const evidenceText = (d: { provenance: { evidence?: keyof typeof EVIDENCE_TEXT } }) =>
  d.provenance.evidence && EVIDENCE_TEXT[d.provenance.evidence] ? ` (${EVIDENCE_TEXT[d.provenance.evidence]})` : "";

function componentText(component: Component, surface: Surface, out: string[], go: (id: string) => void, words: Map<number, "heading" | "prose">) {
  const data = "data" in component ? surface.data[component.data] : undefined;
  switch (component.type) {
    case "stack": case "grid": return component.children.forEach(go);
    case "section": if (component.heading) words.set(out.push(component.heading) - 1, "heading"); return component.children.forEach(go);
    case "prose": return void words.set(out.push(component.text) - 1, "prose");
    case "metric": {
      const d = data as DatasetOf<"scalar">;
      const delta = component.delta ? formatChange(change(d.value, d.previous)) : null;
      // The notes go with the number, as on the card: a coverage limit or why there is no comparison.
      const notes = [d.value !== null && d.note, !delta && d.previousNote].filter(Boolean).join(" ");
      return void out.push(`${d.label}${evidenceText(d)}: ${d.value === null && d.note ? d.note : formatValue(d.value, d.unit, d.currency)}${delta ? ` (${delta} nga periudha e mëparshme)` : ""}${notes ? ` (${notes})` : ""}`);
    }
    case "chart": {
      const d = data as DatasetOf<"series">;
      out.push(`${d.label}${evidenceText(d)}`);
      return d.categories.forEach((c, i) => out.push(`${c.label}: ${d.series.map(s => `${d.series.length > 1 ? `${s.label} ` : ""}${formatValue(s.values[i], d.unit, d.currency)}`).join(" · ")}`));
    }
    case "status": case "donut": {
      const d = data as DatasetOf<"distribution">;
      const total = d.parts.reduce((sum, p) => sum + p.value, 0);
      // A donut's shares are part of what it shows; a status bar's counts are.
      const share = (v: number) => component.type === "donut" && shareOf(v, total) !== null ? ` (${formatValue(shareOf(v, total), "percent")})` : "";
      // Overlapping parts have no total: one item can be counted in several.
      const overlapping = d.split === "overlapping";
      const evidence = d.provenance.evidence && EVIDENCE_TEXT[d.provenance.evidence] ? ` (${EVIDENCE_TEXT[d.provenance.evidence]})` : "";
      out.push(`${d.label}${evidence}: ${d.parts.map(p => `${p.label} ${formatValue(p.value, "count")}${share(p.value)}`).join(" · ")}${overlapping ? " (një element mund të numërohet në disa pjesë)" : ""}${component.type === "donut" ? ` · Gjithsej ${d.provenance.partial ? "të paktën " : ""}${formatValue(total, "count")}` : ""}`);
      if (d.note) out.push(d.note);
      return;
    }
    case "collection": {
      const d = data as DatasetOf<"records">;
      const rows = component.rows ? component.rows.map(h => d.rows.find(r => r.handle === h)!) : d.rows.slice(0, LIMITS.collection);
      const fields = cardFields(d, component.fields);
      out.push(d.label);
      rows.forEach(row => out.push(`• ${entityLine(d, row, fields)}`));
      const total = d.total ?? d.rows.length;
      if (total > rows.length) out.push(`(${rows.length} nga ${formatValue(total, "count")})`);
      if (d.note) out.push(d.note);
      return;
    }
    case "entity": {
      const d = data as DatasetOf<"records">;
      const row = d.rows.find(r => r.handle === component.row)!;
      const tz = d.provenance.timezone;
      out.push(entityLine(d, row, []));
      for (const section of detailSections(d)) {
        if (section.label) out.push(section.label);
        section.fields.forEach(f => out.push(`${labelWithEvidence(f, d)}: ${formatValue(row.values[f.key], f.type, f.currency, tz)}`));
      }
      if (d.note) out.push(d.note);
      return;
    }
    case "checklist": {
      const d = data as DatasetOf<"checklist">;
      out.push(d.label);
      return void d.items.forEach(i => out.push(`${CHECK_MARK[i.state]} ${i.label} (${CHECK_TEXT[i.state]})${i.note ? ` — ${i.note}` : ""}`));
    }
    case "progress": {
      const d = data as DatasetOf<"checklist">;
      const p = checklistProgress(d);
      return void out.push(p.steps ? `${d.label}: ${formatValue(p.done, "count")} nga ${formatValue(p.steps, "count")} hapa të kryer (${formatValue(p.percent, "percent")})${p.unknown ? `; ${formatValue(p.unknown, "count")} me gjendje të panjohur` : ""}`
        : `${d.label}: asnjë hap i përcaktuar`);
    }
    case "table": case "comparison": {
      const d = data as DatasetOf<"records">;
      out.push(d.label);
      return void out.push(...recordLines(d, component.fields, component.rows));
    }
    case "plot": {
      const d = data as DatasetOf<"records">;
      out.push(d.label);
      return void out.push(...recordLines(d, [component.category, component.value], component.rows));
    }
    case "timeline": {
      const d = data as DatasetOf<"steps">;
      return void out.push(`${d.label}: ${d.steps.map(s => `${STATE_MARK[s.state]} ${s.label}`).join(" ")}`);
    }
    case "diagram": {
      const d = data as DatasetOf<"graph">;
      const name = (key: string) => d.nodes.find(n => n.key === key)!.label;
      out.push(d.origin ? `${d.label} (${ORIGIN_TEXT[d.origin].toLocaleLowerCase("sq")})` : d.label);
      d.edges.forEach(e => out.push(`${name(e.from)} → ${name(e.to)}${e.label ? ` (${e.label})` : ""}`));
      // A step joined to nothing is still a step of the process.
      const joined = new Set(d.edges.flatMap(e => [e.from, e.to]));
      return d.nodes.filter(n => !joined.has(n.key)).forEach(n => out.push(n.label));
    }
    case "figure": {
      out.push(component.title);
      const label = (shape: Shape) => {
        const l = shape.label;
        if (!l) return null;
        if ("caption" in l) return l.caption;
        const source = surface.data[l.data];
        return source?.shape === "graph" ? source.nodes.find(n => n.key === l.key)?.label ?? null
          : source?.shape === "steps" ? source.steps.find(s => s.key === l.key)?.label ?? null : null;
      };
      const byId = new Map(component.shapes.map(s => [s.id, s]));
      const joined = new Set<string>();
      for (const shape of component.shapes) {
        if (shape.kind !== "connector") continue;
        const from = label(byId.get(shape.from)!), to = label(byId.get(shape.to)!), text = label(shape);
        joined.add(shape.from); joined.add(shape.to);
        if (from && to) out.push(`${from} → ${to}${text ? ` (${text})` : ""}`);
      }
      for (const shape of component.shapes) {
        const text = shape.kind === "connector" || joined.has(shape.id) ? null : label(shape);
        if (text) out.push(text);
      }
      return;
    }
    case "calculator": {
      // The values as the server computed them when it answered: a change made in the panel is not part of the record.
      const d = data as DatasetOf<"calculation">;
      out.push(`${d.label} (${calculationBasis(d)})`);
      d.inputs.forEach(i => out.push(`${i.label}: ${formatValue(i.value, i.unit, i.currency)} (${INPUT_ORIGIN_TEXT[i.origin]})`));
      d.outputs.forEach(o => out.push(`= ${o.label}: ${formatValue(o.value, o.unit, o.currency)}`));
      if (d.note) out.push(d.note);
      return void out.push(CALCULATION_NOTICE);
    }
    case "form": {
      const d = data as DatasetOf<"form">;
      out.push(d.label);
      d.fields.forEach(f => out.push(`${f.label}${f.required ? " (e detyrueshme)" : ""}: ${fieldValueText(f, d)}`));
      return void out.push(FORM_NOTICE);
    }
  }
}

/** One line of a surface's text form. `narrative`: the model's words (prose, a section heading) or the partial-data
 * notice, which a stored narrative reply keeps whole; every other line is the text form of data the blocks hold. */
export type SurfaceLine = { text: string; narrative: boolean; prose?: true };

/** The surface's lines in reading order, uncut. The surface must have passed readSurface. */
export function surfaceLines(surface: Surface): SurfaceLine[] {
  const byId = new Map(surface.components.map(c => [c.id, c]));
  const out: string[] = [];
  const words = new Map<number, "heading" | "prose">();
  const go = (id: string) => { const component = byId.get(id); if (component) componentText(component, surface, out, go, words); };
  go(surface.root);
  const lines: SurfaceLine[] = out.map((text, i) => !words.has(i) ? { text, narrative: false }
    : { text, narrative: true, ...(words.get(i) === "prose" ? { prose: true as const } : {}) });
  // As the panel's source line says it.
  if (Object.values(surface.data).some(d => d.provenance.partial)) lines.push({ text: "Të dhëna të paplota.", narrative: true });
  return lines;
}

/** Plain lines in reading order. The surface must have passed readSurface. */
export function surfaceText(surface: Surface): string {
  const out = surfaceLines(surface).map(line => line.text);
  // Cut only between lines, never inside a value, and say that something was left out.
  let text = "";
  for (const line of out) {
    if (text.length + line.length + 1 > TEXT_MAX - 2) return `${text}\n…`;
    text = text ? `${text}\n${line}` : line;
  }
  return text;
}
