import { describe, expect, it } from "vitest";
import { canonical, propertyOrder } from "@/lib/ai/model-schema.testing";
import { uuid } from "@/lib/calendar/model";
import { readAutomationIntent } from "./automation-intent";
import { actions, AssistantError, fields, proposalModelSchema, readProposal, type Action, type Proposal } from "./model";

// Verbatim copies of the schema and checks before the Zod contract. Remove them once the contract has run live.
const strings = { type: "array", maxItems: 16, items: { type: "string", maxLength: 500 } };
const automationIntentSchema = {
  type: ["object", "null"], additionalProperties: false,
  required: ["requestedBehaviors", "assumptions", "clarificationQuestions"],
  properties: {
    requestedBehaviors: { type: "array", minItems: 1, maxItems: 16, items: {
      type: "object", additionalProperties: false, required: ["description", "capabilityKeys"],
      properties: { description: { type: "string", maxLength: 500 }, capabilityKeys: strings },
    } },
    assumptions: strings, clarificationQuestions: strings,
  },
};
const legacySchema = (choices: readonly string[], workflowRepair: boolean) => ({
  type: "object",
  additionalProperties: false,
  required: ["action", "id", "message", "changes", "choices", "automation", "planRelation"],
  properties: {
    planRelation: { type: ["string", "null"], enum: ["continue", "new", null] },
    automation: workflowRepair ? { ...automationIntentSchema, type: "object" } : automationIntentSchema,
    choices: {type:"array",items:{type:"string"}},
    action: { type: "string", enum: choices },
    id: { type: ["string", "null"] },
    message: { type: "string" },
    changes: {
      type: "array",
      items: {
        type: "object",
        additionalProperties: false,
        required: ["field", "value"],
        properties: {
          field: { type: "string" },
          value: { type: "string" },
        },
      },
    },
  },
});
type AutomationIntent = NonNullable<Proposal["automation"]>;
function legacyAutomation(raw: unknown): AutomationIntent | undefined {
  if (raw == null) return undefined;
  const invalid = () => { throw new AssistantError("Propozimi i automatizimit nuk është i vlefshëm."); };
  const list = (v: unknown): v is string[] => Array.isArray(v) && v.length <= 16 && v.every(s => typeof s === "string" && s.trim().length > 0 && s.length <= 500);
  if (typeof raw !== "object" || Array.isArray(raw)) return invalid();
  const v = raw as AutomationIntent;
  if (!Array.isArray(v.requestedBehaviors) || !v.requestedBehaviors.length || v.requestedBehaviors.length > 16 || !list(v.assumptions) || !list(v.clarificationQuestions)) return invalid();
  for (const b of v.requestedBehaviors) {
    if (!b || typeof b.description !== "string" || !b.description.trim() || b.description.length > 500 || !list(b.capabilityKeys)) return invalid();
  }
  return { requestedBehaviors: v.requestedBehaviors.map(b => ({ description: b.description, capabilityKeys: [...new Set(b.capabilityKeys)] })), assumptions: v.assumptions, clarificationQuestions: v.clarificationQuestions };
}
function legacyProposal(input: unknown): Proposal {
  if (!input || typeof input !== "object")
    throw new AssistantError(
      "Kërkesa nuk u kuptua. Provo ta shkruash më qartë.",
    );
  const p = input as Proposal;
  if (p.planRelation != null && !["continue", "new"].includes(p.planRelation)) throw new AssistantError("Lidhja me planin nuk është e vlefshme.");
  if (
    !actions.includes(p.action) ||
    typeof p.message !== "string" ||
    p.message.length > 2000 ||
    (p.id !== null && !uuid(p.id)) ||
    !Array.isArray(p.changes) ||
    p.changes.length > 12
  )
    throw new AssistantError("Përgjigjja e asistentit nuk është e vlefshme.");
  if(p.choices!==undefined&&(!Array.isArray(p.choices)||p.choices.length>4||p.choices.some(c=>typeof c!=="string"||!c.trim()||c.length>160))) throw new AssistantError("Zgjedhje të pavlefshme.");
  if (p.action === "product_import" && (p.id !== null || p.changes.length > 1)) throw new AssistantError("Importi përdor vetëm CSV-në ngarkuar.");
  const allowed = ["operation_plan", "configuration_apply"].includes(p.action) ? ["steps"] : ["operation_resume", "configuration_resume"].includes(p.action) ? ["plan_id"] : p.action === "product_import" ? ["fields"] : fields[p.action.split("_")[0]] ?? [];
  const seen = new Set<string>();
  for (const change of p.changes) {
    if (
      !change ||
      !allowed.includes(change.field) ||
      typeof change.value !== "string" ||
      change.value.length > (["operation", "operation_plan", "configuration_apply", "configuration_resume", "workflow_draft"].includes(p.action) ? 24000 : 8000) ||
      seen.has(change.field)
    )
      throw new AssistantError("Asistenti propozoi një fushë të pavlefshme.");
    seen.add(change.field);
  }
  if (p.action.endsWith("_update") && p.action !== "profile_update" && !p.id)
    throw new AssistantError("Specifiko cilin element dëshiron të ndryshosh.");
  if (p.action.endsWith("_create") && p.id)
    throw new AssistantError(
      "Krijimi nuk mund të ndryshojë një element ekzistues.",
    );
  if (p.action.startsWith("workflow_") && (p.id !== null || (!["workflow_draft", "workflow_restore"].includes(p.action) && p.changes.length > 0)))
    throw new AssistantError("Kërkesë e pavlefshme për rrjedhën.");
  if (p.action === "workflow_draft" && (p.changes.length !== 1 || p.changes[0]?.field !== "operations")) throw new AssistantError("Mungojnë ndryshimet e rrjedhës.");
  if (p.action === "workflow_restore" && (p.changes.length !== 1 || p.changes[0]?.field !== "version_id" || !uuid(p.changes[0].value))) throw new AssistantError("Zgjidh një version të vlefshëm.");
  if (p.action === "automation_plan" && (p.id !== null || p.changes.length || !legacyAutomation(p.automation)))
    throw new AssistantError("Plani kërkon qëllimin e strukturuar, pa ndryshime për ekzekutim.");
  if (p.action !== "clarify" && p.action !== "automation_plan" && !p.action.startsWith("workflow_") && !["product_import"].includes(p.action) && !p.changes.length)
    throw new AssistantError("Nuk ka ndryshime për të ruajtur.");
  return { ...p, automation: legacyAutomation((input as Proposal).automation), requestedText: undefined };
}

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
const outcome = (run: () => unknown) => {
  try { return { ok: true, value: run() }; } catch (error) { return { ok: false, type: (error as Error).constructor.name, message: (error as Error).message }; }
};

