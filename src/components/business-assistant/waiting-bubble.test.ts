import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { readFileSync } from "node:fs";
import path from "node:path";
import { WaitingBubble, type ProvisionalUnit } from "./waiting-bubble";
import { readStoredSurface } from "@/lib/presentation/validate";
import { translator } from "@/lib/dashboard/language/core";

/**
 * Stage 1 review F2: the provisional surfaces must never be inside a live region that is read whole (role="status"),
 * and the status must still tell a screen reader that data arrived. Units are the H1 harness's own (the same bytes a
 * manual check uses), validated as the panel validates them.
 */
type H1 = { units: { unit: string; surface: unknown }[] };
const h1 = (() => {
  const window: Record<string, unknown> = {};
  new Function("window", "location", "console", readFileSync(path.resolve(__dirname, "../../../e2e/progressive-data/h1-synthetic-stream.js"), "utf8"))(
    window, { hostname: "localhost" }, { info: () => {}, warn: () => {} });
  return window.__h1 as H1;
})();
const units = (n: number): ProvisionalUnit[] => h1.units.slice(0, n).map(u => {
  const read = readStoredSurface(u.surface);
  if (!read.ok) throw new Error(u.unit);
  return { unit: u.unit, surface: read.surface };
});
const render = (n: number, step: string | null = "Po lexoj të dhënat", language: "sq" | "en" = "sq") =>
  renderToStaticMarkup(createElement(WaitingBubble, { step, provisional: units(n), slug: "biz", t: translator(language) }));
/** The status element's own markup: it holds no nested div, so it ends at the first </div> after it opens. */
const statusOf = (html: string) => {
  const start = html.indexOf('role="status"');
  expect(start).toBeGreaterThan(-1);
  return html.slice(start, html.indexOf("</div>", start));
};

describe("waiting bubble (F2)", () => {
  it("no surface, table or chart inside the status region; the surfaces are in a labelled group with announcements off", () => {
    const html = render(4);
    const status = statusOf(html);
    expect(status).not.toContain("presentation-surface");
    expect(status).not.toContain("<table");
    expect(status).not.toContain("SINTETIKE");
    expect(html.match(/presentation-surface/g)?.length).toBeGreaterThanOrEqual(4);
    const id = /<div class="chat-provisional" role="group" aria-labelledby="([^"]+)" aria-live="off">/.exec(html)?.[1];
    expect(id).toBeTruthy();
    expect(html).toContain(`<small id="${id}">`);
    expect(html.indexOf('role="group"')).toBeGreaterThan(html.indexOf('role="status"'));
  });

  it("the status says the step and how many readings arrived, in short text that changes with each unit", () => {
    expect(statusOf(render(1))).toContain("Të dhëna të lexuara deri tani: 1");
    expect(statusOf(render(3))).toContain("Të dhëna të lexuara deri tani: 3");
    expect(statusOf(render(3, null, "en"))).toContain("Readings so far: 3");
    expect(statusOf(render(3))).toContain("Po lexoj të dhënat");
  });

  it("before any data: exactly today's indicator (no group, no count)", () => {
    const html = render(0, null);
    expect(html).toBe('<div class="chat-typing" role="status" aria-label="Po shkruan"><i></i><i></i><i></i></div>');
    expect(render(0)).not.toContain("chat-provisional");
  });
});
