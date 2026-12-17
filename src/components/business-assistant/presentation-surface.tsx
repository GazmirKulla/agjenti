"use client";

import { Calculator, OperationForm } from "./presentation-actions";
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type ReactNode } from "react";
import { COMPARE_CHOICES, LIMIT_CHOICES, PERIOD_CHOICES, type QueryChange } from "@/lib/business-assistant/interaction-change";
import { latestOnly, useInteraction, useViewReport } from "./interaction-adapter";
import { formattedCaption } from "@/lib/business-assistant/parse-reply";
import { paragraphs } from "./rich-prose";
import type { StreamedSections } from "./streamed-sections";
import { DataChart } from "@/components/charts/data-chart";
import { Results } from "./results-table";
import type { TableBlock } from "@/lib/business-assistant/blocks";
import { change, formatChange, formatMoment, formatValue } from "@/lib/presentation/format";
import { FIGURE, type Component, type Dataset, type DatasetOf, type QueryDescriptor, type Shape, type Surface } from "@/lib/presentation/protocol";
import { EVIDENCE_LABEL, labelWithEvidence, withMeasures } from "@/lib/presentation/fields";
import { Checklist, Collection, DiagramList, Donut, EntityDetail, ORIGIN, Progress } from "./presentation-rich";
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
/** The dataset's evidence class beside its label when it is not a verified record (from provenance, never from the label's text). */
const Evidence = ({ d }: { d: Dataset }) => d.provenance.evidence && EVIDENCE_LABEL[d.provenance.evidence]
  ? <small className="presentation-evidence" data-evidence={d.provenance.evidence}>{EVIDENCE_LABEL[d.provenance.evidence]}</small> : null;

function Metric({ c, s }: Props<"metric">) {
  const d = s.data[c.data] as DatasetOf<"scalar">;
  const delta = c.delta ? change(d.value, d.previous) : null;
  return <div className="assistant-block-metrics presentation-metric"><div>
    <span>{d.label}<Evidence d={d} /></span>
    {d.value === null && d.note ? <small>{d.note}</small> : <strong>{formatValue(d.value, d.unit, d.currency)}</strong>}
    {/* The reader's own note on a value (coverage that begins inside the period) is shown with it, not only for a missing value. */}
    {d.value !== null && d.note && <small className="presentation-partial">{d.note}</small>}
    {d.provenance.partial && d.value !== null && !d.note && <small className="presentation-partial">Nga të dhëna të paplota</small>}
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
  return <div className="assistant-block presentation-card presentation-chart"><Evidence d={d} /><DataChart data={{ title: d.label, kind: c.kind, categories: d.categories,
    series: d.series.map(x => ({ key: x.key, label: x.label, ...(x.tone ? { tone: x.tone } : {}), values: x.values })),
    ...(d.provenance.timezone ? { timezone: d.provenance.timezone } : {}) }} /></div>;
}

/** A distribution; choosing a part (a local control) shows its share and dims the others. */
function Status({ c, s }: Props<"status">) {
  const d = s.data[c.data] as DatasetOf<"distribution">;
  const [picked, setPicked] = useState<string | null>(null);
  const total = d.parts.reduce((sum, p) => sum + p.value, 0);
  const chosen = d.parts.find(p => p.key === picked);
  // Parts that can overlap (one customer, several interests) have no total and are not one bar: each is its own count.
  const overlapping = d.split === "overlapping";
  const max = Math.max(1, ...d.parts.map(p => p.value));
  return <section className="presentation-card" aria-label={d.label}>
    <span className="presentation-label">{d.label}{d.provenance.evidence && EVIDENCE_LABEL[d.provenance.evidence] && <small className="presentation-evidence" data-evidence={d.provenance.evidence}>{EVIDENCE_LABEL[d.provenance.evidence]}</small>}</span>
    {/* A total over a partial read is a lower bound, whatever the label says. */}
    {!overlapping && <strong className="presentation-figure">{d.provenance.partial && <small className="presentation-partial">të paktën </small>}{formatValue(total, "count")}</strong>}
    {!overlapping && <div className="presentation-bar" aria-hidden="true">{d.parts.map(p => <i key={p.key} data-dim={chosen && chosen.key !== p.key ? "" : undefined} style={{ flexGrow: p.value, background: PART_TONE[p.tone] }} />)}</div>}
    <ul className="presentation-legend" data-overlapping={overlapping ? "" : undefined}>{d.parts.map(p => <li key={p.key}>
      <button type="button" aria-pressed={picked === p.key} onClick={() => setPicked(picked === p.key ? null : p.key)}>
        <b style={{ background: PART_TONE[p.tone] }} aria-hidden="true" />{p.label}<span>{formatValue(p.value, "count")}</span></button>
      {overlapping && <i className="presentation-part-bar" aria-hidden="true"><i style={{ width: `${p.value / max * 100}%`, background: PART_TONE[p.tone] }} /></i>}</li>)}</ul>
    {overlapping && <small className="presentation-note">Një element mund të numërohet në disa pjesë, ndaj nuk ka total.</small>}
    {d.note && <small className="presentation-partial">{d.note}</small>}
    {!overlapping && <p className="presentation-detail" aria-live="polite">{chosen && total > 0 ? `${chosen.label}: ${formatValue(chosen.value, "count")} nga ${formatValue(total, "count")} (${formatValue(Math.round(chosen.value / total * 1000) / 10, "percent")})` : ""}</p>}
  </section>;
}

