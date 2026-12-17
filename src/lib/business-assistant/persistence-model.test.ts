import { describe, expect, it } from "vitest";
import { hasRecoverableWork, nextPlanSnapshot, retainedPlanForReply, modelHistory, modelPlanContext, planningPreferences, safePlanSnapshot, type RecoverablePlan, type StoredMessage } from "./persistence-model";
import type { ActionPlan } from "./action-plan";

it("persists only the recovery envelope, never nested tickets or authorization", () => {
  const raw = { version: 1, request: "Plan", token: "live-ticket", pendingToken: "secret", saved: true,
    preview: { title: "Preview", fields: [], token: "nested-ticket", publicationApproval: { valid: true } } };
  const saved = safePlanSnapshot(raw as RecoverablePlan);
  expect(saved).toEqual({ version: 1, request: "Plan", preview: { title: "Preview", fields: [] } });
  expect(JSON.stringify(saved)).not.toMatch(/ticket|secret|saved|Approval/);
});
it("limits snapshots rather than silently truncating a proposed change", () => {
  expect(() => safePlanSnapshot({ version: 1, request: "x".repeat(524289) })).toThrow();
});
it("large recoverable snapshots are not blindly sent to the model", () => {
  const plan: RecoverablePlan = { version: 1, request: "x".repeat(65000) };
  expect(safePlanSnapshot(plan).request).toHaveLength(65000);
  expect(() => modelPlanContext(plan)).toThrow("tepër i madh");
});
it("plain conversation replies and closed plans are not unfinished approval cards", () => {
  expect(hasRecoverableWork({ version: 1, request: "", message: "Plani u mbyll pa ekzekutim." })).toBe(false);
  expect(hasRecoverableWork({ version: 1, request: "edit", preview: { title: "Draft", fields: [] } })).toBe(true);
});
it("planning preferences cannot carry execution or authorization claims", () => {
  expect(planningPreferences({ step: "included", later: "deferred" })).toEqual({ step: "included", later: "deferred" });
  for (const value of [{ step: "approved" }, { executed: true }, { token: "credential" }, [], null])
    expect(() => planningPreferences(value)).toThrow();
});
it("model history is bounded, preserves order and distinguishes backend outcomes from assistant claims", () => {
  const rows = Array.from({ length: 30 }, (_, i) => ({ role: i % 2 ? "assistant" : "user", kind: "assistant", content: String(i) })) as StoredMessage[];
  rows.push({ role: "assistant", kind: "interrupted", content: "not a result" } as StoredMessage);
  rows.push({ role: "assistant", kind: "backend_outcome", content: "saved" } as StoredMessage);
  const history = modelHistory(rows);
  expect(history).toHaveLength(8);
  expect(history[0].content).toBe("23");
  expect(history.at(-1)?.content).toContain("jo leje për veprim të ri");
  expect(history.some(m => m.content === "not a result")).toBe(false);
});

it("replaces an unrelated objective while preserving drafts for actual continuations", () => {
  const prior: RecoverablePlan = { version: 1, request: "Configure agent", preview: { title: "Old", fields: [] } };
  expect(retainedPlanForReply(prior, {})).toBe(prior);
  expect(retainedPlanForReply(prior, { replacePlan: true })).toBeUndefined();
  expect(retainedPlanForReply(prior, { token: "new-review" })).toBeUndefined();
  expect(retainedPlanForReply(prior, { saved: true })).toBeUndefined();
});

