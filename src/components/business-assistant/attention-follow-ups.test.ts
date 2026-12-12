import { expect, it } from "vitest";
import type { AttentionItem } from "@/lib/business-assistant/attention-model";
import { followUpSummary } from "./attention";

const item = (id: string, kind: AttentionItem["kind"]): AttentionItem => ({ id, kind, title: "t", detail: "d", href: "/b/shop", action: "a" });

it("counts what waits outside the Assistant, the objects beyond the visible five included", () => {
  const items = [item("plan", "conversation"), item("steps", "operation_plan"), item("unanswered:1", "unanswered_customer"),
    item("unanswered:2", "unanswered_customer"), item("order:1", "stalled_order"), item("knowledge-review", "knowledge_review")];
  expect(followUpSummary({ items, more: { stalled_order: 4 }, counts: { unanswered_customer: 2, stalled_order: 5 } }))
    .toBe("8 punë për t’u ndjekur · 2 klientë presin përgjigje");
  expect(followUpSummary({ items: [item("unanswered:1", "unanswered_customer")], counts: { unanswered_customer: 1 } }))
    .toBe("1 punë për t’u ndjekur · 1 klient pret përgjigje");
  expect(followUpSummary({ items: [item("knowledge-review", "knowledge_review")] })).toBe("1 punë për t’u ndjekur");
});

it("says nothing when only the Assistant's own plans are open", () => {
  expect(followUpSummary({ items: [item("plan", "conversation"), item("steps", "operation_plan")] })).toBeNull();
  expect(followUpSummary({ items: [] })).toBeNull();
});
