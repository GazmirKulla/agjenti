import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { RecordBrowser, displayedRecord, initialSelection, type BrowserRecord } from "./record-browser";

// 25 orders, newest first, as the orders page lists them: #1097 is the first row, #1060 is far past the first page of 10.
const numbers = Array.from({ length: 25 }, (_, i) => 1097 - i * 2);
const id = (n: number) => `00000000-0000-4000-8000-00000000${String(n).padStart(4, "0")}`;
const records: BrowserRecord[] = numbers.map((n) => ({
  id: id(n),
  title: `#${n}`,
  facets: { status: n % 4 === 1 ? "submitted" : "draft" },
  // Each detail carries its own record's mutation control, as the orders page does.
  detail: createElement("button", { type: "button", "data-target": id(n) }, `Ndrysho porosinë #${n}`),
}));
const older = 1049; // the 25th row: page 3 of 10-row pages
const firstPage = records.slice(0, 10);

describe("a linked record opens exactly that record", () => {
  it("starts on an older record past the first page (the #1060 → #1097 case)", () => {
    expect(initialSelection(records, id(older))).toEqual({ selected: id(older), opened: true, unresolved: false });
    const shown = displayedRecord({ records, rows: firstPage, selected: id(older), opened: true });
    expect(shown?.title).toBe(`#${older}`);
  });

  it("renders the linked record's detail and its own action, never the first row's (also what a reload renders)", () => {
    const html = renderToStaticMarkup(
      createElement(RecordBrowser, { records, columns: ["Porosia"], detailAsModal: true, initialOpenId: id(older) }),
    );
    expect(html).toContain(`data-target="${id(older)}"`);
    expect(html).not.toContain(`data-target="${id(1097)}"`);
    expect(html).toContain('role="dialog"');
  });

  it("a missing, deleted or other business's id opens nothing and says so", () => {
    const unknown = "00000000-0000-4000-8000-999999999999";
    expect(initialSelection(records, unknown)).toMatchObject({ opened: false, unresolved: true });
    const html = renderToStaticMarkup(
      createElement(RecordBrowser, { records, columns: ["Porosia"], detailAsModal: true, initialOpenId: unknown }),
    );
    expect(html).toContain("Regjistrimi nuk u gjet");
    expect(html).not.toContain("data-target=");
  });

  it("an invalid id (not in the list) is unresolved too, even in an empty list", () => {
    expect(initialSelection([], "not-a-uuid")).toEqual({ selected: "", opened: false, unresolved: true });
  });

  it("without a link the list opens nothing and previews the first row as before", () => {
    expect(initialSelection(records, undefined)).toEqual({ selected: id(1097), opened: false, unresolved: false });
    const html = renderToStaticMarkup(createElement(RecordBrowser, { records, columns: ["Porosia"], detailAsModal: true }));
    expect(html).not.toContain('role="dialog"');
    expect(html).not.toContain("Regjistrimi nuk u gjet");
  });
});

describe("an opened record stays the record shown", () => {
  it("when the list moves to another page", () => {
    const pageTwo = records.slice(10, 20);
    expect(displayedRecord({ records, rows: pageTwo, selected: id(1097), opened: true })?.title).toBe("#1097");
  });

  it("when a filter or search hides its row", () => {
    const filtered = records.filter((r) => r.facets?.status === "submitted").slice(0, 10);
    const hidden = records.find((r) => r.facets?.status === "draft")!;
    expect(filtered.some((r) => r.id === hidden.id)).toBe(false);
    expect(displayedRecord({ records, rows: filtered, selected: hidden.id, opened: true })).toBe(hidden);
  });

  it("when the list is sorted differently", () => {
    const byTitle = [...records].sort((a, b) => a.title.localeCompare(b.title)).slice(0, 10);
    expect(displayedRecord({ records, rows: byTitle, selected: id(older), opened: true })?.id).toBe(id(older));
  });

  it("when it was deleted: nothing is shown in its place", () => {
    const remaining = records.filter((r) => r.id !== id(older));
    expect(displayedRecord({ records: remaining, rows: remaining.slice(0, 10), selected: id(older), opened: true })).toBeUndefined();
  });

  it("a preview (nothing opened) still follows the visible page", () => {
    const pageTwo = records.slice(10, 20);
    expect(displayedRecord({ records, rows: pageTwo, selected: id(1097), opened: false })).toBe(pageTwo[0]);
    expect(displayedRecord({ records, rows: firstPage, selected: id(1095), opened: false })?.id).toBe(id(1095));
  });
});
