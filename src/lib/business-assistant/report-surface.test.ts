import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it } from "vitest";
import { AssistantMessageBody } from "@/components/business-assistant/message-blocks";
import { blockReply, parseBlocks, storableBlocks } from "./blocks";
import { orderReportSurface, surfacesEnabled } from "./report-surface";

const business = "0b0b0b0b-1111-4000-8000-000000000001";
const other = "0b0b0b0b-2222-4000-8000-000000000002";
// 14 days: the 7 before (orders 1 each, inbound 10, customers 2) and the last 7 (orders 2, inbound 5, customers 2).
const days = Array.from({ length: 14 }, (_, i) => ({ day: `2026-11-${String(i + 12).padStart(2, "0")}`,
  orders: i < 7 ? 1 : 2, inbound: i < 7 ? 10 : 5, aiReplies: 0, bookings: 0, customers: 2 }));
const report = { days, timezone: "Europe/Tirane", generatedAt: "2026-11-25T08:30:00Z" };

it("is on only for the businesses listed in the server setting", () => {
  expect(surfacesEnabled(business, undefined)).toBe(false);
  expect(surfacesEnabled(business, "")).toBe(false);
  expect(surfacesEnabled(business, ` ${other} , ${business.toUpperCase()} `)).toBe(true);
  expect(surfacesEnabled(business, "all")).toBe(false);
  expect(surfacesEnabled(business, `${business}x`)).toBe(false);
});

it("composes the order report from the one report it read: totals against the period before, then the chart", () => {
  const surface = orderReportSurface(business, report, 7, "bar")!;
  expect(surface).not.toBeNull();
  const reply = blockReply("14 porosi të krijuara në 7 ditët e fundit.", [surface], business);
  expect(reply.blocks).toHaveLength(1);
  // The text form carries every value, with the change from the period before.
  expect(reply.message).toContain("Porosi (7 ditë): 14 (+100% nga periudha e mëparshme)");
  expect(reply.message).toContain("Mesazhe hyrëse (7 ditë): 35 (−50% nga periudha e mëparshme)");
  expect(reply.message).toContain("Klientë të rinj (7 ditë): 14 (±0% nga periudha e mëparshme)");
  expect(reply.message).toContain("25.11: 2");
});

it("stores a surface only for the business it was read for, and reads it back from storage", () => {
  const surface = orderReportSurface(business, report, 7, "line")!;
  expect(storableBlocks([surface], business)).toHaveLength(1);
  expect(storableBlocks([surface], other)).toEqual([]);
  expect(storableBlocks([surface])).toEqual([]);
  const stored = parseBlocks(JSON.parse(JSON.stringify([surface])));
  expect(stored).toHaveLength(1);
  // Datasets of two businesses in one surface are refused even where the business is not at hand.
  const mixed = structuredClone(surface);
  mixed.data.inbound = { ...mixed.data.inbound, provenance: { ...mixed.data.inbound.provenance, businessId: other } };
  expect(parseBlocks([mixed])).toEqual([]);
});

it("renders in the Assistant's message with the shared chart, and the caption without the repeated text", () => {
  const surface = orderReportSurface(business, report, 7, "bar")!;
  const reply = blockReply("14 porosi të krijuara.", [surface], business);
  const html = renderToStaticMarkup(createElement(AssistantMessageBody, { content: reply.message, blocks: reply.blocks, slug: "test" }));
  expect(html).toContain("<p>14 porosi të krijuara.</p>");
  expect(html).toContain('class="data-chart"');
  expect(html).toContain("+100%");
  expect(html).not.toContain("Mesazhe hyrëse (7 ditë): 35");
});
