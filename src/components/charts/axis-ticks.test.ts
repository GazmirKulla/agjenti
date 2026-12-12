import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { axisTicks } from "./data-chart";
import { Results, resultsCount } from "@/components/business-assistant/results-table";

describe("chart axis labels", () => {
  it("never puts a regular label right before the last one", () => {
    for (const [n, count] of [[14, 7], [14, 4], [30, 7], [31, 4], [90, 7], [7, 7], [2, 4], [1, 7]] as const) {
      const ticks = [...axisTicks(n, count)].sort((a, b) => a - b);
      expect(ticks[0]).toBe(0);
      expect(ticks[ticks.length - 1]).toBe(n - 1);
      const stride = Math.max(1, Math.ceil(n / count));
      for (let i = 1; i < ticks.length; i++) expect(ticks[i] - ticks[i - 1]).toBeGreaterThanOrEqual(Math.min(stride * 0.75, n - 1));
    }
  });
});

describe("shown rows against all matches", () => {
  it("says how many are shown of how many exist", () => {
    const block = { type: "table" as const, version: 1 as const, title: "Klientët", partial: false, total: 28, columns: [{ key: "name", label: "Klienti" }],
      rows: Array.from({ length: 10 }, (_, i) => ({ cells: { name: `K${i}` } })) };
    expect(renderToStaticMarkup(createElement(Results, { block }))).toContain("10 nga 28");
    expect(renderToStaticMarkup(createElement(Results, { block: { ...block, total: 10 } }))).toContain("10 rezultate");
  });

  it("names one row in the singular and never offers 'all' when more exist than were read (acceptance, 2026-12-12)", () => {
    expect(resultsCount(1, 1)).toBe("1 rezultat");
    expect(resultsCount(1, null)).toBe("1 rresht");
    expect(resultsCount(3, null)).toBe("3 rreshta");
    const block = { type: "table" as const, version: 1 as const, title: "Klientët", partial: false, total: 28, columns: [{ key: "name", label: "Klienti" }],
      rows: Array.from({ length: 10 }, (_, i) => ({ cells: { name: `K${i}` } })) };
    const html = renderToStaticMarkup(createElement(Results, { block }));
    expect(html).not.toContain("Shiko të gjitha");
    expect(html).toContain("Shiko të 10 rreshtat e përfshirë");
    expect(renderToStaticMarkup(createElement(Results, { block: { ...block, total: 10 } }))).toContain("Shiko të gjitha (10)");
    expect(renderToStaticMarkup(createElement(Results, { block: { ...block, total: 2, partial: true, rows: block.rows.slice(0, 1) } }))).toContain("është përfshirë 1 rresht");
  });
});
