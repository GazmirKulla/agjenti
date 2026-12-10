"use client";

import { memo, useMemo, type ReactNode } from "react";
import { DataChart } from "@/components/charts/data-chart";
import { blockCaption, parseBlocks, type MetricsBlock } from "@/lib/business-assistant/blocks";
import { PresentationSurface } from "./presentation-surface";
import { Results } from "./results-table";
import { richTextPlain, type Inline, type TextPart } from "@/lib/business-assistant/rich-text";
import { formattedCaption } from "@/lib/business-assistant/parse-reply";
import "./message-blocks.css";

function Metrics({ block, slug }: { block: MetricsBlock; slug: string }) {
  return <section className="assistant-block" aria-label={block.title}>
    <h3>{block.title}</h3>
    <div className="assistant-block-metrics">{block.items.map((item, i) => {
      const href = item.href?.startsWith(`/b/${encodeURIComponent(slug)}/`) ? item.href : undefined;
      const content = <><span>{item.label}</span>
        {item.value === null ? <small>{item.note || "E padisponueshme"}</small> : <strong>{item.value}</strong>}
        {href && <span className="metric-arrow" aria-hidden="true">↗</span>}</>;
      return href ? <a key={i} href={href}>{content}</a> : <div key={i}>{content}</div>;
    })}</div>
    {block.note && <small>{block.note}</small>}
  </section>;
}

function inline(nodes: Inline[]): ReactNode {
  return nodes.map((node, i) => {
    if (typeof node === "string") return node;
    if ("strong" in node) return <strong key={i}>{inline(node.strong)}</strong>;
    return <a key={i} href={node.href} target="_blank" rel="noopener noreferrer">{inline(node.label)}</a>;
  });
}

function paragraphs(parts: TextPart[]): ReactNode {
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

export const AssistantMessageBody = memo(function AssistantMessageBody({ content, blocks, slug }: {
  content: string; blocks?: unknown; slug: string;
}) {
  const valid = useMemo(() => parseBlocks(blocks), [blocks]);
  const rich = valid.find(block => block.type === "rich_text");
  const dataBlocks = valid.filter(block => block.type !== "rich_text");
  const caption = blockCaption(content, valid);
  // Historical replies may contain Markdown tables in plain text or old paragraph blocks.
  // Parse only for presentation; this never creates server data blocks or action references.
  const matchingRich = rich && richTextPlain(rich.parts) === caption ? rich : null;
  const historicalTable = useMemo(() => {
    if (matchingRich?.parts.some(part => "table" in part)) return null;
    const parsed = formattedCaption(caption);
    return parsed?.parts.some(part => "table" in part) ? parsed : null;
  }, [caption, matchingRich]);
  const presentation = historicalTable ?? matchingRich;
  return <>
    {presentation
      ? <div className="assistant-rich-text">{paragraphs(presentation.parts)}</div>
      : caption && <p>{caption}</p>}
    {dataBlocks.map((block, i) => block.type === "metrics"
      ? <Metrics key={i} block={block} slug={slug} />
      : block.type === "chart" ? <div className="assistant-block" key={i}><DataChart data={block.chart} /></div>
      : block.type === "surface" ? <PresentationSurface key={i} surface={block} />
      : <Results key={i} block={block} />)}
  </>;
});
