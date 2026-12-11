"use client";

import { useMemo, type ReactNode } from "react";
import { formattedCaption } from "@/lib/business-assistant/parse-reply";
import { paragraphs } from "./rich-prose";
import { DataChart } from "@/components/charts/data-chart";
import { Results } from "./results-table";
import type { TableBlock } from "@/lib/business-assistant/blocks";
import { change, formatChange, formatMoment, formatValue } from "@/lib/presentation/format";
import { FIGURE, type Component, type DatasetOf, type Shape, type Surface } from "@/lib/presentation/protocol";
import "./presentation-surface.css";

/**
 * Renders a surface that passed readSurface (prototype). Text is always a React text node; nothing is injected as
 * markup. Tables and charts are the Assistant's own components (Results, DataChart), so a version 2 surface looks
 * like the version 1 blocks around it.
 */
/** In a distribution every part must be told apart: the brand accent is green like success, so parts use info for it. */
const PART_TONE: Record<string, string> = { accent: "var(--info)", muted: "var(--ink-muted)", success: "var(--success)", warning: "var(--warning)", danger: "var(--danger)" };
const TONE: Record<string, string> = { accent: "var(--accent)", muted: "var(--ink-muted)", success: "var(--success)", warning: "var(--warning)", danger: "var(--danger)" };
type Props<T extends Component["type"]> = { c: Extract<Component, { type: T }>; s: Surface };
const records = (s: Surface, key: string) => s.data[key] as DatasetOf<"records">;
const pickRows = (d: DatasetOf<"records">, handles?: string[]) => handles ? handles.map(h => d.rows.find(r => r.handle === h)!) : d.rows;

function Metric({ c, s }: Props<"metric">) {
  const d = s.data[c.data] as DatasetOf<"scalar">;
  const delta = c.delta ? change(d.value, d.previous) : null;
  return <div className="assistant-block-metrics presentation-metric"><div>
    <span>{d.label}</span>
    {d.value === null && d.note ? <small>{d.note}</small> : <strong>{formatValue(d.value, d.unit, d.currency)}</strong>}
    {d.provenance.partial && d.value !== null && <small className="presentation-partial">Nga të dhëna të paplota</small>}
    {delta !== null && <small className="presentation-delta" data-direction={delta > 0 ? "up" : delta < 0 ? "down" : "flat"}>
      {formatChange(delta)} <span>nga periudha e mëparshme</span></small>}
    {delta !== null && d.previousNote && <small className="presentation-partial">{d.previousNote}</small>}
  </div></div>;
}

/** Prose the model wrote (formatted like any reply), or the server's notes: always text nodes. */
function Prose({ text }: { text: string }) {
  const rich = useMemo(() => formattedCaption(text), [text]);
  return rich ? <div className="assistant-rich-text presentation-prose">{paragraphs(rich.parts)}</div> : <p className="presentation-prose">{text}</p>;
}

/** A series through the shared chart, which has its own chart/table switch and expanded view. */
function Chart({ c, s }: Props<"chart">) {
  const d = s.data[c.data] as DatasetOf<"series">;
  return <div className="assistant-block presentation-card presentation-chart"><DataChart data={{ title: d.label, kind: c.kind, categories: d.categories,
    series: d.series.map(x => ({ key: x.key, label: x.label, ...(x.tone ? { tone: x.tone } : {}), values: x.values })),
    ...(d.provenance.timezone ? { timezone: d.provenance.timezone } : {}) }} /></div>;
}

function Status({ c, s }: Props<"status">) {
  const d = s.data[c.data] as DatasetOf<"distribution">;
  const total = d.parts.reduce((sum, p) => sum + p.value, 0);
  return <section className="presentation-card" aria-label={d.label}>
    <span className="presentation-label">{d.label}</span>
    {/* A total over a partial read is a lower bound, whatever the label says. */}
    <strong className="presentation-figure">{d.provenance.partial && <small className="presentation-partial">të paktën </small>}{formatValue(total, "count")}</strong>
    <div className="presentation-bar" aria-hidden="true">{d.parts.map(p => <i key={p.key} style={{ flexGrow: p.value, background: PART_TONE[p.tone] }} />)}</div>
    <ul className="presentation-legend">{d.parts.map(p => <li key={p.key}><b style={{ background: PART_TONE[p.tone] }} aria-hidden="true" />{p.label}<span>{formatValue(p.value, "count")}</span></li>)}</ul>
  </section>;
}

