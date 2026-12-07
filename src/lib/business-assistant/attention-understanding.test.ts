import { describe, expect, it } from "vitest";
import type { ConversationContext } from "@/lib/conversations/context";
import { checkUnderstanding, offeredActions, understandable, type OfferedAction, type Reading } from "./attention-understanding";

const offered: OfferedAction[] = [
  { id: "reply", label: "Përgjigju klientit", href: "/b/s/inbox/c1", module: "inbox" },
  { id: "update_order:12", label: "Përditëso porosinë #12", href: "/b/s/orders?order=o1", module: "orders", capability: "order.reconcile" },
];
// Customer lines in several languages: test data only; the check compares quotes, it never interprets them.
const customer = ["Përshëndetje, a e keni këtë në madhësinë M?", "Wo ist meine Bestellung? Es sind schon zehn Tage.", "ok thanks"];
const reading = (over: Partial<Reading>): Reading => ({ outcome: "no_action_needed", action: null, reason: "Klienti vetëm falënderoi.", evidence: "ok thanks", need: null, missing: null, ...over });

describe("checkUnderstanding", () => {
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