/** Records as a table; sort and filter (local controls the model chose) work on the rows already read, nothing more. */
function Table({ c, s }: Props<"table">) {
  const d = records(s, c.data);
  // Every currency of a money measure, no image links (presentation/fields.ts).
  const fields = withMeasures(d, c.fields);
  const tz = d.provenance.timezone;
  const [sortBy, setSortBy] = useState<string>("");
  const [descending, setDescending] = useState(true);
  const [query, setQuery] = useState("");
  const read = pickRows(d, c.rows);
  const needle = query.trim().toLocaleLowerCase("sq");
  const filtered = needle ? read.filter(r => fields.some(f => formatValue(r.values[f.key], f.type, f.currency, tz).toLocaleLowerCase("sq").includes(needle))) : read;
  const by = fields.find(f => f.key === sortBy);
  const rows = by ? [...filtered].sort((x, y) => {
    const a = x.values[by.key], b = y.values[by.key];
    const order = typeof a === "number" && typeof b === "number" ? a - b : String(a ?? "").localeCompare(String(b ?? ""), "sq");
    return descending ? -order : order;
  }) : filtered;
  const block: TableBlock = { type: "table", version: 1, title: d.label, partial: d.provenance.partial, total: needle ? rows.length : d.total,
    columns: fields.map(f => ({ key: f.key, label: labelWithEvidence(f, d), ...(f.type !== "text" && f.type !== "date" || f.align ? { numeric: true } : {}) })),
    rows: rows.map(r => ({ cells: Object.fromEntries(fields.map(f => [f.key, formatValue(r.values[f.key], f.type, f.currency, tz)])) })) };
  return <div className="presentation-table">
    {(c.sort || c.filter) && <div className="presentation-controls">
      {c.filter && <label className="presentation-filter">
        <span className="visually-hidden">Filtro rreshtat</span>
        <input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Filtro…" aria-describedby={`${c.id}-filter-note`} />
      </label>}
      {c.sort && <label>Rendit sipas <select value={sortBy} onChange={e => setSortBy(e.target.value)}>
        <option value="">Renditja e leximit</option>{fields.map(f => <option key={f.key} value={f.key}>{f.label}</option>)}</select></label>}
      {c.sort && sortBy && <button type="button" onClick={() => setDescending(!descending)} aria-label={descending ? "Rendit në rritje" : "Rendit në zbritje"}>{descending ? "↓" : "↑"}</button>}
    </div>}
    {c.filter && <small id={`${c.id}-filter-note`} className="presentation-note">Filtron vetëm {formatValue(read.length, "count")} rreshtat që u lexuan{d.total !== null && d.total > read.length ? `, jo të gjitha ${formatValue(d.total, "count")}` : ""}.</small>}
    {needle && !rows.length ? <p role="status" className="presentation-note">Asnjë rresht i lexuar nuk përputhet.</p> : <Results block={block} />}
  </div>;
}

