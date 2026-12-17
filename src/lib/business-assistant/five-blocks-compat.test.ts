import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { blockCaption, blockText, MAX_BLOCKS, MAX_BLOCKS_BYTES, parseBlocks, PREFERRED_BLOCKS, storableBlocks, type DataBlock } from "./blocks";
import { formatOwnerReply } from "./format-reply";
import { encodeEvent, MAX_EVENT_BYTES } from "./stream-protocol";
import { readAnswer } from "@/components/business-assistant/stream-reader";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";

/**
 * MAX_BLOCKS 5 (after 20261231220000): what each reader of a stored or streamed reply does with a 5-block reply.
 * Mobile (agjenti-mobile) shows message.content only, never blocks: covered by the stored-text checks below.
 */
const BUSINESS = "22222222-2222-4222-8222-222222222222";
const table = (n: number): DataBlock => ({ type: "table", version: 1, title: `Tabela ${n}`, total: 1, partial: false,
  columns: [{ key: "name", label: "Emri" }], rows: [{ cells: { name: `Rreshti ${n}` } }] });
const values: DataBlock = { type: "metrics", version: 1, title: "Vlerat sipas monedhës", note: "Monedhat mbahen veç.",
  items: ["ALL", "EUR", "USD", "GBP", "CHF", "MKD", "RSD"].map((c, i) => ({ label: `Vlera · ${c}`, value: null, note: `${100 + i} ${c}` })) };
const sources: DataBlock = { type: "metrics", version: 1, title: "Burimet",
  items: [1, 2, 3].map(n => ({ label: `${n}. Porosia #${100 + n}`, value: null, note: "Rekord i verifikuar", href: `/b/zana/orders/${n}` })) };
const five = formatOwnerReply("Vlera e porosive sipas monedhës [1] [2] [3].", [table(1), table(2), table(3), values, sources], BUSINESS);

describe("a 5-block reply across clients, storage and transport", () => {
  it("is stored whole: five blocks, the Sources last, its text with them; a 4-block reply is stored as before", () => {
    expect(MAX_BLOCKS).toBe(5);
    expect(PREFERRED_BLOCKS).toBe(4);
    expect(five.blocks).toHaveLength(5);
    expect((five.blocks!.at(-1) as { title: string }).title).toBe("Burimet");
    for (const block of five.blocks!) for (const line of blockText(block as DataBlock).split("\n").filter(Boolean)) expect(five.message).toContain(line);
    const four = formatOwnerReply("Katër.", [table(1), table(2), values, sources], BUSINESS);
    expect(four.blocks).toHaveLength(4);
    expect(parseBlocks(JSON.parse(JSON.stringify(four.blocks)))).toEqual(four.blocks);
  });

  it("history and reload: the stored JSON reads back to the same five blocks", () => {
    expect(parseBlocks(JSON.parse(JSON.stringify(five.blocks)))).toEqual(five.blocks);
  });

  it("this web client: every block rendered, the caption alone as text (no repetition)", () => {
    const html = renderToStaticMarkup(createElement(AssistantMessageBody, { content: five.message, blocks: five.blocks, slug: "zana" }));
    expect(html).toContain("3. Porosia #103");
    expect(blockCaption(five.message, parseBlocks(five.blocks))).toBe("Vlera e porosive sipas monedhës [1] [2] [3].");
  });

  it("an older web client (reads the first 4 blocks): the Sources block is not shown as a block, the whole stored text is", () => {
    // What a tab from before the change does: parseBlocks with MAX_BLOCKS 4 keeps the first four.
    const older = parseBlocks(five.blocks).slice(0, 4);
    const caption = blockCaption(five.message, older);
    expect(caption).toBe(five.message);
    expect(caption).toContain("3. Porosia #103");
  });

  it("SSE terminal: the done event carries the five blocks, well under the event bound, and reads back whole", async () => {
    const frame = encodeEvent({ type: "done", result: { message: five.message, blocks: five.blocks } }, 1);
    expect(new TextEncoder().encode(frame).length).toBeLessThan(MAX_EVENT_BYTES);
    const answer = await readAnswer(new Response(frame, { headers: { "Content-Type": "text/event-stream" } }), () => {});
    expect(answer.kind).toBe("done");
    expect(((answer as { data: { blocks: unknown[] } }).data.blocks)).toEqual(five.blocks);
  });

  it("payload: the 64 KiB bound on all blocks together is unchanged (five blocks over it store none)", () => {
    const wide = (n: number): DataBlock => ({ ...table(n), total: 60, rows: Array.from({ length: 60 }, (_, i) => ({ cells: { name: `${"x".repeat(250)} ${n}.${i}` } })) } as DataBlock);
    const blocks = [wide(1), wide(2), wide(3), wide(4), sources];
    expect(parseBlocks(blocks)).toHaveLength(5); // each block valid on its own
    expect(new TextEncoder().encode(JSON.stringify(blocks)).length).toBeGreaterThan(MAX_BLOCKS_BYTES);
    expect(storableBlocks(blocks, BUSINESS)).toEqual([]);
    expect(MAX_BLOCKS_BYTES).toBe(65_536);
  });
});