function Table({ c, s }: Props<"table">) {
  const d = records(s, c.data);
  const fields = c.fields.map(k => d.fields.find(f => f.key === k)!);
  const rows = pickRows(d, c.rows);
  const block: TableBlock = { type: "table", version: 1, title: d.label, partial: d.provenance.partial, total: d.total,
    columns: fields.map(f => ({ key: f.key, label: f.label, ...(f.type !== "text" || f.align ? { numeric: true } : {}) })),
    rows: rows.map(r => ({ cells: Object.fromEntries(fields.map(f => [f.key, formatValue(r.values[f.key], f.type, f.currency)])) })) };
  return <Results block={block} />;
}

function Comparison({ c, s }: Props<"comparison">) {
  const d = records(s, c.data);
  const title = d.fields.find(f => f.type === "text");
  return <section className="presentation-compare" aria-label={d.label}>{pickRows(d, c.rows).map(r =>
    <div key={r.handle} className="presentation-card">
      <strong>{title ? formatValue(r.values[title.key], "text") : r.handle}</strong>
      <dl>{c.fields.map(k => { const f = d.fields.find(x => x.key === k)!;
        return <div key={k}><dt>{f.label}</dt><dd>{formatValue(r.values[f.key], f.type, f.currency)}</dd></div>; })}</dl>
    </div>)}</section>;
}

/** Marks for one numeric field of bound rows. The scale comes from the data; the composition never sets it. */
function Plot({ c, s }: Props<"plot">) {
  const d = records(s, c.data);
  const cat = d.fields.find(f => f.key === c.category)!, val = d.fields.find(f => f.key === c.value)!;
  const rows = pickRows(d, c.rows);
  const values = rows.map(r => typeof r.values[val.key] === "number" ? r.values[val.key] as number : null);
  const lo = Math.min(0, ...values.filter((v): v is number => v !== null)), hi = Math.max(1, ...values.filter((v): v is number => v !== null));
  const at = (v: number) => ((v - lo) / (hi - lo)) * 100;
  return <figure className="presentation-card presentation-plot" aria-label={`${d.label}: ${val.label}`}>
    {/* The field is named only when the dataset's label does not already name it. */}
    <figcaption><span className="presentation-label">{d.label}</span>{!d.label.startsWith(val.label) && <small> · {val.label}</small>}</figcaption>
    <ol>{rows.map((r, i) => { const v = values[i];
      return <li key={r.handle} data-mark={c.mark}>
        <span title={formatValue(r.values[cat.key], cat.type, cat.currency)}>{formatValue(r.values[cat.key], cat.type, cat.currency)}</span>
        <span className="presentation-track" aria-hidden="true">{v !== null && <>
          {c.mark !== "dot" && <i className="presentation-stem" style={{ insetInlineStart: `${at(Math.max(lo, 0))}%`, width: `${at(v) - at(Math.max(lo, 0))}%` }} />}
          {c.mark !== "bar" && <b className="presentation-dot" style={{ insetInlineStart: `${at(v)}%` }} />}
        </>}</span>
        <strong>{formatValue(v, val.type, val.currency)}</strong>
      </li>; })}</ol>
  </figure>;
}

function Timeline({ c, s }: Props<"timeline">) {
  const d = s.data[c.data] as DatasetOf<"steps">;
  const state = { done: "Kryer", current: "Tani", pending: "Në pritje", failed: "Dështoi" } as const;
  return <section className="presentation-card" aria-label={d.label}>
    <span className="presentation-label">{d.label}</span>
    <ol className="presentation-steps">{d.steps.map(x => <li key={x.key} data-state={x.state}><span>{x.label}</span><small>{state[x.state]}</small></li>)}</ol>
  </section>;
}