describe("Assistant proposal contract (Zod) against the hand-written schema and check it replaces", () => {
  const attempts: [string, readonly Action[], boolean][] = [
    ["every action", actions, false],
    ["workflow repair", actions.filter(action => action === "workflow_draft" || action === "clarify"), true],
    ["configuration repair", actions.filter(action => action === "configuration_apply" || action === "clarify"), false],
    ["last attempt", actions.filter(action => !["search", "workflow_load", "product_create"].includes(action)), false],
  ];
  it.each(attempts)("gives the model the same schema: %s", (_label, choices, repair) => {
    expect(canonical(proposalModelSchema(choices, repair))).toEqual(canonical(legacySchema(choices, repair)));
    expect(propertyOrder(proposalModelSchema(choices, repair))).toEqual(propertyOrder(legacySchema(choices, repair)));
    expect((proposalModelSchema(choices, repair).properties as { action: { enum: string[] } }).action.enum).toEqual([...choices]);
  });
  const all = cases();
  it(`was checked against ${all.length} proposals`, () => { expect(all.length).toBeGreaterThan(500); });
  it.each(all.map(value => [JSON.stringify(value)?.slice(0, 160) ?? "undefined", value]))("refuses with the same message, or keeps the same proposal: %s", (_label, value) => {
    // The message is shown to the owner and sent back to the model to correct the proposal: it must be the same text.
    expect(outcome(() => readProposal(structuredClone(value)))).toEqual(outcome(() => legacyProposal(structuredClone(value))));
  });
  it.each(all.map(value => [JSON.stringify(value)?.slice(0, 160) ?? "undefined", (value as { automation?: unknown } | null)?.automation]))("reads the automation intent like before: %s", (_label, value) => {
    expect(outcome(() => readAutomationIntent(structuredClone(value)))).toEqual(outcome(() => legacyAutomation(structuredClone(value))));
  });
  it("reaches every refusal message and many accepted proposals, so the comparison above is not empty", () => {
    const seen = new Map<string, number>();
    for (const value of all) { const o = outcome(() => readProposal(structuredClone(value))); const key = o.ok ? "accepted" : String(o.message); seen.set(key, (seen.get(key) ?? 0) + 1); }
    expect(seen.size).toBe(15); // 14 messages and "accepted"
    expect(seen.get("accepted")).toBeGreaterThan(100);
  });
  it("re-reads a proposal it has already read, as the preparation step does", () => {
    const first = readProposal({ action: "automation_plan", id: null, message: "Plani.", changes: [], automation: intent });
    expect(readProposal({ ...first, requestedText: "Kërkesa" })).toEqual(legacyProposal({ ...first, requestedText: "Kërkesa" }));
  });
});
