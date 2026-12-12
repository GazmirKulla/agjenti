"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type KeyboardEvent } from "react";
import { FallbackImage } from "@/components/dashboard/fallback-image";
import { formatValue } from "@/lib/presentation/format";
import {
  cardFields, checklistProgress, detailSections, entityPath, EVIDENCE_LABEL, evidenceOf, imageField, safeImage, shareOf, statusField, subtitleField, titleField,
  type RecordField,
} from "@/lib/presentation/fields";
import { LIMITS, type Component, type DatasetOf, type Surface } from "@/lib/presentation/protocol";
import { useInteraction } from "./interaction-adapter";
import "./presentation-rich.css";

/**
 * Phase 4a components: slices of a whole, entity cards in a collection, one entity in detail, a checklist and its
 * progress. Every value comes from a bound dataset through the shared formatter; text is always a text node; links
 * are built from a fixed table of dashboard pages and only for rows the reader marked as the business's own records.
 * Nothing here writes: the only state is local (a chosen slice, a scroll position, an opened section).
 */
type Props<T extends Component["type"]> = { c: Extract<Component, { type: T }>; s: Surface };
type Records = DatasetOf<"records">;
type Row = Records["rows"][number];

/** Slices must be told apart; the brand accent is green like success, so a part uses info for it (as the status bar). */
const PART_TONE: Record<string, string> = { accent: "var(--info)", muted: "var(--ink-muted)", success: "var(--success)", warning: "var(--warning)", danger: "var(--danger)" };

function Evidence({ value }: { value?: keyof typeof EVIDENCE_LABEL }) {
  const label = value ? EVIDENCE_LABEL[value] : null;
  return label ? <small className="presentation-evidence" data-evidence={value}>{label}</small> : null;
}

/** A distribution as a ring: the parts of a whole (validated: its reader marked it whole), each with count and share. */
export function Donut({ c, s }: Props<"donut">) {
  const d = s.data[c.data] as DatasetOf<"distribution">;
  const [picked, setPicked] = useState<string | null>(null);
  const total = d.parts.reduce((sum, p) => sum + p.value, 0);
  const chosen = d.parts.find(p => p.key === picked);
  const R = 42, C = 2 * Math.PI * R;
  let offset = 0;
  const arcs = d.parts.map(p => {
    const length = total ? p.value / total * C : 0;
    const arc = { p, length, offset };
    offset += length;
    return arc;
  });
  const share = (v: number) => formatValue(shareOf(v, total), "percent");
  return <figure className="presentation-card presentation-donut" aria-label={d.label}>
    <figcaption><span className="presentation-label">{d.label}</span><Evidence value={d.provenance.evidence} /></figcaption>
    <div className="presentation-donut-body">
      <svg viewBox="0 0 100 100" role="img" aria-label={`${d.label}: ${d.parts.map(p => `${p.label} ${formatValue(p.value, "count")}`).join(", ")}`}>
        <circle cx="50" cy="50" r={R} fill="none" stroke="var(--line)" strokeWidth="12" />
        {arcs.map(({ p, length, offset: at }) => length > 0 && <circle key={p.key} cx="50" cy="50" r={R} fill="none" stroke={PART_TONE[p.tone]} strokeWidth={chosen?.key === p.key ? 15 : 12}
          strokeDasharray={`${length} ${C - length}`} strokeDashoffset={-at} transform="rotate(-90 50 50)" data-dim={chosen && chosen.key !== p.key ? "" : undefined}
          onClick={() => setPicked(picked === p.key ? null : p.key)}><title>{`${p.label}: ${formatValue(p.value, "count")} (${share(p.value)})`}</title></circle>)}
        {/* The total, or the chosen part: a total over a partial read is a lower bound. */}
        <text x="50" y="49" textAnchor="middle" className="presentation-donut-total">{formatValue(chosen ? chosen.value : total, "count")}</text>
        <text x="50" y="61" textAnchor="middle" className="presentation-donut-caption">{chosen ? share(chosen.value) : d.provenance.partial ? "të paktën" : "gjithsej"}</text>
      </svg>
      <ul className="presentation-legend">{d.parts.map(p => <li key={p.key}>
        <button type="button" aria-pressed={picked === p.key} onClick={() => setPicked(picked === p.key ? null : p.key)}>
          <b style={{ background: PART_TONE[p.tone] }} aria-hidden="true" />{p.label}
          <span>{formatValue(p.value, "count")} <small>{share(p.value)}</small></span></button></li>)}</ul>
    </div>
    {!total && <p className="presentation-note">Asnjë e dhënë për t’u ndarë.</p>}
    {d.note && <small className="presentation-partial">{d.note}</small>}
    <p className="presentation-detail" aria-live="polite">{chosen && total > 0 ? `${chosen.label}: ${formatValue(chosen.value, "count")} nga ${formatValue(total, "count")} (${share(chosen.value)})` : ""}</p>
    <details className="presentation-alt"><summary>Shiko si tabelë</summary>
      <table><thead><tr><th scope="col">Pjesa</th><th scope="col">Numri</th><th scope="col">Pjesa në %</th></tr></thead>
        <tbody>{d.parts.map(p => <tr key={p.key}><th scope="row">{p.label}</th><td>{formatValue(p.value, "count")}</td><td>{share(p.value)}</td></tr>)}</tbody>
        <tfoot><tr><th scope="row">Gjithsej</th><td>{d.provenance.partial ? "të paktën " : ""}{formatValue(total, "count")}</td><td /></tr></tfoot></table>
    </details>
  </figure>;
}