/** Layers from the start: each node sits one layer below its deepest parent. Edges back up a layer are drawn too. */
function Diagram({ c, s }: Props<"diagram">) {
  const d = s.data[c.data] as DatasetOf<"graph">;
  const layout = useMemo(() => {
    const depth = new Map(d.nodes.map(n => [n.key, 0]));
    for (let pass = 0; pass < d.nodes.length; pass++)
      for (const e of d.edges) if (e.from !== e.to && depth.get(e.to)! < depth.get(e.from)! + 1 && depth.get(e.from)! + 1 < d.nodes.length) depth.set(e.to, depth.get(e.from)! + 1);
    const layers: string[][] = [];
    for (const n of d.nodes) (layers[depth.get(n.key)!] ??= []).push(n.key);
    const W = 168, H = 46, GX = 16, GY = 40;
    const width = Math.max(...layers.map(l => l.length)) * (W + GX) + GX;
    const pos = new Map<string, { x: number; y: number }>();
    layers.forEach((layer, li) => layer.forEach((key, i) => {
      const span = layer.length * (W + GX) - GX;
      pos.set(key, { x: (width - span) / 2 + i * (W + GX), y: GY / 2 + li * (H + GY) });
    }));
    return { W, H, width, height: layers.length * (H + GY), pos };
  }, [d]);
  const { W, H, width, height, pos } = layout;
  const clip = (t: string) => t.length > 22 ? `${t.slice(0, 21)}…` : t;
  return <figure className="presentation-card presentation-diagram" aria-label={d.label}>
    <figcaption className="presentation-label">{d.label}</figcaption>
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={d.label}>
      <defs><marker id={`arrow-${c.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="7" markerHeight="7" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="var(--ink-muted)" /></marker></defs>
      {d.edges.map((e, i) => { const a = pos.get(e.from)!, b = pos.get(e.to)!;
        const x1 = a.x + W / 2, y1 = a.y + H, x2 = b.x + W / 2, y2 = b.y;
        return <g key={i}><line x1={x1} y1={y1} x2={x2} y2={y2 - 2} stroke="var(--ink-muted)" strokeWidth="1.4" markerEnd={`url(#arrow-${c.id})`} />
          {e.label && <text x={(x1 + x2) / 2 + 6} y={(y1 + y2) / 2 + 4} className="presentation-edge-label">{e.label}</text>}</g>; })}
      {d.nodes.map(n => { const p = pos.get(n.key)!;
        const tone = n.kind === "start" || n.kind === "end" ? "accent" : n.kind === "condition" ? "warning" : n.kind === "handoff" ? "danger" : n.kind === "confirm" ? "success" : "muted";
        return <g key={n.key}><title>{n.label}</title>
          <rect x={p.x} y={p.y} width={W} height={H} rx={n.kind === "condition" ? 4 : 12} fill={`color-mix(in srgb, ${TONE[tone]} 14%, var(--paper))`} stroke={TONE[tone]} />
          <text x={p.x + W / 2} y={p.y + H / 2 + 4} textAnchor="middle" className="presentation-node-label">{clip(n.label)}</text></g>; })}
    </svg>
    <details><summary>Shiko si tekst</summary><ul>{d.edges.map((e, i) =>
      <li key={i}>{d.nodes.find(n => n.key === e.from)!.label} → {d.nodes.find(n => n.key === e.to)!.label}{e.label ? ` (${e.label})` : ""}</li>)}</ul></details>
  </figure>;
}

function shapeLabel(shape: Shape, s: Surface): string | null {
  const l = shape.label;
  if (!l) return null;
  if ("caption" in l) return l.caption;
  const d = s.data[l.data];
  return d?.shape === "graph" ? d.nodes.find(n => n.key === l.key)?.label ?? null : d?.shape === "steps" ? d.steps.find(x => x.key === l.key)?.label ?? null : null;
}

