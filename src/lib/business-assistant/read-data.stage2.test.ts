import { describe, expect, it, vi } from "vitest";

/**
 * Stage 2a units of read-data.ts and stream-policy.ts: the reader allowlist (fails closed), eligibility (codes only),
 * the unit granularity, and the shape/reader rule. The evidence-budget code is pinned against the real `fit`, so a
 * change to it in readers.ts fails here before Stage 2 silently stops skipping (progressive-correctness-handoff.md §6).
 */
const m = vi.hoisted(() => ({ loadAttention: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
vi.mock("@/lib/actions/operations/access", () => ({ operationActor: vi.fn() }));
vi.mock("@/lib/couriers/shipments", () => ({ readShipment: vi.fn() }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: vi.fn(async () => undefined) }));
vi.mock("./attention", () => ({ loadAttention: m.loadAttention }));
vi.mock("./attention-findings-service", () => ({ loadFindings: vi.fn() }));
vi.mock("./learning-service", () => ({ loadLearning: vi.fn() }));
vi.mock("./proactive-actions-service", () => ({ ownerAccess: vi.fn(async () => ({ userId: ME, businessId: BUSINESS, name: "Biz" })), actionsEnabled: vi.fn() }));

import { eligibility, EVIDENCE_BUDGET_REASON, liveUnit, READ_DATA_SHAPES, unitsOf, withReadData, type ReadUnit } from "./read-data";
import { dataReaders } from "./stream-policy";
import { MAX_EVIDENCE_TOKENS, newReaderTurn, runReader } from "./readers";
import type { Dataset } from "@/lib/presentation/protocol";
import type { Access } from "./ticket";

const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222";
const p = (reader: string, partial = false) => ({ reader: `assistant.reader.${reader}`, businessId: BUSINESS, generatedAt: "2026-12-17T00:00:00Z", partial });
const datasets = (): Record<string, Dataset> => ({
  order7_total: { shape: "scalar", provenance: p("order_detail"), label: "Porosia #7 · totali", unit: "money", currency: "ALL", value: 4500 },
  order7_timeline: { shape: "steps", provenance: p("order_detail"), label: "Porosia #7 · rruga deri tani",
    steps: [{ key: "s1", label: "Krijuar", state: "done" }, { key: "s2", label: "Korrieri: Në dorëzim", state: "current" }] },
  follow_ups: { shape: "distribution", provenance: p("follow_up", true), label: "Punët për t’u ndjekur sipas llojit", parts: [{ key: "k1", label: "Klient pa përgjigje", tone: "accent", value: 2 }] },
  an_orders: { shape: "scalar", provenance: p("analytics"), label: "Porositë", unit: "count", value: 3 },
});

describe("ASSISTANT_STREAM_DATA_READERS (fails closed to Stage 1)", () => {
  it("unset, empty, blank, unknown, misspelled or differently cased: exactly Stage 1", () => {
    for (const value of [undefined, "", " ", ",", "orders", "follow-up", "Follow_up", "ORDER_DETAIL", "discovery", "experience,lesson", "*", "on", "all"])
      expect(dataReaders(value), String(value)).toEqual(["analytics"]);
  });
  it("valid kinds are added to analytics, in a fixed order, once each; invalid ones beside them are ignored", () => {
    expect(dataReaders("follow_up")).toEqual(["analytics", "follow_up"]);
    expect(dataReaders(" order_detail , follow_up ")).toEqual(["analytics", "follow_up", "order_detail"]);
    expect(dataReaders("order_detail,discovery,foo,order_detail")).toEqual(["analytics", "order_detail"]);
    expect(dataReaders("analytics,follow_up,order_detail")).toEqual(["analytics", "follow_up", "order_detail"]);
  });
  it("no value can turn Stage 1 off, and discovery never enters (its own gate)", () => {
    for (const value of ["follow_up", "order_detail", "discovery", "-analytics", "analytics=off"]) {
      expect(dataReaders(value)).toContain("analytics");
      expect(dataReaders(value)).not.toContain("discovery");
    }
  });
  it("rollback: removing a reader from the list removes it, nothing else changes", () => {
    expect(dataReaders("analytics,follow_up")).toEqual(["analytics", "follow_up"]);
    expect(dataReaders("analytics")).toEqual(["analytics"]);
  });
});

describe("eligibility (amendment 3 §15.4)", () => {
  const facts = (...standing: string[]) => standing.map(s => ({ standing: s }));
  it("analytics is Stage 1's: always eligible, whatever its codes", () => {
    expect(eligibility("analytics", { status: "read", reason: `${EVIDENCE_BUDGET_REASON}1_facts_left_out`, facts: facts("stale") })).toBeNull();
  });
  it("fit: an evidence-budget omission skips the read", () => {
    expect(eligibility("follow_up", { status: "read", reason: `${EVIDENCE_BUDGET_REASON}3_facts_left_out`, facts: facts("current") })).toBe("fit");
    expect(eligibility("order_detail", { status: "read", reason: "shipment_unavailable", facts: facts("current") })).toBeNull();
    expect(eligibility("follow_up", { status: "read", reason: "more_items:4", facts: facts("current") })).toBeNull();
  });
  it("standing: every fact must be current, not only the first; and the read must be `read` with facts", () => {
    expect(eligibility("order_detail", { status: "read", facts: facts("current", "current", "current") })).toBeNull();
    expect(eligibility("order_detail", { status: "read", facts: facts("incomplete", "current") })).toBe("standing");
    expect(eligibility("order_detail", { status: "read", facts: facts("current", "current", "stale") })).toBe("standing");
    expect(eligibility("order_detail", { status: "read", facts: facts("current", "superseded") })).toBe("standing");
    expect(eligibility("order_detail", { status: "read", facts: [{ standing: "current" }, {}] })).toBe("standing");
    expect(eligibility("follow_up", { status: "read", facts: [] })).toBe("standing");
    expect(eligibility("follow_up", { status: "read" })).toBe("standing");
    for (const status of ["empty", "not_found", "denied", "module_off", "unavailable", undefined]) expect(eligibility("order_detail", { status, facts: facts("current") })).toBe("standing");
  });
  it("the budget code is the one the real reader gives when facts are left out", async () => {
    m.loadAttention.mockResolvedValueOnce({ items: Array.from({ length: 6 }, (_, i) => ({ id: `f${i}`, kind: "unanswered_customer", title: "Klient pa përgjigje",
      detail: "x".repeat(250), evidence: { since: "2026-12-16T09:00:00Z" }, href: `/b/biz/inbox/${i}` })), more: {}, unavailable: [] });
    const request = new Request("https://agjenti.app/api/business-assistant?slug=biz");
    const access: Access = { userId: ME, businessId: BUSINESS, modules: ["inbox"], catalogSource: "internal", session: { slug: "biz", request } };
    const turn = { ...newReaderTurn(), tokens: MAX_EVIDENCE_TOKENS - 250 };
    const read = await runReader(access, "follow_up", {}, turn) as { reason?: string };
    expect(read.reason).toMatch(new RegExp(`^${EVIDENCE_BUDGET_REASON}\\d+_facts_left_out$`));
    expect(eligibility("follow_up", read)).toBe("fit");
  });
});

describe("units and shapes", () => {
  it("analytics: one unit per reading; any other reader: one unit per dataset", () => {
    expect(unitsOf("analytics", ["a", "b"], 2)).toEqual([{ kind: "analytics", ids: ["a", "b"], at: 2 }]);
    expect(unitsOf("order_detail", ["order7_items", "order7_total"], 1)).toEqual([
      { kind: "order_detail", ids: ["order7_items"], at: 1 }, { kind: "order_detail", ids: ["order7_total"], at: 1 }]);
  });
  it("a live unit only in its reader's shapes and only for that reader's own datasets", () => {
    const d = datasets();
    expect(liveUnit(["order7_total"], d, BUSINESS, "order_detail")).toMatchObject({ unit: "order7_total" });
    expect(liveUnit(["follow_ups"], d, BUSINESS, "follow_up")).toMatchObject({ unit: "follow_ups" });
    // §15.8 (owner decision R1): an order's items and timeline can carry text no platform mapping controls (the website's
    // product names and statuses, the courier's labels); they are never sent before the answer.
    expect(liveUnit(["order7_timeline"], d, BUSINESS, "order_detail")).toEqual({ invalid: "shape" });
    expect(READ_DATA_SHAPES.order_detail).toEqual(["scalar"]);
    // A timeline is not an analytics or follow-up shape; a dataset of another reader is refused.
    expect(liveUnit(["order7_timeline"], d, BUSINESS, "analytics")).toEqual({ invalid: "shape" });
    expect(liveUnit(["order7_total"], d, BUSINESS, "follow_up")).toEqual({ invalid: "shape" });
    expect(liveUnit(["an_orders"], d, BUSINESS, "order_detail")).toEqual({ invalid: "shape" });
    // Another business's view of the same dataset is refused by the validator.
    expect(liveUnit(["order7_total"], d, "99999999-9999-4999-8999-999999999999", "order_detail")).toEqual({ invalid: "tenant_mismatch" });
  });
  it("the section: an order unit the answer binds is bound, the other units are sectioned (never partial_unit)", () => {
    const d = datasets();
    const units: ReadUnit[] = [...unitsOf("order_detail", ["order7_total"], 0), ...unitsOf("follow_up", ["follow_ups"], 0)];
    const answer = { type: "surface" as const, version: 2, root: "r", components: [{ id: "r", type: "stack", direction: "vertical", children: ["m"] },
      { id: "m", type: "metric", data: "order7_total", delta: false }], data: { order7_total: d.order7_total } };
    const made = withReadData({ message: "Totali është 4 500 ALL.", blocks: [answer as never] }, { units, datasets: d, businessId: BUSINESS, modelStarted: 1, language: "sq" });
    expect(made.outcome.dispositions).toEqual({ order7_total: "bound", follow_ups: "sectioned" });
    expect(made.reply.message).toBe("Totali është 4 500 ALL.");
  });
});