/** Initials when a record has no photo, or its photo fails to load. */
function Monogram({ name }: { name: string }) {
  const letters = name.split(/\s+/).filter(Boolean).slice(0, 2).map(w => w[0]).join("").toLocaleUpperCase("sq");
  return <span className="presentation-monogram" aria-hidden="true">{letters || "·"}</span>;
}

function EntityImage({ d, row, name }: { d: Records; row: Row; name: string }) {
  const field = imageField(d);
  const src = field ? safeImage(row.values[field.key]) : null;
  const fallback = <Monogram name={name} />;
  return <span className="presentation-entity-image">{src ? <FallbackImage src={src} alt="" fallback={fallback} /> : fallback}</span>;
}

/** The record's own page, when the reader vouched that the row is this business's record and the dashboard has one. */
function useEntityHref(d: Records, row: Row) {
  const { slug } = useInteraction();
  const path = d.linked && slug ? entityPath(d.entity, row.id) : null;
  return path ? `/b/${encodeURIComponent(slug)}/${path}` : null;
}

function Facts({ d, row, fields }: { d: Records; row: Row; fields: RecordField[] }) {
  if (!fields.length) return null;
  return <dl className="presentation-facts">{fields.map(f => <div key={f.key}>
    <dt>{f.label}<Evidence value={evidenceOf(f, d)} /></dt>
    <dd data-numeric={f.type !== "text" && f.type !== "date" ? "" : undefined} data-missing={row.values[f.key] === null || row.values[f.key] === undefined ? "" : undefined}>{formatValue(row.values[f.key], f.type, f.currency, d.provenance.timezone)}</dd>
  </div>)}</dl>;
}

function Head({ d, row, level }: { d: Records; row: Row; level: "card" | "detail" }) {
  const title = titleField(d), subtitle = subtitleField(d), status = statusField(d);
  const name = title ? formatValue(row.values[title.key], "text") : "Pa emër";
  const href = useEntityHref(d, row);
  const sub = subtitle && row.values[subtitle.key] ? formatValue(row.values[subtitle.key], "text") : null;
  const badge = status && row.values[status.key] ? formatValue(row.values[status.key], "text") : null;
  return <div className="presentation-entity-head">
    {level === "detail" && <EntityImage d={d} row={row} name={name} />}
    <div>
      <strong className="presentation-entity-name">{href ? <Link href={href}>{name}</Link> : name}</strong>
      {(sub || badge && level === "card") && <span className="presentation-entity-meta">{sub && <small>{sub}</small>}{badge && level === "card" && <span className="presentation-badge">{badge}</span>}</span>}
    </div>
    {badge && level === "detail" && <span className="presentation-badge">{badge}</span>}
  </div>;
}

