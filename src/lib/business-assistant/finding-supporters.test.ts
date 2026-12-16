import { describe, expect, it } from "vitest";
import { findingSupporters } from "./attention-findings-service";
import { distinctSupporters } from "./readers";

/** P1.3: the identities a distinct count rests on are known for a finding only when its evidence names every supporter. */
describe("finding supporters", () => {
  it("are the distinct customers of the latest reading's evidence", () => {
    expect(findingSupporters([{ customer_id: "a" }, { customer_id: "b" }, { customer_id: "a" }])).toEqual(["a", "b"]);
  });
  it("are unknown when a quote has no customer, or the evidence is at its stored cap (support is then a lower bound)", () => {
    expect(findingSupporters([{ customer_id: "a" }, { customer_id: null }])).toBeNull();
    expect(findingSupporters([{ customer_id: "a" }, {}])).toBeNull();
    expect(findingSupporters(Array.from({ length: 40 }, (_, i) => ({ customer_id: `c${i}` })))).toBeNull();
    expect(findingSupporters(Array.from({ length: 39 }, (_, i) => ({ customer_id: `c${i}` })))).toHaveLength(39);
  });
  it("count once across findings, and not at all when one list is unknown", () => {
    expect(distinctSupporters([["a", "b", "c"], ["b", "c", "d", "e"], ["e", "f", "g"]])).toBe(7);
    expect(distinctSupporters([["a"], null])).toBeNull();
    expect(distinctSupporters([[], []])).toBe(0);
  });
});
