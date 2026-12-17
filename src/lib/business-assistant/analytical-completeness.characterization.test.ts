import { describe, expect, it } from "vitest";
import { collectDatasets, describeOffer, findingSupportId } from "./reader-datasets";
import { METRICS } from "./analytics/catalog";
import { MAX_SEARCHES } from "./service";
import type { Fact, ReaderOutput } from "./readers";
import type { Dataset } from "@/lib/presentation/protocol";

/**
 * P1.2 characterization (docs/research/business-assistant-analytical-completeness-plan.md): what the existing
 * intelligence gives an analytical answer today, pinned on synthetic data in the readers' real shapes. These tests
 * describe current behaviour, including its deficiencies; an approved change updates them deliberately. Business-,
 * product- and language-neutral: the statements below are placeholders, not Zana Store data.
 */
const BUSINESS = "5e7e7e7e-0000-4000-8000-00000000c001";
const CONVERSATION = (n: number) => `5e7e7e7e-0000-4000-8000-0000000005${String(n).padStart(2, "0")}`;

/** A discovery reader result as readers.ts builds it: the run, then per finding its fact and up to two quotes. */
function discoveryOutput(findings: { id: string; statement: string; hypothesis?: boolean; supports: number; of: number; contradicting: number }[]): ReaderOutput {
  const facts: Fact[] = [{ class: "verified", standing: "current", at: "2026-12-14T00:00:00Z", values: { latestRun: "completed", customersRead: 40 } }];
  for (const [i, f] of findings.entries()) {
    facts.push({ class: f.hypothesis ? "hypothesis" : "recurring_observation", standing: "current", at: "2026-12-14T00:00:00Z", text: f.statement,
      cite: { type: "finding", id: f.id, label: `${f.hypothesis ? "Hipotezë nga bisedat" : "Zbulim nga bisedat"} · 14 dhjetor 2026`, href: "/b/x" },
      values: { level: f.hypothesis ? "hypothesis" : "pattern", observation: "observed", support: { customers: f.supports, exact: true, ofCustomers: f.of, contradictingQuotes: f.contradicting, timesObserved: 2 },
        ...(f.hypothesis ? { wouldContradict: "Placeholder contradiction test.", test: "Placeholder test." } : {}) } });
    for (const q of [1, 2]) facts.push({ class: "customer_declared", standing: "current", at: "2026-12-13T10:00:00Z", quote: `Placeholder customer words ${i}.${q}`,
      values: { supports: f.id }, cite: { type: "conversation", id: CONVERSATION(i * 2 + q), label: "Biseda", href: "/b/x" } });
  }
  return { status: "read", complete: true, facts };
}
const findings = [
  { id: "f1", statement: "Customers repeatedly ask about delivery time before ordering.", supports: 9, of: 40, contradicting: 1 },
  { id: "f2", statement: "Several customers stop replying after hearing the price of personalised items.", supports: 6, of: 40, contradicting: 2 },
  { id: "f3", statement: "Customers may hesitate because product photos do not show the finished result.", hypothesis: true, supports: 4, of: 40, contradicting: 0 },
];

