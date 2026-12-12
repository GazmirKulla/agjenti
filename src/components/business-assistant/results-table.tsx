"use client";

import { useState } from "react";
import { Modal } from "@/components/modal/modal";
import type { TableBlock, TableRow } from "@/lib/business-assistant/blocks";
import "./message-blocks.css";

/** The Assistant's table of results: five rows inline, all of them in a dialog. Shared by stored table blocks and
 * presentation surfaces, so both look the same. */
function Rows({ block, rows }: { block: TableBlock; rows: TableRow[] }) {
  return <div className="assistant-block-rows">
    <table aria-label={block.title}>
      <thead><tr>{block.columns.map(c => <th key={c.key} scope="col" data-numeric={c.numeric}>{c.label}</th>)}</tr></thead>
      <tbody>{rows.map((row, i) => <tr key={i}>{block.columns.map(c =>
        <td key={c.key} data-numeric={c.numeric}>{row.cells[c.key] || "—"}</td>)}</tr>)}</tbody>
    </table>
    <ul aria-label={block.title}>{rows.map((row, i) => <li key={i}>
      <strong>{row.cells[block.columns[0].key] || "—"}</strong>
      <dl>{block.columns.slice(1).map(c => <div key={c.key}><dt>{c.label}</dt><dd>{row.cells[c.key] || "—"}</dd></div>)}</dl>
    </li>)}</ul>
  </div>;
}

/** A count with its noun in the right number ("1 rresht", "2 rreshta"): display labels only. */
const rows = (n: number) => `${n} ${n === 1 ? "rresht" : "rreshta"}`;
const results = (n: number) => `${n} ${n === 1 ? "rezultat" : "rezultate"}`;

/** The header count: shown rows against all matches ("10 nga 28"), never a count that reads as the whole. */
export function resultsCount(shown: number, total: number | null) {
  return total === null ? rows(shown) : total > shown ? `${shown} nga ${total}` : results(total);
}

export function Results({ block }: { block: TableBlock }) {
  const [expanded, setExpanded] = useState(false);
  const count = resultsCount(block.rows.length, block.total);
  const remainder = block.partial || (block.total !== null && block.total > block.rows.length);
  const note = [remainder && `Në këtë përgjigje ${block.rows.length === 1 ? "është përfshirë 1 rresht" : `janë përfshirë ${block.rows.length} rreshta`}.`, block.note].filter(Boolean).join(" ");
  return <section className="assistant-block" aria-label={block.title}>
    <header><h3>{block.title}</h3><small>{count}</small></header>
    {block.rows.length > 0 && <Rows block={block} rows={block.rows.slice(0, 5)} />}
    {note && <small>{note}</small>}
    {block.rows.length > 5 && <button type="button" aria-haspopup="dialog" onClick={() => setExpanded(true)}>{block.total !== null && block.total > block.rows.length ? `Shiko të ${block.rows.length} rreshtat e përfshirë` : `Shiko të gjitha (${block.rows.length})`} →</button>}
    {expanded && <Modal title={block.title} subtitle={count} onClose={() => setExpanded(false)}>
      <Rows block={block} rows={block.rows} />{note && <p>{note}</p>}
    </Modal>}
  </section>;
}
