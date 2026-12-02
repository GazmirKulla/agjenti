import { describe, expect, it } from "vitest";
import { schemaText } from "@/lib/ai/model-schema.testing";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { prefillContract } from "./form-prefill";
import { selectionSchema } from "./order-selection-prefill";

describe("form prefill contracts (Zod) give the model the schemas they were proven with", () => {
  it("form_prefill", () => {
    expect(schemaText(modelJsonSchema(prefillContract))).toMatchSnapshot();
  });
  it("order_selection", () => {
    expect(schemaText(selectionSchema)).toMatchSnapshot();
  });
});
