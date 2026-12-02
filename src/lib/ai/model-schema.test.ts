import { expect, it } from "vitest";
import { z } from "zod";
import { modelJsonSchema } from "./model-schema";

it("asks the model for every field, also those the server accepts missing, at every depth", () => {
  const schema = modelJsonSchema(z.strictObject({ a: z.string().optional(), inner: z.strictObject({ b: z.boolean().optional() }) }));
  expect(schema).toEqual({ type: "object", additionalProperties: false, required: ["a", "inner"], properties: {
    a: { type: "string" }, inner: { type: "object", additionalProperties: false, required: ["b"], properties: { b: { type: "boolean" } } },
  } });
});

it("keeps the server's hidden checks and Zod's integer range out of what the model sees", () => {
  expect(modelJsonSchema(z.strictObject({ n: z.int().refine(v => v >= 0), id: z.string().refine(v => v.length === 36) }))).toEqual({
    type: "object", additionalProperties: false, properties: { n: { type: "integer" }, id: { type: "string" } }, required: ["n", "id"],
  });
});

it("keeps fields in the contract's order, even fields named like schema keywords", () => {
  const schema = modelJsonSchema(z.strictObject({ required: z.string(), type: z.string(), properties: z.string() }));
  expect(Object.keys(schema.properties as object)).toEqual(["required", "type", "properties"]);
  expect(Object.keys(schema)).toEqual(["type", "additionalProperties", "properties", "required"]);
});

it("closes every object, also those the server reads loosely (z.object)", () => {
  expect(modelJsonSchema(z.object({ flag: z.boolean(), inner: z.object({ a: z.string() }) }))).toEqual({
    type: "object", additionalProperties: false, required: ["flag", "inner"], properties: {
      flag: { type: "boolean" }, inner: { type: "object", additionalProperties: false, required: ["a"], properties: { a: { type: "string" } } },
    },
  });
});
