import { describe, expect, it } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { PREFILL_FIELDS, prefillContract } from "./form-prefill";
import { selectionSchema } from "./order-selection-prefill";

// Verbatim copies of the hand-written schemas before the Zod contracts. Remove them once the contracts have run live.
const legacyPrefill = {
  type: "object",
  additionalProperties: false,
  required: [...PREFILL_FIELDS],
  properties: Object.fromEntries(PREFILL_FIELDS.map((key) => [key, {
    type: "object", additionalProperties: false, required: ["value", "evidence"],
    properties: { value: { type: "string" }, evidence: { type: "string" } },
  }])),
};
const sure = { type: "boolean" } as const;
const evidence = { type: "string" } as const;
const item = (properties: Record<string, unknown>) =>
  ({ type: "object", additionalProperties: false, required: Object.keys(properties), properties });
const legacySelection = item({
  variant: item({ id: { type: "string" }, evidence, sure }),
  options: { type: "array", items: item({ key: { type: "string" }, value_id: { type: "string" }, evidence, sure }) },
  addons: { type: "array", items: item({ id: { type: "string" }, evidence, sure }) },
  fields: { type: "array", items: item({ key: { type: "string" }, value: { type: "string" }, evidence, sure }) },
});

describe("form prefill contracts (Zod) give the model the same schemas", () => {
  it("form_prefill", () => {
    expect(canonical(modelJsonSchema(prefillContract))).toEqual(canonical(legacyPrefill));
    expect(propertyOrder(modelJsonSchema(prefillContract))).toEqual(propertyOrder(legacyPrefill));
  });
  it("order_selection", () => {
    expect(canonical(selectionSchema)).toEqual(canonical(legacySelection));
    expect(propertyOrder(selectionSchema)).toEqual(propertyOrder(legacySelection));
  });
});
