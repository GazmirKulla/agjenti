import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AssistantMessageBody } from "./message-blocks";
import { parseBlocks } from "@/lib/business-assistant/blocks";
import { surfaceText } from "@/lib/presentation/text";
import type { Surface } from "@/lib/presentation/protocol";

const BUSINESS = "22222222-2222-4222-8222-222222222222";
const metric = (label: string) => ({ shape: "scalar", provenance: { reader: "assistant.reader.analytics", businessId: BUSINESS, generatedAt: "2026-12-17T10:00:00Z", partial: false },
  label, unit: "count", value: 3 });
/** A reply's answer surface and, after it, the supplementary section (read-data.ts) closed, as stored. */
const blocks = [
  { type: "surface", version: 2, root: "a", components: [{ id: "a", type: "metric", data: "an_answer", delta: false }], data: { an_answer: metric("Porositë sot") } },
  { type: "surface", version: 2, root: "read_data", components: [{ id: "read_data", type: "section", heading: "Të dhëna shtesë të lexuara", collapsed: true, children: ["rd0"] },
    { id: "rd0", type: "metric", data: "an_streamed", delta: false }], data: { an_streamed: metric("Veprime sot") } },
];
const streamed = (shown?: Iterable<string>, open: Record<string, boolean> = {}) =>
  shown === undefined ? undefined : { shown: new Set(shown), open, remember: () => {} };
const html = (shown?: Iterable<string>, open?: Record<string, boolean>) =>
  renderToStaticMarkup(createElement(AssistantMessageBody, { content: "Sot: 3 porosi.", blocks, slug: "zana", streamed: streamed(shown, open) }));
const details = (markup: string) => markup.match(/<details[^>]*>/)![0];

describe("session-local auto-expansion: a closed section holding data the owner just saw while streaming opens, nothing else", () => {
  it("holds data shown in this streamed turn: starts open", () => {
    expect(details(html(["an_streamed"]))).toContain(" open");
  });
  it("history, reload, another reply, or data not shown while streaming: closed as stored", () => {
    expect(details(html())).not.toContain(" open");
    expect(details(html([]))).not.toContain(" open");
    expect(details(html(["an_answer"]))).not.toContain(" open"); // shown, but not in the section
    expect(details(html(["an_other"]))).not.toContain(" open");
  });
  it("the owner's choice wins on a remount: closed after the owner closed it, open after the owner opened it", () => {
    expect(details(html(["an_streamed"], { "read_data/read_data": false }))).not.toContain(" open");
    expect(details(html(["an_other"], { "read_data/read_data": true }))).toContain(" open");
  });
  it("never promotes: the section stays a closed section in place (same heading, order, no copy in the answer)", () => {
    const markup = html(["an_streamed"]);
    expect(markup.indexOf("Porositë sot")).toBeLessThan(markup.indexOf("Të dhëna shtesë të lexuara"));
    expect(markup.match(/Veprime sot/g)).toHaveLength(1);
    expect(markup).toContain("<summary><h3>Të dhëna shtesë të lexuara</h3></summary>");
  });
  it("the stored reply and its text form are untouched: the hint is a render prop only", () => {
    const parsed = parseBlocks(blocks);
    expect((parsed[1] as Surface).components[0]).toMatchObject({ collapsed: true });
    expect(surfaceText(parsed[1] as Surface)).toContain("Veprime sot");
  });
});
