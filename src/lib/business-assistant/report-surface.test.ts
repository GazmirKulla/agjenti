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

it("is on only when the business's switch reads true; a failed read or a missing column reads as off", async () => {
  const db = (result: unknown) => ({ from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => result }) }) }) }) as never;
  expect(await surfacesEnabled(db({ data: { assistant_surfaces: true }, error: null }), business)).toBe(true);
  expect(await surfacesEnabled(db({ data: { assistant_surfaces: false }, error: null }), business)).toBe(false);
  expect(await surfacesEnabled(db({ data: null, error: null }), business)).toBe(false);
  expect(await surfacesEnabled(db({ data: null, error: { message: "column businesses.assistant_surfaces does not exist" } }), business)).toBe(false);
  const failing = { from: () => { throw new Error("offline"); } } as never;
  expect(await surfacesEnabled(failing, business)).toBe(false);
});

it("composes the order report from the one report it read: totals against the period before, then the chart", () => {
  const surface = orderReportSurface(business, { ...report, ordersDefinition: "placed" }, 7, "bar")!;
  expect(surface).not.toBeNull();
  const reply = blockReply("14 porosi të bëra në 7 ditët e fundit.", [surface], business);
  expect(reply.blocks).toHaveLength(1);
  // The text form carries every value, with the change from the period before; orders are named by their definition.
  expect(reply.message).toContain("Porosi të bëra (7 ditë): 14 (+100% nga periudha e mëparshme)");
  // An older report function (records created, every status) keeps its own name.
  expect(blockReply("x", [orderReportSurface(business, report, 7, "bar")!], business).message).toContain("Porosi të krijuara (7 ditë): 14");
  expect(reply.message).toContain("Mesazhe hyrëse (7 ditë): 35 (−50% nga periudha e mëparshme)");
  expect(reply.message).toContain("Klientë të rinj (7 ditë): 14 (±0% nga periudha e mëparshme)");
  expect(reply.message).toContain("25.11: 2");
});

it("accepts the report time as PostgreSQL writes it, with an offset (it hid every surface in production)", () => {
  const read = { ...report, generatedAt: "2026-12-10T21:43:27.652713+00:00" };
  const surface = orderReportSurface(business, read, 7, "line");
  expect(surface).not.toBeNull();
  expect(blockReply("14 porosi.", [surface], business).blocks).toMatchObject([{ type: "surface" }]);
  expect(parseBlocks(storableBlocks([surface], business))).toMatchObject([{ type: "surface" }]);
  expect(orderReportSurface(business, { ...read, generatedAt: "10.12.2026 21:43" }, 7, "line")).toBeNull();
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

it("compares only periods the records cover: a business created inside them gets no change, and days before it no value (Zana, 2026-12-12: +7938.7%)", () => {
  // 14 days from 12 Nov; the business exists from 20 Nov 10:00 UTC (11:00 in Tirana), inside the current 7 days.
  const created = { ...report, coveredFrom: "2026-11-20T10:00:00Z" };
  const surface = orderReportSurface(business, created, 7, "line")!;
  expect(surface).not.toBeNull();
  const orders = surface.data.orders as { previous?: number; note?: string; value: number | null; provenance: { partial: boolean } };
  expect(orders.previous).toBeUndefined();
  expect(orders.note).toContain("20 nëntor 2026");
  expect(orders.provenance.partial).toBe(true);
  expect(surface.components.filter(c => c.type === "metric").every(c => (c as { delta: boolean }).delta === false)).toBe(true);
  // Days 19.11 and before (the first one of the current 7 is 19.11) are unknown, not 0.
  const series = surface.data.daily_orders as { series: { values: (number | null)[] }[] };
  expect(series.series[0].values[0]).toBeNull();
  expect(series.series[0].values.slice(1).every(v => v === 2)).toBe(true);
  const reply = blockReply("Porositë.", [surface], business);
  expect(reply.message).not.toContain("nga periudha e mëparshme");
  expect(reply.message).toContain("nuk dihen (nuk janë zero), edhe kur ka histori të importuar");
});

it("a business that existed through both periods is compared as before; with no records in the period the value is unknown", () => {
  const old = orderReportSurface(business, { ...report, coveredFrom: "2026-01-01T00:00:00Z" }, 7, "line")!;
  expect((old.data.orders as { previous?: number }).previous).toBe(7);
  const none = orderReportSurface(business, { ...report, coveredFrom: "2026-12-01T00:00:00Z" }, 7, "line")!;
  expect((none.data.orders as { value: number | null }).value).toBeNull();
  expect((none.data.daily_orders as { series: { values: (number | null)[] }[] }).series[0].values.every(v => v === null)).toBe(true);
});
