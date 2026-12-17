import { describe, expect, it } from "vitest";
import { findingSupporters } from "./attention-findings-service";
import { countCustomers } from "./customer-count";
import { summarizeExperience } from "./experience";
import { collectDatasets, findingSupportId } from "./reader-datasets";
import type { Fact, ReaderOutput } from "./readers";
import { Surface, SURFACE_VERSION, type Dataset } from "@/lib/presentation/protocol";
import { surfaceText } from "@/lib/presentation/text";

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

/**
 * The support card of a finding, from the stored evidence through the shared count, the dataset the model may show, the
 * surface's validation and its text form (what is stored and copied). A lower bound is never drawn or written as exact,
 * and uncertain supporters are never moved into another share by subtraction.
 */
describe("a finding's support card", () => {
  const BUSINESS = "5e7e7e7e-0000-4000-8000-00000000c001";
  const id = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
  const quote = (customer: string | null) => ({ customer_id: customer });
  /** What the discovery reader gives for one finding whose latest reading cited `evidence` (as ownerFinding counts it). */
  function output(evidence: { customer_id: string | null }[], o: { of?: number; against?: number; stale?: boolean } = {}) {
    const { count, exact } = countCustomers([findingSupporters(evidence)]);
    const fact: Fact = { class: "recurring_observation", standing: o.stale ? "stale" : "current", at: "2026-12-14T10:00:00Z", text: "Klientët pyesin për dërgesën.",
      cite: { type: "finding", id: "f1", label: "Zbulim nga bisedat · 14 dhjetor 2026", href: "/b/biz" },
      values: { support: { customers: count, exact, ofCustomers: o.of ?? 46, contradictingQuotes: o.against ?? 0, timesObserved: 1 } } };
    return { kind: "discovery", status: "read", complete: true, asOf: "2026-12-14T10:00:00Z", facts: [fact] } as ReaderOutput;
  }
  function card(evidence: { customer_id: string | null }[], o?: Parameters<typeof output>[1]) {
    const offer: Record<string, Dataset> = {};
    collectDatasets("discovery", output(evidence, o), BUSINESS, offer);
    const data = offer[findingSupportId("f1")] as Extract<Dataset, { shape: "scalar" }>;
    const surface = Surface.parse({ type: "surface", version: SURFACE_VERSION, root: "m", components: [{ id: "m", type: "metric", data: findingSupportId("f1"), delta: false }],
      data: { [findingSupportId("f1")]: data } });
    return { data, text: surfaceText(surface) };
  }

  it("an exact count: every supporter identified", () => {
    const { data, text } = card([quote(id(1)), quote(id(2)), quote(id(3))], { against: 1 });
    expect(data).toMatchObject({ shape: "scalar", unit: "count", value: 3, provenance: { partial: false, evidence: "ai_interpretation" } });
    expect(data.label.endsWith(" · klientë që e mbështesin")).toBe(true);
    expect(text).toContain("klientë që e mbështesin (interpretim i AI-së): 3 (Klientë që shkruan në atë lexim: 46. Citime kundër: 1.)");
    expect(text).not.toContain("të paktën");
  });

  it("anonymous supporters: a lower bound, said next to the number, never an extra customer", () => {
    const { data, text } = card([quote(id(1)), quote(id(2)), quote(null), quote(null)]);
    expect(data).toMatchObject({ value: 2, provenance: { partial: true } });
    expect(text).toContain("klientë që e mbështesin, të paktën (interpretim i AI-së): 2");
    expect(text).toContain("Disa citime nuk kanë klient të identifikuar");
  });

  it("anonymous-only evidence: at least one, never zero and never exact", () => {
    const { data, text } = card([quote(null), quote(null)]);
    expect(data.value).toBe(1);
    expect(text).toContain("të paktën (interpretim i AI-së): 1");
  });

  it("evidence at its cap: a lower bound even when every quote names its customer", () => {
    const { data, text } = card(Array.from({ length: 40 }, (_, i) => quote(id(i % 30))));
    expect(data).toMatchObject({ value: 30, provenance: { partial: true } });
    expect(text).toContain("të paktën (interpretim i AI-së): 30");
  });

  it("overlapping quotes of the same customers count each customer once", () => {
    expect(card([quote(id(1)), quote(id(1)), quote(id(2)), quote(id(2))]).data.value).toBe(2);
  });

  it("the production shape at Zana Store (2 identified + 1 unidentified quote, 46 read): at least 2, no share of the 46", () => {
    const { data, text } = card([quote(id(1)), quote(id(2)), quote(id(1)), quote(null)], { of: 46 });
    expect(data.value).toBe(2);
    // No part of the 46 is derived: nothing says how many customers are "others" or neutral.
    expect(data).not.toHaveProperty("parts");
    expect(text).toContain("të paktën (interpretim i AI-së): 2");
    expect(text).toContain("Klientë që shkruan në atë lexim: 46.");
    expect(text).not.toMatch(/Të tjerë|44/);
  });

  it("a stale finding says so with its count", () => {
    expect(card([quote(id(1)), quote(id(2))], { stale: true }).data.note).toContain("Nuk u pa në leximin e fundit.");
  });
});
