import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/capabilities/enforcement", () => ({ requireRuntimeModules: async () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
import { compileVisualProcesses } from "./visual-definition";
import { orderFields } from "./order-definition";
import { composeCustomerQuestions } from "./order-context";
import { reviewLines } from "./review-summary";
import { parseBusinessFields, productAskFields, attributeFields, type BusinessField } from "@/lib/items/fields";
import type { VisualVersion } from "@/lib/workflows/visual/types";

const version: VisualVersion = { id: "visual", businessId: "business", createdAt: "today", graph: { version: 2, name: "Shop", flows: [
  { id: "order", label: "Order", kind: "order", entryNodeId: "product", nodeIds: ["product", "review", "done"] }], nodes: [
    { id: "start", kind: "start", label: "Start", position: { x: 0, y: 0 }, config: {} },
    { id: "product", kind: "product", label: "Product", position: { x: 0, y: 0 }, config: {} },
    { id: "review", kind: "confirm", label: "Review", position: { x: 0, y: 0 }, config: { prompt: "Confirm?" } },
    { id: "done", kind: "end", label: "Done", position: { x: 0, y: 0 }, config: {} }], edges: [
      { id: "start-done", source: "start", target: "done", port: "next" }, { id: "product-review", source: "product", target: "review", port: "next" },
      { id: "review-yes", source: "review", target: "done", port: "yes" }, { id: "review-no", source: "review", target: "done", port: "no" }] } };
const shirtText: BusinessField = { key: "teksti", label: "Teksti në bluzë", type: "text", ask: true };
const wrap: BusinessField = { key: "paketimi", label: "Paketimi", type: "select", options: ["Dhuratë", "I thjeshtë"], ask: true };

describe("questions the agent asks a customer who orders a product", () => {
  const definition = () => compileVisualProcesses(version).find(d => d.id === "order")!;
  it("asks each question the product uses right after the product, and puts the answer in the review", () => {
    const composed = composeCustomerQuestions(definition(), [shirtText, wrap]);
    expect(composed.fields).toEqual(expect.arrayContaining([
      expect.objectContaining({ id: "ask_teksti", type: "text", required: true, label: "Teksti në bluzë" }),
      expect.objectContaining({ id: "ask_paketimi", type: "choice", options: ["Dhuratë", "I thjeshtë"] })]));
    const product = composed.steps.find(s => s.kind === "collect" && s.fieldId === orderFields("order").key("productId"))!;
    const resolve = composed.steps.find(s => s.id === (product as { next: string }).next)!;
    const first = composed.steps.find(s => s.id === (resolve as { next: string }).next);
    expect(first).toMatchObject({ kind: "collect", fieldId: "ask_teksti" });
    // The answers go with the item's options, which the basket's single review shows for each item.
    const terms = composed.steps.find(s => s.kind === "resolve" && s.fieldIds.includes(orderFields("order").key("options")));
    expect(terms).toBeDefined();
    expect(composed.steps.find(s => s.id === (terms as { next: string }).next)).toMatchObject({ kind: "wait" });
  });
  it("asks nothing for a product that uses no question", () => {
    expect(composeCustomerQuestions(definition(), [])).toEqual(definition());
  });
  it("uses only the questions the owner turned on for the product, and never shows them as product data", () => {
    expect(productAskFields([shirtText, wrap], { teksti: true, paketimi: false }).map(f => f.key)).toEqual(["teksti"]);
    expect(productAskFields([shirtText, wrap], { teksti: "po" })).toEqual([]);
    expect(attributeFields([shirtText, { key: "ngjyra", label: "Ngjyra", type: "text" }]).map(f => f.key)).toEqual(["ngjyra"]);
  });
  it("keeps a field either a customer choice or a customer question, not both", () => {
    expect(parseBusinessFields([{ label: "Teksti në bluzë", type: "text", ask: true }])).toEqual({ fields: [expect.objectContaining({ key: "teksti_ne_bluze", ask: true })] });
    expect(parseBusinessFields([{ label: "Masa", type: "select", variant: true, ask: true }])).toHaveProperty("error");
  });
  it("asks for a photo the customer sends, and only as a customer question", () => {
    const design: BusinessField = { key: "dizajni", label: "Dizajni", type: "photo", ask: true };
    const composed = composeCustomerQuestions(definition(), [design]);
    expect(composed.fields).toEqual(expect.arrayContaining([expect.objectContaining({ id: "ask_dizajni", type: "photo", required: true })]));
    expect(composed.steps).toEqual(expect.arrayContaining([expect.objectContaining({ kind: "collect", fieldId: "ask_dizajni", prompt: expect.stringContaining("photo") })]));
    expect(parseBusinessFields([{ label: "Dizajni", type: "photo" }])).toHaveProperty("error");
    expect(attributeFields([design])).toEqual([]);
  });
  it("shows a received photo and a yes/no answer the same way in every language", () => {
    const fields = [{ id: "ask_dizajni", subject: "order_line", label: "Dizajni", type: "photo" as const, required: true },
      { id: "ask_dhurate", subject: "order_line", label: "Paketim dhuratë", type: "boolean" as const, required: true }];
    const fact = (value: boolean) => ({ value, subject: "order_line", fieldId: "", revision: 1, eventId: "e", evidence: "x" });
    expect(reviewLines(["ask_dizajni", "ask_dhurate"], fields, { ask_dizajni: fact(true), ask_dhurate: fact(false) }).map(l => l.value)).toEqual(["📷 ✓", "✗"]);
  });
});
