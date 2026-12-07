import { describe, expect, it } from "vitest";
import type { ConversationContext } from "@/lib/conversations/context";
import { businessView, checkUnderstanding, offeredActions, understandable, type OfferedAction, type Reading } from "./attention-understanding";

const offered: OfferedAction[] = [
  { id: "reply", label: "Përgjigju klientit", href: "/b/s/inbox/c1", module: "inbox" },
  { id: "update_order:12", label: "Përditëso porosinë #12", href: "/b/s/orders?order=o1", module: "orders", capability: "order.reconcile" },
];
// Customer lines in several languages: test data only; the check compares quotes, it never interprets them.
const customer = ["Përshëndetje, a e keni këtë në madhësinë M?", "Wo ist meine Bestellung? Es sind schon zehn Tage.", "ok thanks"];
const reading = (over: Partial<Reading>): Reading => ({ outcome: "no_action_needed", action: null, reason: "Klienti vetëm falënderoi.", evidence: "ok thanks", need: null, missing: null, basis: [], ...over });

describe("checkUnderstanding", () => {
  it("keeps only business records the reading was given, as the owner sees them, and fails on any other", () => {
    const sources = [{ ref: "knowledge:k1", kind: "knowledge" as const, title: "Kthimet" }, { ref: "instructions", kind: "instructions" as const, title: "Udhëzimet e Agjentit" }];
    expect(checkUnderstanding(reading({ basis: ["knowledge:k1", "instructions", "knowledge:k1"] }), offered, customer, sources))
      .toMatchObject({ outcome: "no_action_needed", basis: sources });
    const failed = { outcome: "failed", failure: "invalid_reading" };
    expect(checkUnderstanding(reading({ basis: ["knowledge:k2"] }), offered, customer, sources)).toEqual(failed);
    expect(checkUnderstanding(reading({ basis: ["knowledge:k1"] }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ basis: ["a", "b", "c", "d", "e", "f"] }), offered, customer, ["a", "b", "c", "d", "e", "f"].map(ref => ({ ref, kind: "knowledge" as const, title: ref })))).toEqual(failed);
  });

  it("accepts each of the four outcomes with what it needs", () => {
    expect(checkUnderstanding(reading({ outcome: "action_recommended", action: "update_order:12", evidence: "Wo ist meine Bestellung?" }), offered, customer))
      .toMatchObject({ outcome: "action_recommended", action: { id: "update_order:12", href: "/b/s/orders?order=o1" } });
    expect(checkUnderstanding(reading({}), offered, customer)).toMatchObject({ outcome: "no_action_needed", evidence: "ok thanks" });
    expect(checkUnderstanding(reading({ outcome: "insufficient_evidence", evidence: null, missing: "Çfarë produkti kërkon." }), offered, customer))
      .toMatchObject({ outcome: "insufficient_evidence", evidence: null });
    expect(checkUnderstanding(reading({ outcome: "unsupported_action", need: "Rimbursim i pagesës.", evidence: "Es sind schon zehn Tage." }), offered, customer))
      .toMatchObject({ outcome: "unsupported_action", need: "Rimbursim i pagesës." });
  });

  it("refuses a step the server did not offer, even a plausible one", () => {
    expect(checkUnderstanding(reading({ outcome: "action_recommended", action: "create_order", evidence: "ok thanks" }), offered, customer))
      .toEqual({ outcome: "failed", failure: "invalid_reading" });
    expect(checkUnderstanding(reading({ outcome: "action_recommended", action: null, evidence: "ok thanks" }), offered, customer))
      .toEqual({ outcome: "failed", failure: "invalid_reading" });
  });

  it("refuses paraphrased evidence, the business's words and evidence missing where an outcome needs it", () => {
    const failed = { outcome: "failed", failure: "invalid_reading" };
    expect(checkUnderstanding(reading({ evidence: "thank you very much" }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ evidence: "Po, e kemi në M." }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ evidence: null }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ outcome: "unsupported_action", need: "Rimbursim.", evidence: null }), offered, customer)).toEqual(failed);
  });

  it("refuses fields that contradict the outcome and empty explanations", () => {
    const failed = { outcome: "failed", failure: "invalid_reading" };
    expect(checkUnderstanding(reading({ action: "reply" }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ reason: "  " }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ outcome: "insufficient_evidence", missing: null, evidence: null }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ outcome: "unsupported_action", need: "", evidence: "ok thanks" }), offered, customer)).toEqual(failed);
  });
});

