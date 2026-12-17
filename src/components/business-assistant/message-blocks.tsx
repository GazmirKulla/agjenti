"use client";

import { memo, useMemo } from "react";
import { DataChart } from "@/components/charts/data-chart";
import { blockCaption, parseBlocks, type MetricsBlock } from "@/lib/business-assistant/blocks";
import { PresentationSurface } from "./presentation-surface";
import type { StreamedSections } from "./streamed-sections";
import { InteractionProvider } from "./interaction-adapter";
import { Results } from "./results-table";
import { richTextPlain } from "@/lib/business-assistant/rich-text";
import { paragraphs } from "./rich-prose";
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

export const AssistantMessageBody = memo(function AssistantMessageBody({ content, blocks, slug, streamed }: {
  content: string; blocks?: unknown; slug: string;
  /** This reply's streamed sections, in this session only (streamed-sections.ts): a closed section holding data shown
   * while it streamed starts open; the owner's choice is kept. */
  streamed?: StreamedSections;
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
  // A composed surface carries the answer's prose between its data: it is shown in place of the message text.
  const narrative = dataBlocks.some(block => block.type === "surface" && block.narrative);
  return <>
    {narrative ? null : presentation
      ? <div className="assistant-rich-text">{paragraphs(presentation.parts)}</div>
      : caption && <p>{caption}</p>}
    {dataBlocks.map((block, i) => block.type === "metrics"
      ? <Metrics key={i} block={block} slug={slug} />
      : block.type === "chart" ? <div className="assistant-block" key={i}><DataChart data={block.chart} /></div>
      : block.type === "surface" ? <InteractionProvider key={i} slug={slug}><PresentationSurface surface={block} streamed={streamed} /></InteractionProvider>
      : <Results key={i} block={block} />)}
  </>;
});