function EntityCard({ d, row, fields }: { d: Records; row: Row; fields: RecordField[] }) {
  const title = titleField(d);
  return <article className="presentation-entity-card">
    {imageField(d) && <EntityImage d={d} row={row} name={title ? formatValue(row.values[title.key], "text") : ""} />}
    <Head d={d} row={row} level="card" />
    <Facts d={d} row={row} fields={fields} />
  </article>;
}

/**
 * Entities as a carousel, a grid or a compact list: one dataset, three layouts, the same facts. Shown rows are the
 * ones the composition picked or the first ones read; the rest are counted, never dropped silently.
 */
export function Collection({ c, s }: Props<"collection">) {
  const d = s.data[c.data] as Records;
  const rows = c.rows ? c.rows.map(h => d.rows.find(r => r.handle === h)!) : d.rows.slice(0, LIMITS.collection);
  const fields = cardFields(d, c.fields);
  const total = d.total ?? d.rows.length;
  const title = titleField(d);
  const track = useRef<HTMLDivElement>(null);
  const [ends, setEnds] = useState({ start: true, end: false });
  useEffect(() => {
    const el = track.current;
    if (!el || c.layout !== "carousel") return;
    const update = () => setEnds({ start: el.scrollLeft <= 2, end: el.scrollLeft + el.clientWidth >= el.scrollWidth - 2 });
    update();
    el.addEventListener("scroll", update, { passive: true });
    const observer = new ResizeObserver(update);
    observer.observe(el);
    return () => { el.removeEventListener("scroll", update); observer.disconnect(); };
  }, [c.layout]);
  const step = (direction: 1 | -1) => {
    const el = track.current;
    if (el) el.scrollBy({ left: direction * Math.max(el.clientWidth * 0.8, 160), behavior: "smooth" });
  };
  const keys = (e: KeyboardEvent) => {
    if (e.key === "ArrowRight") { e.preventDefault(); step(1); }
    if (e.key === "ArrowLeft") { e.preventDefault(); step(-1); }
  };
  const count = total > rows.length ? `${formatValue(rows.length, "count")} nga ${formatValue(total, "count")}` : null;
  return <section className="presentation-collection" data-layout={c.layout} aria-label={d.label}>
    <header>
      <span className="presentation-label">{d.label}</span>
      {count && <small className="presentation-note">{count}</small>}
      {c.layout === "carousel" && rows.length > 1 && !(ends.start && ends.end) && <span className="presentation-carousel-nav">
        <button type="button" onClick={() => step(-1)} disabled={ends.start} aria-label="Më parë">‹</button>
        <button type="button" onClick={() => step(1)} disabled={ends.end} aria-label="Më tej">›</button>
      </span>}
    </header>
    {!rows.length ? <p className="presentation-note" role="status">Asnjë regjistrim për t’u shfaqur.</p>
      : c.layout === "list" ? <ul className="presentation-entity-list">{rows.map(row => <li key={row.id + row.handle}>
          <EntityImage d={d} row={row} name={title ? formatValue(row.values[title.key], "text") : ""} />
          <div><Head d={d} row={row} level="card" /><Facts d={d} row={row} fields={fields} /></div>
        </li>)}</ul>
      : <div ref={track} className="presentation-entity-track" tabIndex={c.layout === "carousel" ? 0 : undefined} onKeyDown={c.layout === "carousel" ? keys : undefined}
          role={c.layout === "carousel" ? "group" : undefined} aria-roledescription={c.layout === "carousel" ? "karusel" : undefined} aria-label={c.layout === "carousel" ? d.label : undefined}>
          {rows.map(row => <EntityCard key={row.id + row.handle} d={d} row={row} fields={fields} />)}
        </div>}
    {d.note && <small className="presentation-partial">{d.note}</small>}
  </section>;
}

/** One record in detail: name, status and top facts, then each group of facts closed under its heading. */
export function EntityDetail({ c, s }: Props<"entity">) {
  const d = s.data[c.data] as Records;
  const row = d.rows.find(r => r.handle === c.row)!;
  const sections = detailSections(d);
  return <article className="presentation-card presentation-entity-detail" aria-label={d.label}>
    <span className="presentation-label">{d.label}</span>
    <Head d={d} row={row} level="detail" />
    {sections.map(section => section.label
      ? <details key={section.key} className="presentation-collapsible presentation-entity-group">
          <summary><h4>{section.label}</h4><small>{formatValue(section.fields.length, "count")}</small></summary>
          <Facts d={d} row={row} fields={section.fields} />
        </details>
      : <Facts key="top" d={d} row={row} fields={section.fields} />)}
    {d.note && <small className="presentation-partial">{d.note}</small>}
  </article>;
}

