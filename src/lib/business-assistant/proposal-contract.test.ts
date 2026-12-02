import { describe, expect, it } from "vitest";
import { label, readings, schemaText } from "@/lib/ai/model-schema.testing";
import { readAutomationIntent } from "./automation-intent";
import { actions, fields, proposalModelSchema, readProposal, type Action } from "./model";

const ID = "11111111-1111-4111-8111-111111111111";
const allowedFor = (action: Action) => ["operation_plan", "configuration_apply"].includes(action) ? ["steps"]
  : ["operation_resume", "configuration_resume"].includes(action) ? ["plan_id"] : action === "product_import" ? ["fields"] : fields[action.split("_")[0]] ?? [];
const intent = { requestedBehaviors: [{ description: "Dërgo email pas porosisë", capabilityKeys: ["email.send", "email.send"] }], assumptions: ["Email-i ekziston"], clarificationQuestions: [] };

/** Every action with the changes, ids and texts it may and may not take; then each field's own variations. */
function cases(): unknown[] {
  const out: unknown[] = [null, undefined, 0, "", "x", true, [], [{ action: "clarify" }], {}];
  for (const action of actions) {
    const allowed = allowedFor(action);
    const first = allowed[0] ?? "name";
    const value = action === "workflow_restore" ? ID : action === "workflow_draft" ? "[]" : "x";
    const base = { action, id: null, message: "Në rregull.", changes: allowed.length ? [{ field: first, value }] : [] };
    out.push(base, { ...base, id: ID }, { ...base, id: "not-a-uuid" }, { ...base, id: undefined }, { ...base, changes: [] },
      { ...base, changes: [{ field: first, value }, { field: first, value }] },
      { ...base, changes: allowed.slice(0, 2).map(field => ({ field, value })) },
      { ...base, changes: [{ field: "invented", value }] }, { ...base, changes: [null] }, { ...base, changes: ["x"] },
      { ...base, changes: [{ field: first, value: 5 }] }, { ...base, changes: [{ field: first, value, more: 1 }] },
      { ...base, changes: [{ field: first, value: "x".repeat(8001) }] }, { ...base, changes: [{ field: first, value: "x".repeat(24001) }] },
      { ...base, changes: [{ field: "version_id", value: "not-a-uuid" }] }, { ...base, automation: intent }, { ...base, automation: { requestedBehaviors: [] } });
  }
  const base = { action: "product_create", id: null, message: "Gati.", changes: [{ field: "name", value: "Bluzë" }] };
  for (const message of ["", "x".repeat(2000), "x".repeat(2001), null, 5]) out.push({ ...base, message });
  for (const planRelation of ["continue", "new", null, undefined, "other", "", 1]) out.push({ ...base, planRelation });
  for (const choices of [undefined, null, [], ["Po", "Jo"], ["a", "b", "c", "d"], ["a", "b", "c", "d", "e"], [""], ["  "], ["x".repeat(160)], ["x".repeat(161)], [1], "Po"]) out.push({ ...base, choices });
  for (const changes of [null, "x", {}, Array.from({ length: 12 }, (_, i) => ({ field: `f${i}`, value: "x" })), Array.from({ length: 13 }, () => ({ field: "name", value: "x" }))]) out.push({ ...base, changes });
  out.push({ ...base, action: "delete_all" }, { ...base, action: null }, { ...base, more: 1, requestedText: "injected" });
  const plan = { action: "automation_plan", id: null, message: "Plani.", changes: [], automation: intent };
  const behaviors = (over: Record<string, unknown>) => ({ ...plan, automation: { ...intent, requestedBehaviors: [{ ...intent.requestedBehaviors[0], ...over }] } });
  out.push(plan, { ...plan, automation: null }, { ...plan, automation: undefined }, { ...plan, automation: "x" }, { ...plan, automation: [] }, { ...plan, automation: {} },
    { ...plan, automation: { ...intent, more: true } }, { ...plan, automation: { ...intent, requestedBehaviors: [] } },
    { ...plan, automation: { ...intent, requestedBehaviors: Array.from({ length: 16 }, () => intent.requestedBehaviors[0]) } },
    { ...plan, automation: { ...intent, requestedBehaviors: Array.from({ length: 17 }, () => intent.requestedBehaviors[0]) } },
    { ...plan, automation: { ...intent, requestedBehaviors: [null] } }, { ...plan, automation: { ...intent, assumptions: [""] } },
    { ...plan, automation: { ...intent, assumptions: Array.from({ length: 17 }, () => "a") } }, { ...plan, automation: { ...intent, clarificationQuestions: null } },
    { ...plan, automation: { ...intent, clarificationQuestions: ["x".repeat(501)] } },
    behaviors({ description: "" }), behaviors({ description: " " }), behaviors({ description: "x".repeat(500) }), behaviors({ description: "x".repeat(501) }),
    behaviors({ description: null }), behaviors({ capabilityKeys: [] }), behaviors({ capabilityKeys: [""] }), behaviors({ capabilityKeys: "x" }), behaviors({ more: 1 }),
    { ...plan, changes: [{ field: "x", value: "y" }] }, { ...plan, id: ID });
  return out;
}

// The message is shown to the owner and sent back to the model to correct the proposal: it is part of the reading.
const refusal = (error: Error) => `${error.constructor.name}: ${error.message}`;

describe("Assistant proposal contract (Zod)", () => {
  const attempts: [string, readonly Action[], boolean][] = [
    ["every action", actions, false],
    ["workflow repair", actions.filter(action => action === "workflow_draft" || action === "clarify"), true],
    ["configuration repair", actions.filter(action => action === "configuration_apply" || action === "clarify"), false],
    ["last attempt", actions.filter(action => !["search", "workflow_load", "product_create"].includes(action)), false],
  ];
  it.each(attempts)("gives the model the schema it was proven with: %s", (_label, choices, repair) => {
    expect(schemaText(proposalModelSchema(choices, repair))).toMatchSnapshot();
    expect((proposalModelSchema(choices, repair).properties as { action: { enum: string[] } }).action.enum).toEqual([...choices]);
  });
  const all = cases();
  it(`is checked on ${all.length} proposals`, () => { expect(all.length).toBeGreaterThan(500); });
  it("refuses with the same message, or keeps the same proposal, as when it replaced the hand-written check", () => {
    expect(readings(all.map(v => [label(v), v]), readProposal, refusal)).toMatchSnapshot();
  });
  it("reads the automation intent as when it replaced the hand-written check", () => {
    expect(readings(all.map(v => [label(v), (v as { automation?: unknown } | null)?.automation]), readAutomationIntent, refusal)).toMatchSnapshot();
  });
  it("reaches every refusal message and many accepted proposals", () => {
    const seen = new Map<string, number>();
    for (const value of all) {
      let key = "accepted";
      try { readProposal(structuredClone(value)); } catch (error) { key = (error as Error).message; }
      seen.set(key, (seen.get(key) ?? 0) + 1);
    }
    expect(seen.size).toBe(15); // 14 messages and "accepted"
    expect(seen.get("accepted")).toBeGreaterThan(100);
  });
  it("re-reads a proposal it has already read, as the preparation step does", () => {
    const first = readProposal({ action: "automation_plan", id: null, message: "Plani.", changes: [], automation: intent });
    expect(readProposal({ ...first, requestedText: "Kërkesa" })).toEqual(first);
  });
});