describe("checkUnderstanding for a flagged order", () => {
  const order = { ref: "order:o1", kind: "order" as const, title: "Porosia #12" };
  const failed = { outcome: "failed", failure: "invalid_reading" };

  it("does not accept 'nothing needed' that rests on the conversation alone: it must cite the flagged order", () => {
    // The customer closed the conversation; that is not evidence about the order.
    expect(checkUnderstanding(reading({}), offered, customer, [order], "order:o1")).toEqual(failed);
    expect(checkUnderstanding(reading({ basis: ["order:o1"] }), offered, customer, [order], "order:o1"))
      .toMatchObject({ outcome: "no_action_needed", basis: [order] });
  });

  it("does not accept 'nothing needed' when the flagged order could not be read, nor by citing another order", () => {
    const other = { ref: "order:o2", kind: "order" as const, title: "Porosia #13" };
    expect(checkUnderstanding(reading({ basis: ["order:o2"] }), offered, customer, [order, other], "order:o1")).toEqual(failed);
    expect(checkUnderstanding(reading({ basis: [] }), offered, customer, [], null)).toEqual(failed);
  });

  it("leaves the other outcomes and items without a flagged record as they were", () => {
    expect(checkUnderstanding(reading({ outcome: "insufficient_evidence", evidence: null, missing: "A arriti porosia te klienti." }), offered, customer, [order], "order:o1"))
      .toMatchObject({ outcome: "insufficient_evidence" });
    expect(checkUnderstanding(reading({ outcome: "action_recommended", action: "update_order:12", evidence: "ok thanks" }), offered, customer, [order], null))
      .toMatchObject({ outcome: "action_recommended" });
    expect(checkUnderstanding(reading({}), offered, customer)).toMatchObject({ outcome: "no_action_needed" });
  });
});

describe("offeredActions", () => {
  const context = (over: Partial<ConversationContext> = {}) => ({
    conversation: { id: "c1", name: "", handle: "", channel: "instagram", status: "active", channelName: null },
    customer: { linked: true, name: null, phone: null, since: null },
    forms: { order: { enabled: true }, booking: { enabled: false, services: [] } },
    orders: [{ id: "o1", orderNumber: 12, status: "confirmed" }, { id: "o2", orderNumber: 13, status: "draft" }],
    pendingOrder: null,
    ...over,
  }) as unknown as ConversationContext;

  it("offers what this conversation allows, with links to the surfaces the owner already uses", () => {
    const ids = offeredActions({ slug: "s", conversationId: "c1", context: context(), openQuestions: [{ id: "q1" }] }).map(a => a.id);
    expect(ids).toEqual(["reply", "create_order", "update_order:12", "answer_question:q1"]);
  });

  it("adds confirmation, contact saving and resuming only when the conversation is in that state", () => {
    const actions = offeredActions({ slug: "s", conversationId: "c1", openQuestions: [],
      context: context({ customer: { linked: false, name: null, phone: null, since: null }, pendingOrder: {} as never,
        conversation: { id: "c1", name: "", handle: "", channel: "instagram", status: "paused", channelName: null } }) });
    expect(actions.map(a => a.id)).toEqual(expect.arrayContaining(["save_customer", "confirm_order", "resume_agent"]));
    expect(actions.find(a => a.id === "confirm_order")).toMatchObject({ module: "orders", capability: "order.submit" });
  });
});

describe("understandable", () => {
  it("reads only the three conversation detectors", () => {
    const id = "0f1e2d3c-4b5a-6978-8796-a5b4c3d2e1f0";
    expect(understandable({ kind: "unanswered_customer", id: `unanswered:${id}` })).toBe(true);
    expect(understandable({ kind: "stalled_order", id: `order:${id}` })).toBe(true);
    expect(understandable({ kind: "metric_drop" as never, id: "orders" })).toBe(false);
  });
});

describe("businessView", () => {
  const facts = {
    instructions: "Kthimet pranohen brenda 14 ditëve.", communication: { tone: "formal" }, profile: { hours: "9-17" }, businessProcess: "",
    knowledge: [{ id: "k1", title: "Kthimet", body: "14 ditë" }, { id: "k2", title: "Dërgesa", body: "x".repeat(500) }],
    products: [{ id: "p1", name: "Fustan blu", price: "3500 ALL" }],
    liveFacts: [{ knowledgeId: "k1", status: "current", value: "14 ditë", sourceDate: "2026-12-01" }],
  };

  it("gives every record a ref the reading may cite, the live value with its knowledge, and nothing empty", () => {
    const view = businessView(facts, 10_000);
    expect(view.sources.map(source => source.ref)).toEqual(["instructions", "communication", "profile", "knowledge:k1", "knowledge:k2", "product:p1"]);
    const text = JSON.parse(view.text);
    expect(text.process).toBeUndefined();
    expect(text.knowledge[0]).toEqual({ ref: "knowledge:k1", title: "Kthimet", body: "14 ditë", liveValue: { status: "current", value: "14 ditë", sourceDate: "2026-12-01" } });
    expect(text.products[0]).toEqual({ ref: "product:p1", name: "Fustan blu", price: "3500 ALL" });
  });

  it("stays within its size by leaving out whole records, counted, and never cites one it left out", () => {
    const view = businessView(facts, 450);
    expect(view.text.length).toBeLessThanOrEqual(450);
    const text = JSON.parse(view.text);
    expect(text.omittedRecords).toBeGreaterThan(0);
    expect(view.sources.map(source => source.ref)).not.toContain("knowledge:k2");
  });
});
