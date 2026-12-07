import { describe, expect, it } from "vitest";
import type { ConversationContext } from "@/lib/conversations/context";
import { businessView, checkUnderstanding, offeredActions, understandable, type OfferedAction, type Reading } from "./attention-understanding";

const offered: OfferedAction[] = [
  { id: "reply", label: "Përgjigju klientit", href: "/b/s/inbox/c1", module: "inbox" },
  { id: "update_order:12", label: "Përditëso porosinë #12", href: "/b/s/orders?order=o1", module: "orders", capability: "order.reconcile" },
];
// Customer lines in several languages: test data only; the check compares quotes, it never interprets them.
const customer = [{ at: 1, text: "Përshëndetje, a e keni këtë në madhësinë M?" }, { at: 3, text: "Wo ist meine Bestellung? Es sind schon zehn Tage." },
  { at: 5, text: "ok thanks" }];
/** The line a quote is from, as a reading names it: the first customer message holding it (test data only). */
const lineOf = (quote: string | null) => quote === null ? null : customer.find(m => m.text.includes(quote))?.at ?? 99;
/** A consistent reading by default: what a quote shows when there is one, and who the outcome says is waited on. */
const reading = (over: Partial<Reading>): Reading => {
  const outcome = over.outcome ?? "no_action_needed";
  const evidence = "evidence" in over ? over.evidence ?? null : "ok thanks";
  return { outcome, action: null, reason: "Klienti vetëm falënderoi.", evidence, evidenceMessage: "evidenceMessage" in over ? over.evidenceMessage ?? null : lineOf(evidence), evidenceShows: evidence === null ? null : "Klienti falënderoi, pa kërkuar asgjë.",
    waitingOn: outcome === "no_action_needed" ? "nobody" : outcome === "insufficient_evidence" ? "unclear" : "business",
    need: null, missing: null, basis: [], ...over };
};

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

describe("checkUnderstanding: evidence and the situation it describes (contract 3)", () => {
  const failed = { outcome: "failed", failure: "invalid_reading" };
  const order = { ref: "order:o1", kind: "order" as const, title: "Porosia #12" };

  it("keeps what a quote shows with it, and refuses a quote that does not say what it shows, or a claim without a quote", () => {
    expect(checkUnderstanding(reading({}), offered, customer)).toMatchObject({ evidenceShows: "Klienti falënderoi, pa kërkuar asgjë.", waitingOn: "nobody" });
    expect(checkUnderstanding(reading({ evidenceShows: null }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ evidenceShows: "  " }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ outcome: "insufficient_evidence", evidence: null, evidenceShows: "Klienti pyeti.", missing: "Çfarë do." }), offered, customer)).toEqual(failed);
  });

  it("accepts 'nothing needed' resting on an order fact without forcing a customer quote", () => {
    expect(checkUnderstanding(reading({ evidence: null, basis: ["order:o1"], waitingOn: "nobody" }), offered, customer, [order]))
      .toMatchObject({ outcome: "no_action_needed", evidence: null, basis: [order] });
    // Neither the customer's words nor an order fact: a closed conversation alone is not enough.
    expect(checkUnderstanding(reading({ evidence: null, basis: [] }), offered, customer, [order])).toEqual(failed);
  });

  it("holds the outcome to who the situation waits on", () => {
    // "Nothing needed" while the business is the one waited on, or while that is unclear, contradicts itself.
    for (const waitingOn of ["business", "unclear"] as const) expect(checkUnderstanding(reading({ waitingOn }), offered, customer)).toEqual(failed);
    for (const waitingOn of ["customer", "third_party", "nobody"] as const)
      expect(checkUnderstanding(reading({ waitingOn }), offered, customer)).toMatchObject({ outcome: "no_action_needed", waitingOn });
    // A step is for a situation someone is waiting in.
    const step = { outcome: "action_recommended" as const, action: "reply", evidence: "a e keni këtë në madhësinë M?" };
    for (const waitingOn of ["nobody", "unclear"] as const) expect(checkUnderstanding(reading({ ...step, waitingOn }), offered, customer)).toEqual(failed);
    for (const waitingOn of ["business", "customer", "third_party"] as const)
      expect(checkUnderstanding(reading({ ...step, waitingOn }), offered, customer)).toMatchObject({ outcome: "action_recommended" });
    // An unsupported need is the business's to meet; insufficient evidence may wait on anyone.
    expect(checkUnderstanding(reading({ outcome: "unsupported_action", need: "Rimbursim.", evidence: "Es sind schon zehn Tage.", waitingOn: "customer" }), offered, customer)).toEqual(failed);
    for (const waitingOn of ["business", "customer", "third_party", "nobody", "unclear"] as const)
      expect(checkUnderstanding(reading({ outcome: "insufficient_evidence", evidence: null, missing: "A arriti.", waitingOn }), offered, customer)).toMatchObject({ outcome: "insufficient_evidence" });
  });

  it("refuses a waiting value outside the contract", () => {
    expect(checkUnderstanding(reading({ waitingOn: "owner" as never }), offered, customer)).toEqual(failed);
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

describe("contract 4: each quote is tied to its own message", () => {
  const failed = { outcome: "failed", failure: "invalid_reading" };
  const order = [{ ref: "order:o1", kind: "order" as const, title: "Porosia #12" }];
  it("keeps a quote only from the customer message it names", () => {
    expect(checkUnderstanding(reading({ evidence: "ok thanks", evidenceMessage: 5 }), offered, customer)).toMatchObject({ outcome: "no_action_needed", evidenceMessage: 5 });
    // The same words exist, but in another message than the one named: what it shows would be read at the wrong time.
    expect(checkUnderstanding(reading({ evidence: "ok thanks", evidenceMessage: 3 }), offered, customer)).toEqual(failed);
    // A line that is not the customer's (the business's line 2), or one that does not exist.
    expect(checkUnderstanding(reading({ evidence: "ok thanks", evidenceMessage: 2 }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ evidence: "ok thanks", evidenceMessage: 40 }), offered, customer)).toEqual(failed);
  });
  it("names a message exactly when it quotes one", () => {
    expect(checkUnderstanding(reading({ evidence: "ok thanks", evidenceMessage: null }), offered, customer)).toEqual(failed);
    expect(checkUnderstanding(reading({ outcome: "insufficient_evidence", evidence: null, evidenceMessage: 5, missing: "Çfarë kërkon." }), offered, customer)).toEqual(failed);
  });
  it("lets a step rest on a cited order fact instead of a forced quote, never on nothing", () => {
    const step = { outcome: "action_recommended" as const, action: "update_order:12", evidence: null, waitingOn: "business" as const };
    expect(checkUnderstanding(reading({ ...step, basis: ["order:o1"] }), offered, customer, order))
      .toMatchObject({ outcome: "action_recommended", evidence: null, basis: order });
    expect(checkUnderstanding(reading(step), offered, customer, order)).toEqual(failed);
    expect(checkUnderstanding(reading({ ...step, waitingOn: "nobody", basis: ["order:o1"] }), offered, customer, order)).toEqual(failed);
  });
  it("still needs the customer's words for a need no step covers", () => {
    expect(checkUnderstanding(reading({ outcome: "unsupported_action", evidence: null, need: "Rimbursim.", waitingOn: "business", basis: ["order:o1"] }), offered, customer, order)).toEqual(failed);
  });
});