describe("Case A/D: discoveries — the evidence the model reads, and the cards it may show", () => {
  const out = discoveryOutput(findings);

  it("gives the model every finding with its statement, class, support and quotes (what made Case D work)", () => {
    const stated = out.facts.filter(f => f.cite?.type === "finding");
    expect(stated.map(f => f.text)).toEqual(findings.map(f => f.statement));
    expect(stated.map(f => f.class)).toEqual(["recurring_observation", "recurring_observation", "hypothesis"]);
    expect(out.facts.filter(f => f.class === "customer_declared")).toHaveLength(6);
    expect(stated[2].values).toMatchObject({ wouldContradict: expect.any(String), test: expect.any(String) });
  });

  it("S1: offers a card per finding (up to four) titled with what was found, its kind, and AI evidence", () => {
    const offer: Record<string, Dataset> = {};
    collectDatasets("discovery", out, BUSINESS, offer);
    expect(Object.keys(offer)).toEqual([findingSupportId("f1"), findingSupportId("f2"), findingSupportId("f3")]);
    const described = describeOffer(offer);
    expect(described.map(d => d.label)).toEqual([
      `Zbulim nga bisedat · 14 dhjetor 2026: ${findings[0].statement} · klientë që e mbështesin`,
      `Zbulim nga bisedat · 14 dhjetor 2026: ${findings[1].statement} · klientë që e mbështesin`,
      `Hipotezë nga bisedat · 14 dhjetor 2026: ${findings[2].statement} · klientë që e mbështesin`]);
    // Who supports a finding is the run's reading: never offered or shown as a verified record.
    for (const d of described) expect(d.evidence).toBe("ai_interpretation");
    for (const d of Object.values(offer)) expect(d).toMatchObject({ shape: "scalar", unit: "count", provenance: { businessId: BUSINESS, partial: false } });
    // One count of supporting customers; the customers read and the contradicting quotes are stated in their own units,
    // never subtracted into an "others" share.
    expect(offer[findingSupportId("f2")]).toMatchObject({ value: 6, note: "Klientë që shkruan në atë lexim: 40. Citime kundër: 2." });
  });

  it("S1: more findings than cards, a long statement, a stale finding, an incomplete run, and a nearly full offer", () => {
    const many = [...findings, ...[4, 5].map(n => ({ id: `f${n}`, statement: `Finding ${n} `.padEnd(280, "ë"), supports: 2, of: 40, contradicting: 0 }))];
    const read = discoveryOutput(many);
    read.facts.find(f => f.cite?.id === "f2")!.standing = "stale";
    read.complete = false;
    const offer: Record<string, Dataset> = {};
    collectDatasets("discovery", read, BUSINESS, offer);
    expect(Object.keys(offer)).toHaveLength(4); // the fifth is not offered; its evidence still reaches the model
    expect(read.facts.filter(f => f.cite?.type === "finding")).toHaveLength(5);
    const long = offer[findingSupportId("f4")] as Extract<Dataset, { shape: "scalar" }>;
    expect(long.label.length).toBeLessThanOrEqual(200);
    expect(long.label).toContain("… · klientë që e mbështesin"); // shortened, visibly so, and what it counts is kept
    expect(offer[findingSupportId("f2")]).toMatchObject({ note: "Klientë që shkruan në atë lexim: 40. Citime kundër: 2. Nuk u pa në leximin e fundit." });
    expect(Object.values(offer).every(d => d.provenance.partial)).toBe(true);
    // Within the turn's shared limit (8 datasets): an offer with 6 already takes two findings.
    const full: Record<string, Dataset> = Object.fromEntries(Array.from({ length: 6 }, (_, i) => [`other${i}`, { ...offer[findingSupportId("f1")] }]));
    collectDatasets("discovery", discoveryOutput(many), BUSINESS, full);
    expect(Object.keys(full).filter(k => k.startsWith("finding_"))).toEqual([findingSupportId("f1"), findingSupportId("f2")]);
  });

  it("S1: a run with fewer findings than asked offers what exists, nothing invented", () => {
    const offer: Record<string, Dataset> = {};
    collectDatasets("discovery", discoveryOutput(findings.slice(0, 1)), BUSINESS, offer);
    expect(Object.keys(offer)).toEqual([findingSupportId("f1")]);
    collectDatasets("discovery", { status: "switched_off", complete: false, facts: [] }, BUSINESS, offer);
    expect(Object.keys(offer)).toEqual([findingSupportId("f1")]);
  });
});

describe("Case B: questions and best-selling products share no dimension", () => {
  it("records unanswered questions by question, status and channel, never by product", () => {
    const dims = (key: keyof typeof METRICS) => (METRICS[key] as { dimensions?: string[] }).dimensions ?? [];
    expect(dims("questions.customers")).not.toContain("product");
    expect(dims("questions.asked")).not.toContain("product");
    // What can be compared by product: units ordered and the agent's product evidence (none is a sale).
    for (const key of ["items.units", "products.presented", "products.referenced", "products.requested"] as const) expect(dims(key)).toContain("product");
  });
});

describe("Case C: a plan needs more evidence than one request reads", () => {
  it("runs at most three searches per request", () => {
    expect(MAX_SEARCHES).toBe(3);
  });
});