function Comparison({ c, s }: Props<"comparison">) {
  const d = records(s, c.data);
  const title = d.fields.find(f => f.type === "text");
  return <section className="presentation-compare" aria-label={d.label}>{pickRows(d, c.rows).map(r =>
    <div key={r.handle} className="presentation-card">
      <strong>{title ? formatValue(r.values[title.key], "text") : r.handle}</strong>
      <dl>{withMeasures(d, c.fields).map(f =>
        <div key={f.key}><dt>{labelWithEvidence(f, d)}</dt><dd>{formatValue(r.values[f.key], f.type, f.currency, d.provenance.timezone)}</dd></div>)}</dl>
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
    <figcaption><span className="presentation-label">{d.label}</span>{!d.label.startsWith(val.label) && <small> · {val.label}</small>}<Evidence d={d} /></figcaption>
    <ol>{rows.map((r, i) => { const v = values[i];
      return <li key={r.handle} data-mark={c.mark}>
        <span title={formatValue(r.values[cat.key], cat.type, cat.currency, d.provenance.timezone)}>{formatValue(r.values[cat.key], cat.type, cat.currency, d.provenance.timezone)}</span>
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
    return { W, H, width, height: layers.length * (H + GY), pos, order: layers.flat() };
  }, [d]);
  const { W, H, width, height, pos, order } = layout;
  const clip = (t: string) => t.length > 22 ? `${t.slice(0, 21)}…` : t;
  return <figure className="presentation-card presentation-diagram" aria-label={d.label}>
    <figcaption><span className="presentation-label">{d.label}</span>
      {d.origin && <small className="presentation-origin" data-origin={d.origin}>{ORIGIN[d.origin]}</small>}</figcaption>
    {/* On a narrow screen the same graph as a list (CSS chooses); the drawing stays for wider ones. */}
    <DiagramList d={d} order={order} />
    {/* Drawn at most at its own size (one unit a pixel): a short graph is never scaled up to the card's width. */}
    <svg viewBox={`0 0 ${width} ${height}`} role="img" aria-label={d.label} style={{ maxWidth: width }}>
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

type Adjustable = Extract<Component, { type: "metric" | "chart" | "table" | "plot" }>;
/** A component whose dataset the server can read again: wrapped with its controls; any other renders as it is. */
function withQuery<C extends Adjustable>(c: C, s: Surface, render: (c: C, s: Surface) => ReactNode): ReactNode {
  const query = s.queries?.[c.data];
  return c.adjust && query ? <AdjustableView c={c} s={s} query={query} render={render} /> : render(c, s);
}

/** The read dataset that stands for the original: the same shape and, for money, the same currency. A money component
 * never switches currency: when the new read has none in its currency it shows nothing rather than another currency. */
export function matching(original: Dataset, read: Dataset[]): Dataset | null {
  const currency = (d: Dataset) => "currency" in d ? d.currency : undefined;
  const same = read.filter(d => d.shape === original.shape);
  return currency(original) ? same.find(d => currency(d) === currency(original)) ?? null : same.find(d => !currency(d)) ?? same[0] ?? null;
}

/** The other currencies of the same read: a money result is split by currency, and a change never shows one as the whole. */
export function otherCurrencies(original: Dataset, read: Dataset[]): Dataset[] {
  const currency = (d: Dataset) => "currency" in d ? d.currency : undefined;
  return currency(original) ? read.filter(d => d.shape === original.shape && currency(d) && currency(d) !== currency(original)) : [];
}

/**
 * Period, comparison and limit for an analytics dataset (Phase 3, read only). A change is read by the server with the
 * reply's own signed query; the result replaces the component's data here only. The stored reply, its text and what
 * the copy button copies stay the original answer; a reload shows the original again. A newer change always wins over
 * an older answer arriving late.
 */
function AdjustableView<C extends Adjustable>({ c, s, query, render }: { c: C; s: Surface; query: QueryDescriptor; render: (c: C, s: Surface) => ReactNode }) {
  const { slug, adapter } = useInteraction();
  // The view shown here becomes the next message's context only once its read came back (active-view.ts).
  const report = useViewReport();
  const owner = useId();
  useEffect(() => () => report?.({ type: "cleared", owner }), [report, owner]);
  const [change, setChange] = useState<QueryChange>({});
  const [state, setState] = useState<{ status: "idle" | "loading" | "error" | "empty" | "shown"; dataset?: Dataset; others?: Dataset[]; message?: string }>({ status: "idle" });
  const gate = useRef(latestOnly());
  const controller = useRef<AbortController | null>(null);
  useEffect(() => () => controller.current?.abort(), []);
  const original = s.data[c.data];
  const read = (next: QueryChange) => {
    setChange(next);
    if (!Object.keys(next).length) { gate.current.cancel(); controller.current?.abort(); setState({ status: "idle" }); report?.({ type: "cleared", owner }); return; }
    const current = gate.current.start();
    controller.current?.abort();
    controller.current = new AbortController();
    setState(current => ({ ...current, status: "loading" }));
    adapter(slug, { dataset: c.data, query, change: next }, controller.current.signal).then(result => {
      if (!current()) return; // a newer change is on its way: this answer is stale
      const found = result.status === "read" ? matching(original, result.datasets) : null;
      const others = result.status === "read" ? otherCurrencies(original, result.datasets) : [];
      if (result.status === "read" || result.status === "empty") report?.({ type: "applied", owner, view: { dataset: c.data, query, change: next } });
      setState(found ? { status: "shown", dataset: found, others }
        : { status: "empty", message: result.status === "read" || result.status === "empty"
          ? ("currency" in original && original.currency ? `Asnjë vlerë në ${original.currency} për këtë zgjedhje.` : "Asnjë e dhënë për këtë zgjedhje.")
          : "Kjo e dhënë nuk lexohet dot tani.", others });
    }).catch((error: unknown) => {
      if (!current() || (error as { name?: string })?.name === "AbortError") return;
      setState({ status: "error", message: error instanceof Error ? error.message : "Nuk u lexua. Provo përsëri." });
    });
  };
  const args = query.args;
  const periodValue = (choice: QueryChange) => `${choice.period}${choice.days ? `:${choice.days}` : ""}`;
  const currentPeriod = change.period ? periodValue(change) : periodValue({ period: String(args.period), days: typeof args.days === "number" ? args.days : Number(args.days) || undefined });
  const shown = state.status === "shown" && state.dataset ? { ...s, data: { ...s.data, [c.data]: state.dataset } } : s;
  // Rows picked for the original answer may not exist in another read: show every row of the new one.
  const component = state.status === "shown" && "rows" in c ? { ...c, rows: undefined } : c;
  return <div className="presentation-adjustable" aria-busy={state.status === "loading"}>
    <div className="presentation-controls" role="group" aria-label="Ndrysho të dhënat">
      {c.adjust!.includes("period") && <label><span className="visually-hidden">Periudha</span>
        <select value={currentPeriod} onChange={e => { const choice = PERIOD_CHOICES.find(p => periodValue(p.change) === e.target.value); if (choice) read({ ...change, ...choice.change }); }}>
          {!PERIOD_CHOICES.some(p => periodValue(p.change) === currentPeriod) && <option value={currentPeriod}>Periudha e përgjigjes</option>}
          {PERIOD_CHOICES.map(p => <option key={periodValue(p.change)} value={periodValue(p.change)}>{p.label}</option>)}</select></label>}
      {c.adjust!.includes("compare") && <label><span className="visually-hidden">Krahasimi</span>
        <select value={change.compare ?? String(args.compare ?? "none")} onChange={e => read({ ...change, compare: e.target.value as QueryChange["compare"] })}>
          {COMPARE_CHOICES.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}</select></label>}
      {c.adjust!.includes("limit") && args.group_by && <label>Shfaq <select value={String(change.limit ?? args.limit ?? 10)} onChange={e => read({ ...change, limit: Number(e.target.value) })}>
        {LIMIT_CHOICES.map(n => <option key={n} value={n}>{n}</option>)}</select></label>}
      {state.status === "loading" && <span className="presentation-note" role="status">Duke lexuar…</span>}
    </div>
    {state.status === "error" && <p role="alert" className="presentation-note">{state.message} <button type="button" onClick={() => read(change)}>Provo përsëri</button></p>}
    {state.status === "empty" && <p role="status" className="presentation-note">{state.message}</p>}
    {state.status === "shown" && <p className="presentation-note presentation-changed">Pamje e ndryshuar këtu: teksti i përgjigjes i përket zgjedhjes origjinale, dhe përgjigjja e ruajtur nuk ndryshon. <button type="button" onClick={() => read({})}>Kthe origjinalin</button></p>}
    {state.status === "empty" ? null : render(component as C, shown)}
    {/* The same read in its other currencies, each with the same component: its own rows, never the first one's. */}
    {(state.status === "shown" || state.status === "empty") && state.others?.map((d, i) => {
      const key = `${c.data}_other${i}`.slice(0, 48);
      return <div key={key}>{render({ ...c, data: key, ...("rows" in c ? { rows: undefined } : {}) } as C, { ...s, data: { ...s.data, [key]: d } })}</div>;
    })}
  </div>;
}

function Node({ id, s, byId }: { id: string; s: Surface; byId: Map<string, Component> }): ReactNode {
  const c = byId.get(id);
  if (!c) return null;
  const kids = () => "children" in c ? c.children.map(child => <Node key={child} id={child} s={s} byId={byId} />) : null;
  switch (c.type) {
    case "stack": return <div className="presentation-stack" data-direction={c.direction}>{kids()}</div>;
    case "grid": return <div className="presentation-grid" data-columns={c.columns}>{kids()}</div>;
    case "section": return c.collapsed && c.heading
      // A section of secondary detail, closed under its heading and opened in place.
      ? <Collapsible heading={c.heading} id={id} s={s} byId={byId}>{kids()}</Collapsible>
      : <section className="presentation-section">{c.heading && <h3>{c.heading}</h3>}<div className="presentation-stack" data-direction="vertical">{kids()}</div></section>;
    case "prose": return <Prose text={c.text} />;
    case "metric": return withQuery(c, s, (cc, ss) => <Metric c={cc} s={ss} />);
    case "chart": return withQuery(c, s, (cc, ss) => <Chart c={cc} s={ss} />);
    case "status": return <Status c={c} s={s} />;
    case "donut": return <Donut c={c} s={s} />;
    case "collection": return <Collection c={c} s={s} />;
    case "entity": return <EntityDetail c={c} s={s} />;
    case "checklist": return <Checklist c={c} s={s} />;
    case "progress": return <Progress c={c} s={s} />;
    case "table": return withQuery(c, s, (cc, ss) => <Table c={cc} s={ss} />);
    case "comparison": return <Comparison c={c} s={s} />;
    case "plot": return withQuery(c, s, (cc, ss) => <Plot c={cc} s={ss} />);
    case "timeline": return <Timeline c={c} s={s} />;
    case "diagram": return <Diagram c={c} s={s} />;
    case "figure": return <Figure c={c} s={s} />;
    case "calculator": return <Calculator dataset={s.data[c.data] as DatasetOf<"calculation">} name={c.data} />;
    case "form": return <OperationForm dataset={s.data[c.data] as DatasetOf<"form">} />;
  }
}

/** This reply's streamed sections (streamed-sections.ts): what was shown while it streamed, and the owner's choices. */
const Streamed = createContext<StreamedSections | null>(null);

/** Whether a section binds a dataset shown while streaming (by dataset id, the surface's own data keys). */
function holdsShown(shown: ReadonlySet<string> | undefined, id: string, s: Surface, byId: Map<string, Component>) {
  if (!shown?.size) return false;
  const visit = (cid: string, depth: number): boolean => {
    const c = byId.get(cid);
    if (!c || depth > 8) return false;
    if ("data" in c && typeof c.data === "string" && shown.has(c.data) && s.data[c.data]) return true;
    return "children" in c && c.children.some(child => visit(child, depth + 1));
  };
  return visit(id, 0);
}

/**
 * A closed section of secondary detail, opened in place. It starts open only when it holds data shown while this reply
 * streamed (this session); the owner's own choice, once made, wins from then on, also after a remount.
 */
function Collapsible({ heading, id, s, byId, children }: { heading: string; id: string; s: Surface; byId: Map<string, Component>; children: ReactNode }) {
  const streamed = useContext(Streamed);
  const key = `${s.root}/${id}`;
  const [open, setOpen] = useState(() => streamed?.open[key] ?? holdsShown(streamed?.shown, id, s, byId));
  return <details className="presentation-section presentation-collapsible" open={open}
    onToggle={e => { const now = e.currentTarget.open; setOpen(now); streamed?.remember(key, now); }}>
    <summary><h3>{heading}</h3></summary><div className="presentation-stack" data-direction="vertical">{children}</div></details>;
}

export function PresentationSurface({ surface, streamed }: { surface: Surface; streamed?: StreamedSections }) {
  return <Streamed.Provider value={streamed ?? null}><SurfaceBody surface={surface} /></Streamed.Provider>;
}

function SurfaceBody({ surface }: { surface: Surface }) {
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
