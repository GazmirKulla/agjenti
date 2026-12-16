import { describe, expect, it } from "vitest";
import { findingSupporters } from "./attention-findings-service";
import { countCustomers } from "./customer-count";
import { summarizeExperience } from "./experience";

const list = (ids: (string | null | undefined)[], partial = false) => ({ ids, partial });

/** One count of customers behind findings, for the panel, the discovery reader and the business experience. */
describe("customers behind findings", () => {
  it("counts each identified customer once across findings and readings", () => {
    expect(countCustomers([list(["a", "b", "c"]), list(["b", "c", "d", "e"]), list(["e", "f", "g"])])).toEqual({ count: 7, exact: true });
    expect(countCustomers([list(["a", "a"])])).toEqual({ count: 1, exact: true });
    expect(countCustomers([])).toEqual({ count: 0, exact: true });
  });

  it("never counts an unidentified supporter as another person: the count becomes a lower bound", () => {
    // The stored shape at a real business: each finding's list holds its identified customers and one null for the
    // quotes whose customer was not identified. The sum of the lists' lengths (3 + 4 + 3 = 10) is not a customer count.
    const shaped = [list(["a", "b", null]), list(["c", "d", "e", null]), list(["f", "g", null])];
    expect(countCustomers(shaped)).toEqual({ count: 7, exact: false });
    // The unidentified writer may be an identified customer on another channel: still 2, not 3.
    expect(countCustomers([list(["a", "b", null])])).toEqual({ count: 2, exact: false });
    expect(countCustomers([list([null, undefined, ""])])).toEqual({ count: 1, exact: false });
  });

  it("is a lower bound when a list was cut at its cap", () => {
    expect(countCustomers([list(["a", "b"], true)])).toEqual({ count: 2, exact: false });
    expect(findingSupporters(Array.from({ length: 40 }, (_, i) => ({ customer_id: `c${i}` }))).partial).toBe(true);
    expect(findingSupporters(Array.from({ length: 39 }, (_, i) => ({ customer_id: `c${i}` }))).partial).toBe(false);
  });

  it("reads the latest reading's evidence as given, quotes without a customer included", () => {
    expect(countCustomers([findingSupporters([{ customer_id: "a" }, { customer_id: "b" }, { customer_id: "a" }])])).toEqual({ count: 2, exact: true });
    expect(countCustomers([findingSupporters([{ customer_id: "a" }, { customer_id: null }, {}])])).toEqual({ count: 1, exact: false });
  });

  it("gives the business experience the same count, never the sum of the findings' support", () => {
    const findings = [
      { id: "f1", level: "pattern", timesObserved: 1, customers: ["a", "b", null] },
      { id: "f2", level: "pattern", timesObserved: 1, customers: ["c", "d", "e", null] },
      { id: "f3", level: "hypothesis", timesObserved: 2, customers: ["a", "f", "g", null] },
    ];
    const fact = summarizeExperience({ actions: [], outcomes: [], readingFeedback: [], noticeFeedback: [], findings, continuations: [] })
      .facts.find(f => f.subject === "findings")!;
    expect(fact.counts).toMatchObject({ level_pattern: 2, level_hypothesis: 1, recurring: 1, customers_at_least: 7 });
    expect(fact.counts.customers).toBeUndefined();
    const exact = summarizeExperience({ actions: [], outcomes: [], readingFeedback: [], noticeFeedback: [], continuations: [],
      findings: findings.map(f => ({ ...f, customers: f.customers.filter((c): c is string => c !== null) })) }).facts.find(f => f.subject === "findings")!;
    expect(exact.counts).toMatchObject({ customers: 7 });
    expect(exact.counts.customers_at_least).toBeUndefined();
  });
});
