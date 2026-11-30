import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { expect, it, vi } from "vitest";
vi.mock("@/components/workflows/entity-flow-link.css", () => ({}));
import { ProductFields } from "../dashboard/product-fields";

it("shows the business workflow and links to it; a product has no process of its own", () => {
  const html = renderToStaticMarkup(createElement(ProductFields, {
    slug: "filiz", product: { id: "book" },
    workflows: [{ id: "", name: "Rrjedha e workflow 1", businessWorkflow: { name: "Rrjedha e workflow 1", active: true, status: "Aktiv" } }, { id: "legacy", name: "Madhësitë" }],
  }));
  expect(html).toContain('href="/b/filiz/workflows"');
  expect(html).toContain("Rrjedha e workflow 1");
  expect(html).not.toContain("Proces i posaçëm");
  // Without a process of its own the form offers none: the agent's automatic process applies.
  expect(html).not.toContain('name="workflow_id"');
  expect(html).not.toContain("Shablloni i porosisë");
});

