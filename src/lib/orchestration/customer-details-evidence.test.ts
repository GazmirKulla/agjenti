import { expect, it } from "vitest";
import { initialSnapshot, type ProcessDefinition } from "./contracts";
import { transitionCustomer, type Environment } from "./transition";
import { validateDefinition } from "./definition";

const definition: ProcessDefinition = { id: "order", versionId: "v", businessId: "b", name: "Order", purpose: "Take an order", offerPolicy: "on_request", entry: "city",
  fields: [{ id: "customer_city", subject: "customer", label: "City", type: "text", required: true }, { id: "order_note", subject: "order", label: "Note", type: "text", required: true }],
  steps: [{ id: "city", kind: "collect", fieldId: "customer_city", next: "note" }, { id: "note", kind: "collect", fieldId: "order_note", next: "done" }, { id: "done", kind: "end", label: "Done" }] };
const env: Environment = { mode: "test", now: 10_000_000, definitions: [definition], startableVersionIds: new Set(["v"]), tools: [], promptTtlMs: 1000 };
const event = { id: "e", businessId: "b", conversationId: "c", actor: "customer" as const, message: "Ma dërgo" };
// Production 2026-12-10 (barriera): “Edhe unë nga Berati jam” came 7 customer messages before the order, and the
// agent asked for the city twice; the customer gave up and was handed to staff.
const said = ["Ku jeni?", "Edhe unë nga Berati jam", "Sa kushton?", "Sa mban sipër?", "Në euro sa shkon?", "Mirë", "E mirë", "Ma dërgo nesër"]
  .map((content, i) => ({ role: "user" as const, content, at: env.now - 100_000 + i * 1000 }));
const state = () => ({ ...initialSnapshot("b", "c", "test"), history: [{ ...said[0], closed: true as const, role: "assistant" as const, content: "Mirë se erdhe" }, ...said] });

it("takes the customer's own details from anywhere in the conversation, other facts only from the current request", () => {
  const result = transitionCustomer(state(), event, { revision: 0, needsClarification: false, commands: [{ kind: "start", definitionId: "order", versionId: "v", evidence: "Ma dërgo",
    initialFacts: [{ fieldId: "customer_city", value: "Berat", evidence: "nga Berati jam" }] }] }, env);
  expect(result.state.instances[result.state.focusId!].facts.customer_city.value).toBe("Berat");
  // The same old message cannot answer a fact of the order itself.
  expect(() => transitionCustomer(state(), event, { revision: 0, needsClarification: false, commands: [{ kind: "start", definitionId: "order", versionId: "v", evidence: "Ma dërgo",
    initialFacts: [{ fieldId: "order_note", value: "Berat", evidence: "nga Berati jam" }] }] }, env)).toThrow("invalid_evidence");
});

it("accepts an other-places option only among the field's own choices", () => {
  const zone = { id: "customer_zone_x", subject: "customer", label: "Delivery zone (Post)", type: "choice" as const, required: true, options: ["Tiranë", "jashtë"] };
  expect(() => validateDefinition({ ...definition, fields: [...definition.fields, { ...zone, otherOption: "jashtë" }] })).not.toThrow();
  expect(() => validateDefinition({ ...definition, fields: [...definition.fields, { ...zone, otherOption: "Durrës" }] })).toThrow("invalid_definition");
});
