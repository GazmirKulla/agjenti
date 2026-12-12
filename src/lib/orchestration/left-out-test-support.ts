import { expect } from "vitest";
import type { Transition, Value } from "./contracts";

/** The value the customer gave did not pass its field's check: not recorded, and the reply is told to ask it again. */
export function expectLeftOut(result: Transition, fieldId: string, value: Value) {
  expect(result.notices).toContainEqual(expect.objectContaining({ kind: "clarify", reason: "invalid_value", field: expect.objectContaining({ id: fieldId }) }));
  for (const instance of Object.values(result.state.instances))
    expect(Object.hasOwn(instance.facts, fieldId) && Object.is(instance.facts[fieldId].value, value)).toBe(false);
}