describe("a plan referred to later is the plan as it was given (production, 16 December, Zana Store)", () => {
  // The exact sequence: a seven-day request answered with an action plan, then operational advice in later turns with
  // no plan of their own, then a question that refers back to the seven-day plan.
  const sevenDays = "Më përgatit një plan konkret për shtatë ditët e ardhshme për të rritur shitjet. Për çdo veprim më trego evidencën, prioritetin dhe si do ta matim rezultatin.";
  const planMessage = "Ja plani për shqyrtim. Kontrollo gatishmërinë e secilit hap më poshtë. Asgjë nuk është ruajtur, aktivizuar ose publikuar.";
  const actionPlan = { id: "d452d436-dc90-4108-823e-9195165ba936", request: sevenDays, assessedAt: "2026-12-16T23:27:30Z", questions: [], assumptions: [], steps: [] } as unknown as ActionPlan;
  const oneHour = "Nëse ke vetëm një orë, do t’i jepja përparësi këtyre tri veprimeve: 1. Përgjigju pesë klientëve që presin…";

  function conversation() {
    const first = nextPlanSnapshot(undefined, { message: planMessage, actionPlan }, sevenDays, undefined);
    let plan = first;
    for (const [request, message] of [["A ka lidhje ndërmjet pyetjeve…", "Nuk mund të vërtetojmë një lidhje…"],
      ["Çfarë kemi mësuar deri tani…", "Deri tani kemi mësuar dy modele…"], ["Nëse kam vetëm një orë kohë sot…", oneHour]]) {
      const reply = { message };
      plan = nextPlanSnapshot(retainedPlanForReply(plan, {}), reply, request, undefined);
    }
    return plan;
  }

  it("keeps the plan's own request and message through later unrelated answers", () => {
    const later = conversation();
    expect(later.request).toBe(sevenDays);
    expect(later.actionPlan?.id).toBe(actionPlan.id);
    expect(later.message).toBe(planMessage);
    // What the model reads as recoveredPlan for "Nga plani shtatëditor…, cilat dy veprime…?": the plan's request and
    // its work, never a reply's text (the history carries the replies).
    const context = modelPlanContext(later);
    expect(JSON.stringify(context)).not.toContain("një orë");
    expect(context).not.toHaveProperty("message");
    expect(context).toMatchObject({ request: sevenDays, actionPlan: { id: actionPlan.id } });
  });

  it("a snapshot stored before this fix (a plan paired with a later reply or an old question) reaches the model without that text", () => {
    // The stored shapes found in production on 17 December: an action plan with a later product list, and a blocked
    // configuration with a policy question from a later turn. Not rewritten; read without the message.
    const legacy: RecoverablePlan[] = [
      { version: 1, request: sevenDays, message: "A dëshironi të autorizoni veçmas kufizimin…?", actionPlan },
      { version: 1, request: "Konfiguro agjentin", message: "Për të vazhduar konfigurimin e ruajtur, duhet të përcaktojmë këtë politikë…",
        configuration: { planId: "a5cfe06f-071d-406d-bcf1-e5ac72ca62ed", state: "blocked", completed: ["Hapi 1"], total: 5 } },
    ];
    for (const stored of legacy) {
      const context = modelPlanContext(stored);
      expect(context).not.toHaveProperty("message");
      expect(JSON.stringify(context)).not.toMatch(/autorizoni|politikë/);
    }
    // The blocked configuration stays resumable: its plan id is what a resume loads and checks on the server.
    expect(modelPlanContext(legacy[1]).configuration).toMatchObject({ planId: "a5cfe06f-071d-406d-bcf1-e5ac72ca62ed", state: "blocked" });
  });

  it("stores a reply's own message once it makes plan content of its own, or when nothing is kept", () => {
    const later = conversation();
    const preview = { title: "Ndrysho çmimin", fields: [] } as unknown as RecoverablePlan["preview"];
    expect(nextPlanSnapshot(retainedPlanForReply(later, { preview }), { message: "Rishiko ndryshimin.", preview }, "Ndrysho çmimin", undefined))
      .toMatchObject({ request: "Ndrysho çmimin", message: "Rishiko ndryshimin.", preview });
    const newObjective = { message: "Një objektiv tjetër.", replacePlan: true };
    expect(nextPlanSnapshot(retainedPlanForReply(later, newObjective), newObjective, "Diçka tjetër", undefined))
      .toEqual({ version: 1, request: "Diçka tjetër", message: "Një objektiv tjetër." });
  });
});
