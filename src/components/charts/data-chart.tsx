"use client";
import { timezoneLabel } from "@/lib/dates/timezone-label";
import { Modal } from "@/components/modal/modal";
import { useEffect, useId, useState } from "react";
import { readChart, type ChartData } from "@/lib/charts/model";
import { formatNumber } from "@/lib/numbers/format";
import "./data-chart.css";

const colors = ["var(--accent)", "var(--ink-muted)", "var(--danger)", "var(--warning)", "var(--success)", "var(--line-strong)"];
const shown = (value: number | null) => value === null ? "E padisponueshme" : formatNumber(value, 2);
/** One renderer for pages and saved Assistant blocks. No fetching, authorization or business logic. */
export function DataChart({ data, compact = false, expandable = true }: { data: ChartData; compact?: boolean; expandable?: boolean }) {
  const id = useId();
  const [selected, setSelected] = useState<string | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [view, setView] = useState<"chart" | "table">("chart");
  const narrow = useNarrow();
  const chart = readChart(data);
  if (!chart) return <p role="status">Grafiku nuk disponohet.</p>;
  const { categories, series } = chart;
  const palette = series.map((s, i) => s.tone ? `var(--${s.tone === "muted" ? "ink-muted" : s.tone})` : colors[i]);
  const n = categories.length;
  const values = series.flatMap(s => s.values).filter((v): v is number => v !== null);
  const totals = categories.map((_, i) => series.reduce((sum, s) => sum + (s.values[i] ?? 0), 0));
  const highest = Math.max(1, ...(chart.kind === "stacked" ? totals : values));
  // Counts get whole-number ticks (0, 2, 4, 6, 8), not 1.75 or 5.25: the top is rounded up to four whole steps.
  const whole = values.every(Number.isInteger);
  const max = whole ? Math.ceil(highest / 4) * 4 : highest;
  const left = 52, right = 712, top = 20, base = 200, step = (right - left) / Math.max(n, 1);
  const x = (i: number) => left + step * (i + .5);
  const y = (v: number) => base - (v / max) * (base - top);
  const selectedIndex = categories.findIndex(c => c.key === selected);
  // As many labels as fit their width: about 6.3 units a character at 11px (13.4 at the phone size), plus a gap.
  const longest = Math.max(1, ...categories.map(c => c.label.length));
  const charWidth = narrow ? 13.4 : 6.3;
  // On a phone a label at the edge is anchored inwards and takes about one and a half widths: give each that room.
  const fit = Math.max(2, Math.floor((right - left) / (longest * charWidth * (narrow ? 1.5 : 1) + 16)));
  // Centred under its point, unless that would cut it at the edge of the drawing (0–740).
  const anchor = (at: number, width: number) => at - width / 2 < 0 ? "start" : at + width / 2 > 740 ? "end" : "middle";
  const ticks = axisTicks(n, Math.min(narrow ? 4 : 7, fit));
  const detail = selectedIndex < 0 ? null : `${categories[selectedIndex].label}: ${series.map(s => `${s.label} ${shown(s.values[selectedIndex])}`).join(" · ")}`;
  const summary = !n ? "Asnjë e dhënë në këtë periudhë." : !values.length ? "Të dhënat nuk disponohen për këtë periudhë." : values.every(v => v === 0) ? "Asnjë aktivitet i regjistruar në këtë periudhë." : null;
  return <section className={`data-chart${compact ? " data-chart-compact" : ""}`} aria-label={chart.title}>
    {!compact && <header><strong>{chart.title}</strong><div className="data-chart-actions">
      {n > 0 && <div className="data-chart-views" role="group" aria-label="Pamja e të dhënave">
        <button type="button" aria-pressed={view === "chart"} onClick={() => setView("chart")}>Grafik</button>
        <button type="button" aria-pressed={view === "table"} onClick={() => setView("table")}>Tabelë</button>
      </div>}
      {expandable && <button type="button" className="data-chart-expand" aria-haspopup="dialog" onClick={() => setExpanded(true)}>Zgjero</button>}
    </div></header>}
    {chart.timezone && !compact && <small>{timezoneLabel(chart.timezone)}</small>}
    {view === "chart" && <div className="data-chart-legend">{series.map((s, i) => <span key={s.key}><i style={{ background: palette[i] }} aria-hidden="true" />{s.label}</span>)}</div>}
    {summary && <p role="status">{summary}</p>}
    {view === "chart" && n > 0 && values.length > 0 && <svg viewBox="0 0 740 240" role="img" aria-labelledby={`${id}-title`}>
      <title id={`${id}-title`}>{chart.title}</title>
      {[0, 1, 2, 3, 4].map(t => <g key={t}><line x1={left} x2={right} y1={y(max * t / 4)} y2={y(max * t / 4)} stroke="var(--line)" /><text x={left - 8} y={y(max * t / 4) + 4} textAnchor="end">{formatNumber(max * t / 4, 2)}</text></g>)}
      {chart.kind === "line" && series.map((s, si) => {
        // Missing values break the path rather than implying zero or continuity.
        let previous = false;
        const path = s.values.map((v, i) => {
          if (v === null) { previous = false; return ""; }
          const command = previous ? "L" : "M"; previous = true;
          return `${command}${x(i)},${y(v)}`;
        }).join(" ");
        return <g key={s.key}><path d={path} stroke={palette[si]} strokeWidth="2.5" fill="none" />{s.values.map((v, i) => v === null ? null : <circle key={i} cx={x(i)} cy={y(v)} r={n > 90 ? 1.5 : 3} fill={palette[si]} />)}</g>;
      })}
      {categories.map((c, i) => {
        let stacked = 0;
        const description = `${c.label}: ${series.map(s => `${s.label} ${shown(s.values[i])}`).join(" · ")}`;
        return <g key={c.key} onPointerEnter={() => !compact && setSelected(c.key)}>
          <title>{description}</title>
          {chart.kind !== "line" && series.map((s, si) => {
            const value = s.values[i];
            const bottom = stacked; stacked += value ?? 0;
            const width = step * .7 / (chart.kind === "bar" ? series.length : 1);
            return value === null || value === 0 ? null : <rect key={s.key} x={x(i) - step * .35 + (chart.kind === "bar" ? si * width : 0)} y={y(chart.kind === "stacked" ? stacked : value)} width={Math.max(.5, width - 1)} height={y(chart.kind === "stacked" ? bottom : 0) - y(chart.kind === "stacked" ? stacked : value)} fill={palette[si]} />;
          })}
          <rect x={left + i * step} y={top} width={step} height={base - top} fill="transparent" />
          {ticks.has(i) && <text x={x(i)} y={224} textAnchor={anchor(x(i), c.label.length * charWidth)}>{c.label}</text>}
        </g>;
      })}
    </svg>}
    {!compact && n > 0 && view === "chart" && <><label className="data-chart-picker">Shiko vlerat <select value={selectedIndex < 0 ? "" : selected ?? ""} onChange={e => setSelected(e.target.value)}><option value="">Zgjidh një pikë</option>{categories.map(c => <option key={c.key} value={c.key}>{c.label}</option>)}</select></label><p className="data-chart-detail" aria-live="polite">{detail ?? "Zgjidh një pikë për të parë vlerat."}</p></>}
    {/* Always in the markup (the values without the chart), shown when the table view is chosen. */}
    {!compact && n > 0 && <div className="data-chart-table" hidden={view !== "table"} tabIndex={0} role="region" aria-label={`${chart.title}: të dhënat`}><table><caption>{chart.title}</caption><thead><tr><th scope="col">Periudha / kategoria</th>{series.map(s => <th key={s.key} scope="col">{s.label}</th>)}</tr></thead><tbody>{categories.map((c, i) => <tr key={c.key}><th scope="row">{c.label}</th>{series.map(s => <td key={s.key}>{shown(s.values[i])}</td>)}</tr>)}</tbody></table></div>}
    {chart.note && <small>{chart.note}</small>}
    {expanded && <Modal title={chart.title} size="lg" onClose={() => setExpanded(false)}><DataChart data={chart} expandable={false} /></Modal>}
  </section>;
}

/**
 * Which category labels the axis shows: about `count` of them evenly, always the first and the last; a regular label
 * too close to the last one gives way to it, so two labels never overlap at the end of the axis.
 */
export function axisTicks(n: number, count: number): Set<number> {
  if (n <= 0) return new Set();
  const stride = Math.max(1, Math.ceil(n / count));
  const ticks = new Set<number>();
  for (let i = 0; i < n; i += stride) ticks.add(i);
  const last = n - 1;
  const before = [...ticks].filter(i => i < last).pop();
  if (before !== undefined && before > 0 && last - before < stride) ticks.delete(before);
  ticks.add(last);
  return ticks;
}

/** Whether the chart is shown on a narrow screen (phones), where fewer, larger labels stay readable. */
function useNarrow() {
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const query = window.matchMedia("(max-width: 760px)");
    const update = () => setNarrow(query.matches);
    update();
    query.addEventListener("change", update);
    return () => query.removeEventListener("change", update);
  }, []);
  return narrow;
}
