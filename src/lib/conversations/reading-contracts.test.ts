import { describe, expect, it } from "vitest";
import { label, readings, schemaText } from "@/lib/ai/model-schema.testing";
import { modelJsonSchema } from "@/lib/ai/model-schema";
import { fragmentHint, readFragmentHint } from "./fragment-observation";

const values: unknown[] = [null, undefined, "", "fragment", 1, true, [], ["fragment"], {}];
describe("fragment hint contract (Zod)", () => {
  it("gives the model the schema it was proven with", () => {
    expect(schemaText(modelJsonSchema(fragmentHint))).toMatchSnapshot();
  });
  const cases: unknown[] = [...values, ...["fragment", "continuation", "close", "separate", "other", "", null, 1].map(kind => ({ kind })), { kind: "close", more: 1 }, { other: "close" }];
  it("reads each case as when it replaced the hand-written check", () => {
    expect(readings(cases.map(v => [label(v), v]), readFragmentHint)).toMatchSnapshot();
  });
});
