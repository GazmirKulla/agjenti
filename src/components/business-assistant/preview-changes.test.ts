import { createElement as h } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("./preview-changes.css", () => ({}));
import { PreviewChanges } from "./preview-changes";

it("a value that stays the same is shown once, not as a change to itself; a changed one keeps what it was", () => {
  const html = renderToStaticMarkup(h(PreviewChanges, { fields: [
    { label: "Çmimi", before: "3500", after: "2625" },
    { label: "Monedha", before: "ALL", after: "ALL" },
  ] }));
  const [price, currency] = html.split("<li").slice(1);
  expect(price).toContain("preview-change-before");
  expect(price).toContain("3500");
  expect(currency).not.toContain("preview-change-before");
  expect(currency).not.toContain("→");
  expect(currency.match(/ALL/g)).toHaveLength(1);
});
