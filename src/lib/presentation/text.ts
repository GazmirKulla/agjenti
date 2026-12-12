/**
 * The text form of a validated surface: what history, copying, the model's next input and any client without the
 * renderer show. It is built from the same bindings and the same formatter as the web, so every value the owner
 * sees in the panel appears here with its unit, in the same order.
 */
import { change, formatChange, formatValue } from "./format";
import type { Component, DatasetOf, Shape, Surface } from "./protocol";

const STATE_MARK = { done: "✓", current: "→", pending: "○", failed: "✕" } as const;
export const TEXT_MAX = 8000;

function recordLines(dataset: DatasetOf<"records">, fields: string[], rows: string[] | undefined) {
  const picked = rows ? rows.map(h => dataset.rows.find(r => r.handle === h)!) : dataset.rows;
  const defs = fields.map(key => dataset.fields.find(f => f.key === key)!);
  const lines = picked.map(row => defs.map(f => `${f.label}: ${formatValue(row.values[f.key], f.type, f.currency)}`).join(" · "));
  const total = dataset.total ?? dataset.rows.length;
  if (total > picked.length) lines.push(`(${picked.length} nga ${formatValue(total, "count")})`);
  return lines;
}

function componentText(component: Component, surface: Surface, out: string[], go: (id: string) => void) {
  const data = "data" in component ? surface.data[component.data] : undefined;
  switch (component.type) {
    case "stack": case "grid": return component.children.forEach(go);
    case "section": if (component.heading) out.push(component.heading); return component.children.forEach(go);
    case "prose": return void out.push(component.text);
    case "metric": {
      const d = data as DatasetOf<"scalar">;
      const delta = component.delta ? formatChange(change(d.value, d.previous)) : null;
      // The notes go with the number, as on the card: a coverage limit or why there is no comparison.
      const notes = [d.value !== null && d.note, !delta && d.previousNote].filter(Boolean).join(" ");
      return void out.push(`${d.label}: ${d.value === null && d.note ? d.note : formatValue(d.value, d.unit, d.currency)}${delta ? ` (${delta} nga periudha e mëparshme)` : ""}${notes ? ` (${notes})` : ""}`);
    }
    case "chart": {
      const d = data as DatasetOf<"series">;
      out.push(d.label);
      return d.categories.forEach((c, i) => out.push(`${c.label}: ${d.series.map(s => `${d.series.length > 1 ? `${s.label} ` : ""}${formatValue(s.values[i], d.unit, d.currency)}`).join(" · ")}`));
    }
    case "status": {
      const d = data as DatasetOf<"distribution">;
      return void out.push(`${d.label}: ${d.parts.map(p => `${p.label} ${formatValue(p.value, "count")}`).join(" · ")}`);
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
      out.push(d.label);
      return d.edges.forEach(e => out.push(`${name(e.from)} → ${name(e.to)}${e.label ? ` (${e.label})` : ""}`));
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
  }
}

/** Plain lines in reading order. The surface must have passed readSurface. */
export function surfaceText(surface: Surface): string {
  const byId = new Map(surface.components.map(c => [c.id, c]));
  const out: string[] = [];
  const go = (id: string) => { const component = byId.get(id); if (component) componentText(component, surface, out, go); };
  go(surface.root);
  // As the panel's source line says it.
  if (Object.values(surface.data).some(d => d.provenance.partial)) out.push("Të dhëna të paplota.");
  // Cut only between lines, never inside a value, and say that something was left out.
  let text = "";
  for (const line of out) {
    if (text.length + line.length + 1 > TEXT_MAX - 2) return `${text}\n…`;
    text = text ? `${text}\n${line}` : line;
  }
  return text;
}