/** Free geometry in a fixed 100×60 space. Connectors join shapes by id; the renderer finds where they touch. */
function Figure({ c, s }: Props<"figure">) {
  const byId = new Map(c.shapes.map(x => [x.id, x]));
  const center = (x: Shape) => "w" in x ? { x: x.x + x.w / 2, y: x.y + x.h / 2, w: x.w, h: x.h } : "x" in x ? { x: x.x, y: x.y, w: 0, h: 0 } : { x: 0, y: 0, w: 0, h: 0 };
  /** Where the line from a shape's centre towards a point leaves its box. */
  const edge = (from: ReturnType<typeof center>, to: { x: number; y: number }) => {
    const dx = to.x - from.x, dy = to.y - from.y;
    if (!from.w || (!dx && !dy)) return from;
    const t = Math.min(from.w / 2 / Math.abs(dx || 1e-9), from.h / 2 / Math.abs(dy || 1e-9));
    return { x: from.x + dx * t, y: from.y + dy * t };
  };
  const words = (text: string, width: number) => {
    const max = Math.max(6, Math.floor(width / 1.1));
    const lines: string[] = [];
    for (const word of text.split(" ")) {
      const last = lines[lines.length - 1];
      if (last !== undefined && (last + " " + word).length <= max) lines[lines.length - 1] = `${last} ${word}`; else lines.push(word);
    }
    return lines.slice(0, 3);
  };
  return <figure className="presentation-card presentation-figure-block" aria-label={c.title}>
    <figcaption className="presentation-label">{c.title}</figcaption>
    <div className="presentation-figure-scroll"><svg viewBox={`0 0 ${FIGURE.width} ${FIGURE.height}`} role="img" aria-label={c.title}>
      <defs><marker id={`fig-${c.id}`} viewBox="0 0 10 10" refX="9" refY="5" markerWidth="4" markerHeight="4" orient="auto-start-reverse"><path d="M0 0 10 5 0 10z" fill="var(--ink-muted)" /></marker></defs>
      {c.shapes.map(x => {
        if (x.kind !== "connector") return null;
        const a = center(byId.get(x.from)!), b = center(byId.get(x.to)!);
        const p = edge(a, b), q = edge(b, a), text = shapeLabel(x, s);
        return <g key={x.id}><line x1={p.x} y1={p.y} x2={q.x} y2={q.y} stroke="var(--ink-muted)" strokeWidth=".45" strokeDasharray={x.dashed ? "1.4 1" : undefined} markerEnd={`url(#fig-${c.id})`} />
          {text && (() => {
            // Beside the line, not on it: offset along the normal, to the side above the line.
            const dx = q.x - p.x, dy = q.y - p.y, length = Math.hypot(dx, dy) || 1;
            const nx = -dy / length, ny = dx / length, side = ny > 0 ? -1 : 1, gap = 2.2;
            return <text x={(p.x + q.x) / 2 + nx * gap * side} y={(p.y + q.y) / 2 + ny * gap * side + .6} textAnchor="middle" className="presentation-figure-caption">{text}</text>;
          })()}</g>;
      })}
      {c.shapes.map(x => {
        if (x.kind === "connector") return null;
        const text = shapeLabel(x, s);
        if (x.kind === "text") return text && <text key={x.id} x={x.x} y={x.y} className="presentation-figure-text">{text}</text>;
        const fill = `color-mix(in srgb, ${TONE[x.tone]} 16%, var(--paper))`;
        const lines = text ? words(text, x.w) : [];
        return <g key={x.id}>{text && <title>{text}</title>}
          {x.kind === "box" ? <rect x={x.x} y={x.y} width={x.w} height={x.h} rx={x.round ? 2.2 : .6} fill={fill} stroke={TONE[x.tone]} strokeWidth=".4" />
            : <ellipse cx={x.x + x.w / 2} cy={x.y + x.h / 2} rx={x.w / 2} ry={x.h / 2} fill={fill} stroke={TONE[x.tone]} strokeWidth=".4" />}
          {lines.map((line, i) => <text key={i} x={x.x + x.w / 2} y={x.y + x.h / 2 + (i - (lines.length - 1) / 2) * 2.5 + .7} textAnchor="middle" className="presentation-figure-text">{line}</text>)}
        </g>;
      })}
    </svg></div>
  </figure>;
}

function Node({ id, s, byId }: { id: string; s: Surface; byId: Map<string, Component> }): ReactNode {
  const c = byId.get(id);
  if (!c) return null;
  const kids = () => "children" in c ? c.children.map(child => <Node key={child} id={child} s={s} byId={byId} />) : null;
  switch (c.type) {
    case "stack": return <div className="presentation-stack" data-direction={c.direction}>{kids()}</div>;
    case "grid": return <div className="presentation-grid" data-columns={c.columns}>{kids()}</div>;
    case "section": return <section className="presentation-section">{c.heading && <h3>{c.heading}</h3>}<div className="presentation-stack" data-direction="vertical">{kids()}</div></section>;
    case "prose": return <Prose text={c.text} />;
    case "metric": return <Metric c={c} s={s} />;
    case "chart": return <Chart c={c} s={s} />;
    case "status": return <Status c={c} s={s} />;
    case "table": return <Table c={c} s={s} />;
    case "comparison": return <Comparison c={c} s={s} />;
    case "plot": return <Plot c={c} s={s} />;
    case "timeline": return <Timeline c={c} s={s} />;
    case "diagram": return <Diagram c={c} s={s} />;
    case "figure": return <Figure c={c} s={s} />;
  }
}

export function PresentationSurface({ surface }: { surface: Surface }) {
  const byId = useMemo(() => new Map(surface.components.map(c => [c.id, c])), [surface]);
  const sources = Object.values(surface.data).map(d => d.provenance);
  const synthetic = sources.some(p => p.synthetic);
  const read = sources.map(p => p.generatedAt).filter((t): t is string => !!t).sort()[0];
  return <div className="presentation-surface" data-narrative={surface.narrative ? "" : undefined}>
    <Node id={surface.root} s={surface} byId={byId} />
    <small className="presentation-source">{synthetic && <b>Të dhëna sintetike · </b>}{sources.some(p => p.partial) && "Të dhëna të paplota · "}
      {read ? `Lexuar: ${formatMoment(read, sources[0].timezone)}` : "Koha e leximit nuk u ruajt"}</small>
  </div>;
}
