/**
 * Version 1 Assistant blocks (metrics, table, chart) read as a version 2 surface, so stored messages keep rendering
 * when the protocol replaces them. Nothing is rewritten in storage. Version 1 did not record when its data was read,
 * so the provenance says so (generatedAt null) instead of inventing a time.
 */
import type { DataBlock } from "@/lib/business-assistant/blocks";
import type { Component, Dataset, Surface } from "./protocol";
import { SURFACE_VERSION } from "./protocol";

export function upcastBlocks(blocks: DataBlock[], businessId: string): Surface | null {
  blocks = blocks.filter(block => block.type !== "surface");
  if (!blocks.length) return null;
  const provenance = { reader: "assistant.blocks.v1", businessId, generatedAt: null, partial: false };
  const data: Record<string, Dataset> = {};
  const components: Component[] = [];
  const children: string[] = [];
  blocks.forEach((block, b) => {
    if (block.type === "metrics") {
      const metrics: string[] = [];
      block.items.forEach((item, i) => {
        const key = `b${b}_m${i}`;
        data[key] = { shape: "scalar", provenance, label: item.label, unit: "count", value: item.value, ...(item.note ? { note: item.note } : {}) };
        components.push({ id: key, type: "metric", data: key, delta: false });
        metrics.push(key);
      });
      components.push({ id: `b${b}_g`, type: "grid", columns: metrics.length >= 4 ? 4 : metrics.length === 3 ? 3 : 2, children: metrics.slice(0, 12) });
      // The block's title: a heading when it fits one (no digits), else a line of text, so it is never dropped.
      const titled = !/\p{Nd}/u.test(block.title);
      if (!titled) components.push({ id: `b${b}_t`, type: "prose", text: block.title });
      components.push({ id: `b${b}`, type: "section", ...(titled ? { heading: block.title } : {}), children: titled ? [`b${b}_g`] : [`b${b}_t`, `b${b}_g`] });
    } else if (block.type === "table") {
      const key = `b${b}_t`;
      const fields = block.columns.map(c => ({ key: `c_${c.key}`.toLowerCase().replace(/[^a-z0-9_]/g, "_").slice(0, 48), label: c.label, type: "text" as const,
        ...(c.numeric ? { align: "end" as const } : {}) }));
      data[key] = { shape: "records", provenance: { ...provenance, partial: block.partial }, label: block.title, entity: "product", total: block.total,
        fields, rows: block.rows.map((row, r) => ({ handle: `r${r + 1}`, id: row.ref?.id ?? "00000000-0000-4000-8000-000000000000",
          values: Object.fromEntries(block.columns.map((c, i) => [fields[i].key, row.cells[c.key] ?? null])) })) };
      components.push({ id: `b${b}`, type: "table", data: key, fields: fields.map(f => f.key) });
    } else if (block.type === "chart") {
      const key = `b${b}_c`;
      data[key] = { shape: "series", provenance: { ...provenance, ...(block.chart.timezone ? { timezone: block.chart.timezone } : {}) }, label: block.chart.title, unit: "count",
        categories: block.chart.categories.map((c, i) => ({ key: `k${i}`, label: c.label })),
        series: block.chart.series.map((s, i) => ({ key: `s${i}`, label: s.label, ...(s.tone ? { tone: s.tone } : {}), values: [...s.values] })) };
      components.push({ id: `b${b}`, type: "chart", data: key, kind: block.chart.kind === "line" ? "line" : "bar" });
    }
    children.push(`b${b}`);
  });
  components.unshift({ id: "root", type: "stack", direction: "vertical", children });
  return { type: "surface", version: SURFACE_VERSION, root: "root", components, data };
}
