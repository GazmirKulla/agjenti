import type { ReactNode } from "react";
import type { Inline, TextPart } from "@/lib/business-assistant/rich-text";

/** Formatted reply text (paragraphs, lists, tables, bold, links) as React nodes; shared by replies and composed prose. */
function inline(nodes: Inline[]): ReactNode {
  return nodes.map((node, i) => {
    if (typeof node === "string") return node;
    if ("strong" in node) return <strong key={i}>{inline(node.strong)}</strong>;
    return <a key={i} href={node.href} target="_blank" rel="noopener noreferrer">{inline(node.label)}</a>;
  });
}

export function paragraphs(parts: TextPart[]): ReactNode {
  return parts.map((part, i) => {
    if ("paragraph" in part) return <p key={i}>{inline(part.paragraph)}</p>;
    if ("table" in part) return <div key={i} className="assistant-prose-table" role="region" aria-label="Tabela e përgjigjes" tabIndex={0}>
      <table>
        <thead><tr>{part.table[0].map((cell, c) => <th key={c} scope="col" style={{ textAlign: part.align[c] ?? "start" }}>{inline(cell)}</th>)}</tr></thead>
        <tbody>{part.table.slice(1).map((row, r) => <tr key={r}>{row.map((cell, c) => <td key={c} style={{ textAlign: part.align[c] ?? "start" }}>{inline(cell)}</td>)}</tr>)}</tbody>
      </table>
    </div>;
    const items = part.items.map((item, n) => <li key={n}>{paragraphs(item)}</li>);
    return part.start === undefined ? <ul key={i}>{items}</ul> : <ol key={i} start={part.start}>{items}</ol>;
  });
}