const CHECK = { done: "Kryer", pending: "Në pritje", unknown: "E panjohur", suggested: "Sugjerim" } as const;

/** Steps the server verified, open ones, unknown ones, and (apart) the Agent's suggestions, which are not steps. */
export function Checklist({ c, s }: Props<"checklist">) {
  const d = s.data[c.data] as DatasetOf<"checklist">;
  const steps = d.items.filter(i => i.state !== "suggested"), suggestions = d.items.filter(i => i.state === "suggested");
  const item = (i: (typeof d.items)[number]) => <li key={i.key} data-state={i.state}>
    <span className="presentation-check" aria-hidden="true" />
    <div><span>{i.label}</span>{i.note && <small>{i.note}</small>}</div>
    <small className="presentation-check-state">{CHECK[i.state]}</small>
  </li>;
  return <section className="presentation-card presentation-checklist" aria-label={d.label}>
    <span className="presentation-label">{d.label}</span>
    {steps.length > 0 && <ul>{steps.map(item)}</ul>}
    {suggestions.length > 0 && <>
      <small className="presentation-evidence" data-evidence="ai_interpretation">Sugjerime të AI-së, jo hapa të verifikuar</small>
      <ul>{suggestions.map(item)}</ul>
    </>}
    {d.provenance.partial && <small className="presentation-partial">Nga të dhëna të paplota</small>}
  </section>;
}

/** Done steps over defined steps. Unknown steps are counted as not done and named; suggestions are not counted. */
export function Progress({ c, s }: Props<"progress">) {
  const d = s.data[c.data] as DatasetOf<"checklist">;
  const p = checklistProgress(d);
  if (!p.steps) return <section className="presentation-card" aria-label={d.label}><span className="presentation-label">{d.label}</span>
    <p className="presentation-note">Asnjë hap i përcaktuar për të matur.</p></section>;
  const width = (n: number) => `${n / p.steps * 100}%`;
  return <section className="presentation-card presentation-progress" aria-label={d.label}>
    <span className="presentation-label">{d.label}</span>
    <strong className="presentation-figure">{formatValue(p.percent, "percent")}</strong>
    <div className="presentation-progress-bar" role="progressbar" aria-valuemin={0} aria-valuemax={p.steps} aria-valuenow={p.done}
      aria-valuetext={`${p.done} nga ${p.steps} hapa të kryer`} aria-label={d.label}>
      <i style={{ width: width(p.done) }} />{p.unknown > 0 && <i data-unknown="" style={{ width: width(p.unknown) }} />}
    </div>
    <small className="presentation-note">{formatValue(p.done, "count")} nga {formatValue(p.steps, "count")} hapa të kryer{p.unknown ? ` · ${formatValue(p.unknown, "count")} me gjendje të panjohur` : ""}</small>
    {d.provenance.partial && <small className="presentation-partial">Nga të dhëna të paplota</small>}
  </section>;
}

/** A graph as a vertical list, for a narrow screen: each step in layer order with where it leads. */
export function DiagramList({ d, order }: { d: DatasetOf<"graph">; order: string[] }) {
  const name = (key: string) => d.nodes.find(n => n.key === key)!.label;
  return <ol className="presentation-diagram-list">{order.map(key => {
    const node = d.nodes.find(n => n.key === key)!;
    const out = d.edges.filter(e => e.from === key);
    return <li key={key} data-kind={node.kind}><span>{node.label}</span>
      {out.length > 0 && <ul>{out.map((e, i) => <li key={i}>→ {name(e.to)}{e.label ? <small> ({e.label})</small> : null}</li>)}</ul>}
    </li>;
  })}</ol>;
}

export const ORIGIN = { published: "Procesi i publikuar", system: "Cikli i paracaktuar", illustrative: "Shpjegim ilustrues, jo procesi yt" } as const;
