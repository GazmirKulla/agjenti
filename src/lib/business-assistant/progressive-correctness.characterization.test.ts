import { describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";

/**
 * CHARACTERIZATION, not a specification: these tests pin four pre-existing behaviours found while preparing Progressive
 * Tool Results (docs/research/progressive-correctness-handoff.md, S1, S2, S3, S7). They affect composed answers today,
 * with every progressive switch off. Their root fixes belong to the intelligence-correctness work; when one lands, its
 * test here must be inverted in the same change (the handoff says how), and the Stage 2 eligibility guards in
 * read-data.ts revalidated. Nothing here calls a model or a database: the services are the same stand-ins as
 * readers.test.ts.
 */
const m = vi.hoisted(() => ({ ownerAccess: vi.fn(), loadFindings: vi.fn(), events: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
vi.mock("@/lib/actions/operations/access", () => ({ operationActor: vi.fn() }));
vi.mock("@/lib/couriers/shipments", () => ({ readShipment: vi.fn() }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
vi.mock("./attention", () => ({ loadAttention: vi.fn() }));
vi.mock("./attention-findings-service", () => ({ loadFindings: m.loadFindings }));
vi.mock("./learning-service", () => ({ loadLearning: vi.fn() }));
vi.mock("./proactive-actions-service", () => ({ ownerAccess: m.ownerAccess, actionsEnabled: vi.fn() }));

import { MAX_EVIDENCE_TOKENS, newReaderTurn, runReader } from "./readers";
import { collectDatasets, describeOffer, findingSupportId } from "./reader-datasets";
import { defaultComponent } from "@/lib/presentation/composition";
import { readSurface } from "@/lib/presentation/validate";
import type { Dataset, Surface } from "@/lib/presentation/protocol";
import type { Access } from "./ticket";
import { PresentationSurface } from "@/components/business-assistant/presentation-surface";

const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222", CONV = "55555555-5555-4555-8555-555555555555";
const request = new Request("https://agjenti.app/api/business-assistant?slug=zana");
const access = (): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox"], catalogSource: "internal", session: { slug: "zana", request } });
const support = (customers: number, exact = true, of = 30, contradicting = 1) => ({ customers, exact, of, contradicting, unrelated: 0, allRuns: customers, timesObserved: 1 });
const finding = (over: Record<string, unknown> = {}) => ({ id: "f1", level: "pattern", statement: "Klientët pyesin për kohën e dorëzimit.", safety: false, hypothesis: null,
  recommendation: null, records: null, evidence: [{ conversationId: CONV, at: "2026-12-09T10:00:00Z", quote: "Kur vjen porosia?" }], support: support(4),
  window: { from: "2026-12-01", to: "2026-12-08", coverage: 1 }, newestSupportAt: "2026-12-09T10:00:00Z", firstSeenAt: "2026-12-02T10:00:00Z", status: "observed", feedback: null, ...over });
const run = { status: "findings", finishedAt: "2026-12-09T00:00:00Z", window: { from: "a", to: "b" }, customers: 30, knowledgeNote: null };
const findings = (...list: ReturnType<typeof finding>[]) => m.loadFindings.mockResolvedValueOnce({ enabled: true, canRate: true, latestRun: run, findings: list });
m.ownerAccess.mockResolvedValue({ userId: ME, businessId: BUSINESS, name: "Zana" });
m.events.mockResolvedValue(undefined);

describe("S1 (fixed) · no dataset is built for evidence the fitting budget kept from the model (readers.ts runReader → collectDatasets)", () => {
  it("finding 2's fact is left out, so neither its dataset nor its label (with the statement) reaches the offer", async () => {
    const long = "Një deklaratë e gjatë ".repeat(14).trim();
    // 460 tokens left: the run fact, finding 1 and both quotes fit; finding 2's fact (a long statement) does not.
    const turn = { ...newReaderTurn(), tokens: MAX_EVIDENCE_TOKENS - 460 };
    findings(finding(), finding({ id: "f2", statement: long, support: support(7, false, 30, 0) }));
    const result = await runReader(access(), "discovery", {}, turn) as { reason?: string; facts?: { text?: string }[] };
    expect(result.reason).toBe("evidence_budget:1_facts_left_out");
    expect((result.facts ?? []).some(f => f.text?.startsWith("Një deklaratë"))).toBe(false);
    expect(Object.keys(turn.datasets)).toEqual([findingSupportId("f1")]);
    expect(describeOffer(turn.datasets).map(d => d.id)).not.toContain(findingSupportId("f2"));
    expect(JSON.stringify(describeOffer(turn.datasets))).not.toContain("Një deklaratë");
    // The kept finding's dataset says the reading was cut (partial), so it is never read as the whole result.
    expect(turn.datasets[findingSupportId("f1")].provenance.partial).toBe(true);
  });
});

describe("S2 (fixed) · dataset keys come from the entity, not its place in a read (reader-datasets.ts collectDatasets)", () => {
  it("a second discovery read with another filter adds its own finding under its own id; the first keeps its own", async () => {
    const turn = newReaderTurn();
    findings(finding({ id: "a", statement: "Gjetja A" }));
    await runReader(access(), "discovery", {}, turn);
    findings(finding({ id: "b", statement: "Gjetja B" }));
    await runReader(access(), "discovery", { status: "observed" }, turn);
    expect(Object.keys(turn.datasets)).toEqual([findingSupportId("a"), findingSupportId("b")]);
    expect(turn.datasets[findingSupportId("a")].label).toContain("Gjetja A");
    expect(turn.datasets[findingSupportId("b")].label).toContain("Gjetja B");
  });
  it("the same finding read again unchanged adds nothing; changed, it is a new reading (_r2), never the first one", async () => {
    const turn = newReaderTurn();
    findings(finding({ id: "a", statement: "Gjetja A" }));
    await runReader(access(), "discovery", {}, turn);
    findings(finding({ id: "a", statement: "Gjetja A" }));
    await runReader(access(), "discovery", { status: "observed" }, turn);
    expect(Object.keys(turn.datasets)).toEqual([findingSupportId("a")]);
    findings(finding({ id: "a", statement: "Gjetja A, e rishikuar" }));
    await runReader(access(), "discovery", {}, turn);
    expect(Object.keys(turn.datasets)).toEqual([findingSupportId("a"), `${findingSupportId("a")}_r2`]);
    expect(turn.datasets[`${findingSupportId("a")}_r2`].label).toContain("e rishikuar");
    expect(turn.datasets[findingSupportId("a")].label).not.toContain("e rishikuar");
  });
});

describe("S2 follow-up · a hash collision is another entity, never a new reading of the first (reader-datasets.ts readingId)", () => {
  // Two finding ids whose 8-hex FNV-1a keys are equal (eda9388b), found by search: a real collision.
  const A = "finding-1522789", B = "finding-1739192";
  it("the colliding finding is offered under its longer id, never as A's _r2; both keep their own statements", async () => {
    expect(findingSupportId(A)).toBe(findingSupportId(B));
    const turn = newReaderTurn();
    findings(finding({ id: A, statement: "Gjetja A" }));
    await runReader(access(), "discovery", {}, turn);
    findings(finding({ id: B, statement: "Gjetja B" }));
    await runReader(access(), "discovery", { status: "observed" }, turn);
    const ids = Object.keys(turn.datasets);
    expect(ids).toHaveLength(2);
    expect(ids).not.toContain(`${findingSupportId(A)}_r2`);
    expect(turn.datasets[findingSupportId(A)].label).toContain("Gjetja A");
    const other = ids.find(id => id !== findingSupportId(A))!;
    expect(other).toMatch(/^finding_[0-9a-f]{16}_support$/);
    expect(turn.datasets[other].label).toContain("Gjetja B");
    for (const id of ids) expect(id).toMatch(/^[a-z][a-z0-9_]{0,47}$/);
  });
  it("the same colliding finding read again unchanged adds nothing; changed, it is a reading of its own longer id", async () => {
    const turn = newReaderTurn();
    findings(finding({ id: A, statement: "Gjetja A" }));
    await runReader(access(), "discovery", {}, turn);
    findings(finding({ id: B, statement: "Gjetja B" }));
    await runReader(access(), "discovery", {}, turn);
    findings(finding({ id: B, statement: "Gjetja B" }));
    await runReader(access(), "discovery", {}, turn);
    expect(Object.keys(turn.datasets)).toHaveLength(2);
    findings(finding({ id: B, statement: "Gjetja B, e rishikuar" }));
    await runReader(access(), "discovery", {}, turn);
    const ids = Object.keys(turn.datasets);
    expect(ids).toHaveLength(3);
    expect(ids.at(-1)).toMatch(/^finding_[0-9a-f]{16}_support_r2$/);
  });
});

describe("S3 (renderer fixed) · a scalar or series drawn by its default component shows its evidence class (presentation-surface.tsx Metric, Chart)", () => {
  const html = (id: string, dataset: Dataset) => {
    const read = readSurface({ type: "surface", version: 2, root: "r", components: [{ id: "r", type: "stack", direction: "vertical", children: ["c"] },
      defaultComponent("c", id, dataset)], data: { [id]: dataset } }, BUSINESS);
    if (!read.ok) throw new Error(JSON.stringify(read.issues));
    return renderToStaticMarkup(createElement(PresentationSurface, { surface: read.surface as Surface }));
  };
  const p = { reader: "assistant.reader.discovery", businessId: BUSINESS, generatedAt: "2026-12-17T00:00:00Z", partial: true, evidence: "ai_interpretation" as const };

  it("a discovery support count (ai_interpretation) renders 'Interpretim i AI-së' beside its label, and 'të paktën'", async () => {
    const turn = newReaderTurn();
    findings(finding({ support: support(4, false) }));
    await runReader(access(), "discovery", {}, turn);
    const markup = html(findingSupportId("f1"), turn.datasets[findingSupportId("f1")]);
    expect(turn.datasets[findingSupportId("f1")].provenance.evidence).toBe("ai_interpretation");
    expect(markup).toContain("Interpretim i AI");
    expect(markup).toContain("të paktën");
  });

  it("an ai_interpretation series renders it too, as a distribution (Status) does; a verified metric renders no badge", () => {
    expect(html("v", { shape: "scalar", provenance: { ...p, evidence: "verified", partial: false }, label: "Porositë", unit: "count", value: 3 } as Dataset)).not.toContain("presentation-evidence");
    expect(html("n", { shape: "scalar", provenance: { ...p, evidence: undefined, partial: false }, label: "Porositë", unit: "count", value: 3 } as Dataset)).not.toContain("presentation-evidence");
    expect(html("e", { shape: "scalar", provenance: { ...p, evidence: "declared", partial: false }, label: "Fusha", unit: "count", value: 1 } as Dataset)).toContain('data-evidence="declared"');
    expect(html("s", { shape: "series", provenance: p, label: "Seri", unit: "count", categories: [{ key: "a", label: "A" }, { key: "b", label: "B" }],
      series: [{ key: "x", label: "X", values: [1, 2] }] } as Dataset)).toContain("Interpretim i AI");
    expect(html("d", { shape: "distribution", provenance: p, label: "Ndarje", parts: [{ key: "a", label: "A", tone: "accent", value: 3 }] } as Dataset)).toContain("Interpretim i AI");
  });
  it("a plot of an AI-read records dataset shows the class too (its label no longer carries it)", () => {
    const d = { shape: "records", provenance: p, label: "Produktet e kërkuara", entity: "product", total: 2,
      fields: [{ key: "name", label: "Produkti", type: "text", role: "title" }, { key: "n", label: "Klientë", type: "count" }],
      rows: [{ handle: "r1", id: "11111111-1111-4111-8111-111111111111", values: { name: "A", n: 3 } }, { handle: "r2", id: "11111111-1111-4111-8111-111111111112", values: { name: "B", n: 1 } }] } as unknown as Dataset;
    const read = readSurface({ type: "surface", version: 2, root: "r", components: [{ id: "r", type: "stack", direction: "vertical", children: ["c"] },
      { id: "c", type: "plot", data: "d", category: "name", value: "n", mark: "bar" }], data: { d } }, BUSINESS);
    if (!read.ok) throw new Error(JSON.stringify(read.issues));
    expect(renderToStaticMarkup(createElement(PresentationSurface, { surface: read.surface as Surface }))).toContain("Interpretim i AI");
  });
});

describe("S7 (fixed) · a discovery note that does not fit keeps whole sentences by importance, the stale notice first (reader-datasets.ts discoveryDatasets)", () => {
  const noteOf = (s: ReturnType<typeof support>) => {
    const offer: Record<string, Dataset> = {};
    collectDatasets("discovery", { status: "read", complete: true, facts: [{ class: "recurring_observation", standing: "stale", at: null, text: "Gjetje",
      cite: { type: "finding", id: "f", label: "Zbulim nga bisedat" }, values: { support: { customers: s.customers, exact: s.exact, ofCustomers: s.of, contradictingQuotes: s.contradicting } } }] },
    BUSINESS, offer);
    return (offer[findingSupportId("f")] as Extract<Dataset, { shape: "scalar" }>).note ?? "";
  };
  it("with small counts every sentence is kept, in today's order (a note that fits is unchanged)", () => {
    expect(noteOf(support(4, false, 146, 12))).toBe("Klientë që shkruan në atë lexim: 146. Citime kundër: 12. Disa citime nuk kanë klient të identifikuar, ndaj mund të jenë më shumë. Nuk u pa në leximin e fundit.");
  });
  it("with large counts the stale notice and the lower bound stay whole; the least important sentence is left out, never cut", () => {
    const note = noteOf(support(400, false, 1460, 120));
    expect(note.length).toBeLessThanOrEqual(160);
    expect(note.startsWith("Nuk u pa në leximin e fundit. Disa citime nuk kanë klient të identifikuar")).toBe(true);
    expect(note).toContain("Citime kundër: 120.");
    expect(note).toMatch(/\.$/);
    expect(note).not.toContain("1460");
  });
});
