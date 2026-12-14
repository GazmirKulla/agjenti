import { describe, expect, it } from "vitest";
import { expectLeftOut } from "./left-out-test-support";
import { initialSnapshot, type CustomerCommand, type ProcessDefinition, type Snapshot } from "./contracts";
import { authorizeDispatch, recordPresentation, transitionActionResult, transitionCustomer, transitionWaitEvent, type Environment } from "./transition";

// Synthetic configuration based on the observed registration failure. No real customer data.
const definition: ProcessDefinition = {
  id: "registration", versionId: "v1", businessId: "business-1", name: "Registration", purpose: "Register an organization",
  offerPolicy: "when_relevant", entry: "name",
  fields: [
    { id: "organization_name", subject: "organization", label: "Organization name", type: "text", required: true },
    { id: "registration_email", subject: "organization", label: "Registration email", type: "email", required: true },
  ],
  steps: [
    { id: "name", kind: "collect", fieldId: "organization_name", next: "email" },
    { id: "email", kind: "collect", fieldId: "registration_email", next: "confirm" },
    { id: "confirm", kind: "confirm", fieldIds: ["organization_name", "registration_email"], label: "Review registration", yes: "create", no: "cancelled" },
    { id: "create", kind: "effect", tool: "business.provision", toolVersion: 1, inputs: { name: "organization_name", email: "registration_email" }, next: "done", failed: "staff" },
    { id: "done", kind: "end", label: "Registration complete" },
    { id: "cancelled", kind: "end", label: "Registration declined" },
    { id: "staff", kind: "handoff", label: "Contact staff" },
  ],
};
function harness(overrides: Partial<Environment> = {}) {
  let serial = 0;
  const env: Environment = { mode: "test", now: 1000, definitions: [structuredClone(definition)], startableVersionIds: new Set(["v1"]),
    promptTtlMs: 60000, id: () => `id-${++serial}`,
    tools: [{ key: "business.provision", version: 1, effect: "write", approval: "required", allowed: true,
      inputs: [{ key: "name", type: "text", required: true }, { key: "email", type: "email", required: true }] }], ...overrides };
  const initial = initialSnapshot("business-1", "conversation-1", env.mode);
  function turn(state: Snapshot, message: string, commands: CustomerCommand[]) {
    return transitionCustomer(state, { id: `event-${++serial}`, businessId: state.businessId, conversationId: state.conversationId, message, actor: "customer" },
      { revision: state.revision, commands, needsClarification: false }, env);
  }
  function started() { return turn(initial, "Register my business", [{ kind: "start", initialFacts: [], definitionId: "registration", versionId: "v1", evidence: "Register my business" }]).state; }
  function reviewed() {
    const state = started();
    const id = state.focusId!;
    const result = turn(state, "Cosmetics Demo, demo@example.test", [{ kind: "facts", instanceId: id, values: [
      { fieldId: "organization_name", value: "Cosmetics Demo", evidence: "Cosmetics Demo" },
      { fieldId: "registration_email", value: "demo@example.test", evidence: "demo@example.test" },
    ] }]);
    return recordPresentation(result.state, [result.state.instances[id].wait!.id], env.now);
  }
  function approved() {
    const state = reviewed();
    return turn(state, "Go ahead", [{ kind: "approve", instanceId: state.focusId!, waitId: state.instances[state.focusId!].wait!.id, evidence: "Go ahead" }]);
  }
  return { initial, env, turn, started, reviewed, approved };
}

describe("generic process transitions", () => {
  it("a post sent without words starts, offers and approves nothing, and is not refused as unclear", () => {
    const h = harness();
    const quiet = h.turn(h.initial, "", [{ kind: "start", initialFacts: [], definitionId: "registration", versionId: "v1", evidence: "a caption" },
      { kind: "offer", definitionId: "registration", versionId: "v1", evidence: "" }]);
    expect(quiet.notices).toEqual([]);
    expect(Object.keys(quiet.state.instances)).toEqual([]);
    const state = h.reviewed(), wait = state.instances[state.focusId!].wait!.id;
    const still = h.turn(state, " ", [{ kind: "approve", instanceId: state.focusId!, waitId: wait, evidence: "Go ahead" }]);
    expect(still.actions).toEqual([]);
    expect(still.state.instances[state.focusId!].wait?.id).toBe(wait);
  });
  it("registers with one email answer and a delivered confirmation, without an order intent", () => {
    const h = harness();
    let result = h.turn(h.initial, "I sell cosmetics", [{ kind: "offer", definitionId: "registration", versionId: "v1", evidence: "I sell cosmetics" }]);
    const offer = result.notices[0].targetId!;
    result.state = recordPresentation(result.state, [offer], h.env.now);
    result = h.turn(result.state, "Let's set it up", [{ kind: "accept_offer", initialFacts: [], offerId: offer, evidence: "Let's set it up" }]);
    const id = result.state.focusId!;
    result = h.turn(result.state, "Cosmetics Demo", [{ kind: "facts", instanceId: id, values: [{ fieldId: "organization_name", value: "Cosmetics Demo", evidence: "Cosmetics Demo" }] }]);
    expect(result.notices[0].field?.id).toBe("registration_email");
    result = h.turn(result.state, "demo@example.test", [{ kind: "facts", instanceId: id, values: [{ fieldId: "registration_email", value: "demo@example.test", evidence: "demo@example.test" }] }]);
    const waitId = result.state.instances[id].wait!.id;
    expect(result.notices[0].kind).toBe("approval");
    expect(result.state.instances[id].facts.organization_name.subject).toBe("organization");
    expect(Object.keys(result.state.instances[id].facts)).toEqual(["organization_name", "registration_email"]);
    result.state = recordPresentation(result.state, [waitId], h.env.now);
    result = h.turn(result.state, "What does this include?", []);
    expect(result.state.instances[id].wait?.id).toBe(waitId);
    result = h.turn(result.state, "Proceed with those details", [{ kind: "approve", instanceId: id, waitId, evidence: "Proceed with those details" }]);
    expect(result.actions).toHaveLength(1);
    const action = authorizeDispatch(result.state, id, result.actions[0].id, h.env);
    expect(action.input).toEqual({ name: "Cosmetics Demo", email: "demo@example.test" });
    result = transitionActionResult(result.state, { instanceId: id, actionId: action.id, status: "simulated", output: { invitation: "test-only" } }, h.env);
    expect(result.state.instances[id].status).toBe("completed");
    expect(result.state.instances[id].action?.status).toBe("simulated");
  });

  it("supports collection-only processes without an external action", () => {
    const collect: ProcessDefinition = { ...definition, id: "inquiry", steps: [definition.steps[0], { ...definition.steps[1], next: "done" } as ProcessDefinition["steps"][number], definition.steps[4]] };
    const h = harness({ definitions: [collect], tools: [] });
    let result = h.turn(h.initial, "Send my inquiry", [{ kind: "start", initialFacts: [], definitionId: "inquiry", versionId: "v1", evidence: "Send my inquiry" }]);
    result = h.turn(result.state, "Cosmetics Demo demo@example.test", [{ kind: "facts", instanceId: result.state.focusId!, values: [
      { fieldId: "organization_name", value: "Cosmetics Demo", evidence: "Cosmetics Demo" },
      { fieldId: "registration_email", value: "demo@example.test", evidence: "demo@example.test" },
    ] }]);
    expect(result.notices[0].kind).toBe("completed");
    expect(result.actions).toEqual([]);
  });

  it("keeps two requests with identical data distinct", () => {
    const h = harness();
    const a = h.approved();
    let b = h.turn(a.state, "Register another business", [{ kind: "start", initialFacts: [], definitionId: "registration", versionId: "v1", evidence: "Register another business" }]);
    const id = b.state.focusId!;
    b = h.turn(b.state, "Cosmetics Demo demo@example.test", [{ kind: "facts", instanceId: id, values: [
      { fieldId: "organization_name", value: "Cosmetics Demo", evidence: "Cosmetics Demo" },
      { fieldId: "registration_email", value: "demo@example.test", evidence: "demo@example.test" },
    ] }]);
    const waitId = b.state.instances[id].wait!.id;
    b.state = recordPresentation(b.state, [waitId], h.env.now);
    b = h.turn(b.state, "Confirm", [{ kind: "approve", instanceId: id, waitId, evidence: "Confirm" }]);
    expect(b.actions[0].id).not.toBe(a.actions[0].id);
    expect(b.actions[0].inputDigest).toBe(a.actions[0].inputDigest);
    expect(Object.keys(b.state.instances)).toHaveLength(2);
  });

  it("keeps a pending collect field through an informational turn with no process commands", () => {
    const h = harness();
    const state = h.started();
    const id = state.focusId!, wait = structuredClone(state.instances[id].wait);
    const next = h.turn(state, "How does this work?", []);
    expect(next.state.instances[id].wait).toEqual(wait);
    expect(next.state.instances[id].facts).toEqual({});
    expect(next.actions).toEqual([]);
  });

  it("retains facts and the pending target through suspension and resumption", () => {
    const h = harness();
    const state = h.reviewed();
    const id = state.focusId!;
    let result = h.turn(state, "Pause this", [{ kind: "suspend", instanceId: id, evidence: "Pause this" }]);
    expect(result.state.instances[id].status).toBe("suspended");
    result = h.turn(result.state, "Continue", [{ kind: "resume", instanceId: id, evidence: "Continue" }]);
    expect(result.state.instances[id].facts).toEqual(state.instances[id].facts);
    expect(result.state.instances[id].wait).toEqual(state.instances[id].wait);
  });

  it("resumes a paused process when the customer gives its details", () => {
    // Production 2026-12-10 (barriera): the order was paused, and the phone, city and quantity the customer then
    // gave were refused whole (facts_not_expected), so the agent kept asking for them.
    const h = harness();
    const state = h.reviewed();
    const id = state.focusId!;
    const paused = h.turn(state, "Pause this", [{ kind: "suspend", instanceId: id, evidence: "Pause this" }]).state;
    expect(paused.instances[id].status).toBe("suspended");
    const result = h.turn(paused, "Use new@example.test", [{ kind: "facts", instanceId: id, values: [{ fieldId: "registration_email", value: "new@example.test", evidence: "new@example.test" }] }]);
    expect(result.state.instances[id].status).not.toBe("suspended");
    expect(result.state.instances[id].suspendedStatus).toBeUndefined();
    expect(result.state.instances[id].facts.registration_email.value).toBe("new@example.test");
    expect(result.state.focusId).toBe(id);
  });

  it("invalidates the old approval after a correction and presents a new target", () => {
    const h = harness();
    const state = h.reviewed();
    const id = state.focusId!;
    const oldWait = state.instances[id].wait!.id;
    const corrected = h.turn(state, "Use new@example.test", [{ kind: "facts", instanceId: id, values: [{ fieldId: "registration_email", value: "new@example.test", evidence: "new@example.test" }] }]);
    expect(corrected.state.instances[id].wait!.id).not.toBe(oldWait);
    expect(corrected.state.instances[id].wait!.presentedAt).toBeUndefined();
    expect(() => h.turn(corrected.state, "Confirm", [{ kind: "approve", instanceId: id, waitId: oldWait, evidence: "Confirm" }])).toThrow("invalid_approval_target");
    expect(corrected.actions).toEqual([]);
  });

  it.each(["before", "after"])("does not authorize correction and approval of old data in one event (%s)", order => {
    const h = harness();
    const state = h.reviewed();
    const id = state.focusId!;
    const facts: CustomerCommand = { kind: "facts", instanceId: id, values: [{ fieldId: "registration_email", value: "new@example.test", evidence: "new@example.test" }] };
    const approval: CustomerCommand = { kind: "approve", instanceId: id, waitId: state.instances[id].wait!.id, evidence: "Confirm" };
    const oldWait = state.instances[id].wait!.id;
    const result = h.turn(state, "Confirm, use new@example.test", order === "before" ? [facts, approval] : [approval, facts]);
    // The correction is kept; the agreement to the old data counts for nothing; the updated review waits for its own answer.
    expect(result.state.instances[id].facts.registration_email.value).toBe("new@example.test");
    expect(result.actions).toEqual([]);
    expect(result.state.instances[id].approval).toBeUndefined();
    expect(result.state.instances[id].confirmedReviews ?? []).toEqual([]);
    expect(result.state.instances[id]).toMatchObject({ status: "waiting_approval" });
    expect(result.state.instances[id].wait!.id).not.toBe(oldWait);
    expect(result.state.instances[id].wait!.presentedAt).toBeUndefined();
    expect(result.notices).toContainEqual({ kind: "clarify", instanceId: id, reason: "approval_after_correction" });
    expect(state.instances[id].facts.registration_email.value).toBe("demo@example.test");
    // Only an answer to the updated review, once presented, approves; the old one never does.
    expect(() => h.turn(result.state, "Confirm", [{ kind: "approve", instanceId: id, waitId: oldWait, evidence: "Confirm" }])).toThrow("invalid_approval_target");
    const shown = recordPresentation(result.state, [result.state.instances[id].wait!.id], h.env.now);
    const done = h.turn(shown, "Confirm", [{ kind: "approve", instanceId: id, waitId: shown.instances[id].wait!.id, evidence: "Confirm" }]);
    expect(done.actions).toHaveLength(1);
    expect(done.actions[0].input).toMatchObject({ email: "new@example.test" });
  });
  it("still approves a review agreed together with an informational question", () => {
    const h = harness();
    const state = h.reviewed();
    const id = state.focusId!;
    const message = "Yes, go ahead. How long does it take?";
    const result = h.turn(state, message, [{ kind: "approve", instanceId: id, waitId: state.instances[id].wait!.id, evidence: "Yes, go ahead" }]);
    expect(result.actions).toHaveLength(1);
    expect(result.notices.some(n => n.reason === "approval_after_correction")).toBe(false);
  });

  // An expired review is not approved either: it is shown again ("agreeing to a review that expired").
  it.each(["unpresented", "wrong-target"])("rejects %s confirmation", reason => {
    const h = harness();
    const state = h.reviewed();
    const id = state.focusId!;
    if (reason === "unpresented") delete state.instances[id].wait!.presentedAt;
    expect(() => h.turn(state, "Yes", [{ kind: "approve", instanceId: id, waitId: reason === "wrong-target" ? "other" : state.instances[id].wait!.id, evidence: "Yes" }])).toThrow("invalid_approval_target");
  });

  it("rejects stale observations, foreign tenants and hallucinated evidence", () => {
    const h = harness();
    const event = { id: "event", businessId: "business-1", conversationId: "conversation-1", message: "hello", actor: "customer" as const };
    expect(() => transitionCustomer(h.initial, event, { revision: 8, commands: [], needsClarification: false }, h.env)).toThrow("stale_observation");
    expect(() => transitionCustomer(h.initial, { ...event, businessId: "foreign" }, { revision: 0, commands: [], needsClarification: false }, h.env)).toThrow("event_scope_mismatch");
    expect(() => h.turn(h.initial, "hello", [{ kind: "start", initialFacts: [], definitionId: "registration", versionId: "v1", evidence: "register" }])).toThrow("invalid_evidence");
  });

  it("keeps the valid details of a message and leaves out only the value that fails its check", () => {
    const h = harness();
    const state = h.started();
    const before = structuredClone(state);
    const result = h.turn(state, "Demo invalid-email", [{ kind: "facts", instanceId: state.focusId!, values: [
      { fieldId: "organization_name", value: "Demo", evidence: "Demo" },
      { fieldId: "registration_email", value: "invalid-email", evidence: "invalid-email" },
    ] }]);
    expect(result.state.instances[state.focusId!].facts.organization_name?.value).toBe("Demo");
    expectLeftOut(result, "registration_email", "invalid-email");
    expect(state).toEqual(before);
  });
  it("still refuses a whole reading that names a field the process does not have", () => {
    const h = harness();
    const state = h.started();
    expect(() => h.turn(state, "Demo", [{ kind: "facts", instanceId: state.focusId!, values: [
      { fieldId: "organization_name", value: "Demo", evidence: "Demo" }, { fieldId: "invented", value: "Demo", evidence: "Demo" },
    ] }])).toThrow("invalid_fact");
  });

  it("blocks dispatch when permissions are revoked or confirmation expires", () => {
    const h = harness();
    const result = h.approved();
    const action = result.actions[0];
    h.env.tools[0].allowed = false;
    expect(() => authorizeDispatch(result.state, action.instanceId, action.id, h.env)).toThrow("tool_unavailable");
    h.env.tools[0].allowed = true;
    h.env.now += 60001;
    expect(() => authorizeDispatch(result.state, action.instanceId, action.id, h.env)).toThrow("approval_required");
  });

  it("keeps uncertain effects waiting for reconciliation without preparing a retry", () => {
    const h = harness();
    const result = h.approved();
    const action = result.actions[0];
    const unknown = transitionActionResult(result.state, { instanceId: action.instanceId, actionId: action.id, status: "unknown", output: {} }, h.env);
    expect(unknown.actions).toEqual([]);
    expect(unknown.state.instances[action.instanceId].status).toBe("waiting_effect");
    expect(() => authorizeDispatch(unknown.state, action.instanceId, action.id, h.env)).toThrow("action_not_dispatchable");
    expect(() => h.turn(unknown.state, "Try again", [{ kind: "cancel", instanceId: action.instanceId, evidence: "Try again" }])).toThrow("instance_not_editable");
    const recovered = transitionActionResult(unknown.state, { instanceId: action.instanceId, actionId: action.id, status: "succeeded", output: {} }, h.env);
    expect(recovered.state.instances[action.instanceId].status).toBe("completed");
  });

  it("correlates a durable wait and distinguishes expiry from completion", () => {
    const waiting: ProcessDefinition = { ...definition, fields: [], entry: "timer", steps: [
      { id: "timer", kind: "wait", eventType: "callback", timeoutMs: 5000, next: "done", expired: "staff" }, definition.steps[4], definition.steps[6],
    ] };
    const h = harness({ definitions: [waiting] });
    const state = h.started();
    const id = state.focusId!;
    const target = { instanceId: id, waitId: state.instances[id].wait!.id, eventType: "callback" };
    expect(() => transitionWaitEvent(state, { ...target, waitId: "other" }, h.env)).toThrow("unexpected_wait_event");
    expect(transitionWaitEvent(state, target, h.env).state.instances[id].status).toBe("completed");
    h.env.now += 5000;
    expect(transitionWaitEvent(state, target, h.env).state.instances[id].status).toBe("handoff");
  });

  it("re-evaluates an earlier condition after a correction instead of bypassing new requirements", () => {
    const shipping: ProcessDefinition = { ...definition, entry: "delivery", fields: [
      { id: "delivery", subject: "order", label: "Delivery", type: "boolean", required: true },
      { id: "address", subject: "order", label: "Address", type: "text", required: true },
    ], steps: [
      { id: "delivery", kind: "collect", fieldId: "delivery", next: "route" },
      { id: "route", kind: "condition", fieldId: "delivery", operator: "equals", value: true, yes: "address", no: "review" },
      { id: "address", kind: "collect", fieldId: "address", next: "review" },
      { id: "review", kind: "confirm", fieldIds: ["delivery"], label: "Review", yes: "done", no: "cancelled" }, definition.steps[4], definition.steps[5],
    ] };
    const h = harness({ definitions: [shipping] });
    let state = h.started();
    const id = state.focusId!;
    state = h.turn(state, "Pickup", [{ kind: "facts", instanceId: id, values: [{ fieldId: "delivery", value: false, evidence: "Pickup" }] }]).state;
    expect(state.instances[id].stepId).toBe("review");
    const corrected = h.turn(state, "Please deliver it instead", [{ kind: "facts", instanceId: id, values: [{ fieldId: "delivery", value: true, evidence: "deliver it instead" }] }]);
    expect(corrected.notices[0].field?.id).toBe("address");
    expect(corrected.actions).toEqual([]);
  });

  it("does not activate a process from an undelivered offer", () => {
    const h = harness();
    const offered = h.turn(h.initial, "Cosmetics", [{ kind: "offer", definitionId: "registration", versionId: "v1", evidence: "Cosmetics" }]);
    expect(() => h.turn(offered.state, "Yes", [{ kind: "accept_offer", offerId: offered.notices[0].targetId!, evidence: "Yes", initialFacts: [] }])).toThrow("offer_not_presented_or_expired");
  });

  it("keeps a second delivered receipt idempotent and ignores a replaced target", () => {
    const h = harness();
    const state = h.reviewed();
    const waitId = state.instances[state.focusId!].wait!.id;
    expect(recordPresentation(state, [waitId, "obsolete"], h.env.now)).toEqual(state);
  });

  it("rejects a simulated effect receipt in live mode", () => {
    const h = harness();
    const result = h.approved();
    const action = result.actions[0];
    expect(() => transitionActionResult({ ...result.state, mode: "live" }, { instanceId: action.instanceId, actionId: action.id, status: "simulated", output: {} }, { ...h.env, mode: "live" })).toThrow("simulation_in_live_mode");
  });

  it.each([true, false])("handles an explicit field skip with required=%s", required => {
    const inquiry: ProcessDefinition = { ...definition, fields: [{ ...definition.fields[0], required }], steps: [
      { ...definition.steps[0], next: "done" } as ProcessDefinition["steps"][number], definition.steps[4],
    ] };
    const h = harness({ definitions: [inquiry] });
    let state = h.started();
    const id = state.focusId!, waitId = state.instances[id].wait!.id;
    state = recordPresentation(state, [waitId], h.env.now);
    const skip = () => h.turn(state, "I'd rather leave this blank", [{ kind: "skip_field", instanceId: id, waitId, evidence: "leave this blank" }]);
    if (required) expect(skip).toThrow("field_not_skippable");
    else {
      const result = skip();
      expect(result.state.instances[id].status).toBe("completed");
      expect(result.state.instances[id].facts).toEqual({});
      expect(result.state.instances[id].skippedFields?.organization_name.evidence).toBe("leave this blank");
    }
  });
  it("applies stored profile memory on start without requiring it in the current message", () => {
    const lead: ProcessDefinition = { id: "lead", versionId: "v1", businessId: "business-1", name: "Lead", purpose: "Collect a contact", offerPolicy: "on_request", entry: "name",
      fields: [{ id: "customer_name", subject: "customer", label: "Name", type: "text", required: true, min: 2, max: 120 }, { id: "note", subject: "customer", label: "Note", type: "text", required: true }],
      steps: [{ id: "name", kind: "collect", fieldId: "customer_name", next: "note" }, { id: "note", kind: "collect", fieldId: "note", next: "done" }, { id: "done", kind: "end", label: "Saved" }] };
    const h = harness({ definitions: [lead] });
    const state = { ...h.initial, profileMemory: { name: { value: "Ana Demo", type: "text" as const } } };
    const result = h.turn(state, "I want to leave a request", [{ kind: "start", definitionId: "lead", versionId: "v1", evidence: "leave a request", initialFacts: [] }]);
    const id = result.state.focusId!;
    expect(result.state.instances[id].facts.customer_name).toMatchObject({ value: "Ana Demo", evidence: "profile_memory" });
    expect(result.state.instances[id].wait?.fieldId).toBe("note");
  });
  it("does not overwrite an already collected customer field with profile memory", () => {
    const lead: ProcessDefinition = { id: "lead", versionId: "v1", businessId: "business-1", name: "Lead", purpose: "Collect a contact", offerPolicy: "on_request", entry: "name",
      fields: [{ id: "customer_name", subject: "customer", label: "Name", type: "text", required: true, min: 2, max: 120 }, { id: "note", subject: "customer", label: "Note", type: "text", required: true }],
      steps: [{ id: "name", kind: "collect", fieldId: "customer_name", next: "note" }, { id: "note", kind: "collect", fieldId: "note", next: "done" }, { id: "done", kind: "end", label: "Saved" }] };
    const h = harness({ definitions: [lead] });
    const state = { ...h.initial, profileMemory: { name: { value: "Old name", type: "text" as const } } };
    const result = h.turn(state, "My name is Current name", [{ kind: "start", definitionId: "lead", versionId: "v1", evidence: "Current name",
      initialFacts: [{ fieldId: "customer_name", value: "Current name", evidence: "Current name" }] }]);
    const id = result.state.focusId!;
    expect(result.state.instances[id].facts.customer_name).toMatchObject({ value: "Current name", evidence: "Current name" });
    expect(result.state.instances[id].wait?.fieldId).toBe("note");
  });
});

describe("facts quoting the customer's earlier messages of the same request", () => {
  const start = (initialFacts: { fieldId: string; value: string; evidence: string }[]): CustomerCommand =>
    ({ kind: "start", definitionId: "registration", versionId: "v1", evidence: "yes, set it up", initialFacts });
  const withHistory = (h: ReturnType<typeof harness>, history: Snapshot["history"]): Snapshot => ({ ...h.initial, history });

  it("starts with a value the customer gave two turns earlier, then accepts a later answer from the current message", () => {
    const h = harness();
    const state = withHistory(h, [
      { role: "user", content: "Can you register Cosmetics Demo for me?", at: 900 },
      { role: "assistant", content: "Sure, shall I set it up?", at: 900 },
    ]);
    const result = h.turn(state, "yes, set it up", [start([{ fieldId: "organization_name", value: "Cosmetics Demo", evidence: "Cosmetics Demo" }])]);
    const instance = result.state.instances[result.state.focusId!];
    expect(instance.facts.organization_name?.value).toBe("Cosmetics Demo");
    expect(result.notices[0].field?.id).toBe("registration_email");
  });

  it("accepts a quote that differs from the customer's message only in ë/ç, case or spacing, as one continuous piece", () => {
    const h = harness();
    const state = withHistory(h, [{ role: "user", content: "dua te regjistroj  Kafe Cajupi te henen", at: 900 }]);
    // The model restores the letters the customer left out: "të hënën", "Çajupi".
    const agree = (evidence: string): CustomerCommand => ({ kind: "start", definitionId: "registration", versionId: "v1", evidence: "Po, në rregull",
      initialFacts: [{ fieldId: "organization_name", value: "Kafe Çajupi", evidence }] });
    const result = h.turn(state, "Po, ne rregull", [agree("Kafe Çajupi të hënën")]);
    expect(result.state.instances[result.state.focusId!].facts.organization_name?.value).toBe("Kafe Çajupi");
    // Still a quote: words the customer did not write, or pieces joined from apart, are refused.
    for (const quote of ["Kafe Çajupi të martën", "regjistroj Kafe të hënën", "\u0308"]) expect(() => h.turn(state, "Po, ne rregull", [agree(quote)])).toThrow("invalid_evidence");
  });

  it.each([
    ["the assistant's words", [{ role: "user" as const, content: "Register me", at: 900 }, { role: "assistant" as const, content: "Is it Cosmetics Demo?", at: 900 }]],
    ["a request that already ended", [{ role: "user" as const, content: "Cosmetics Demo", at: 800 }, { role: "assistant" as const, content: "Done.", at: 800, closed: true as const }]],
    ["a message older than a day", [{ role: "user" as const, content: "Cosmetics Demo", at: 1000 - 25 * 3600000 }]],
    ["a stored turn without a server time", [{ role: "user" as const, content: "Cosmetics Demo" }]],
  ])("rejects a fact quoting %s", (_, history) => {
    const h = harness();
    expect(() => h.turn(withHistory(h, history), "yes, set it up", [start([{ fieldId: "organization_name", value: "Cosmetics Demo", evidence: "Cosmetics Demo" }])]))
      .toThrow("invalid_evidence");
  });

  // MF-62 (RCA 4 Dec): the customer asked to order, that turn failed, and their next messages gave the details.
  it("starts a process the customer asked for earlier in the same request", () => {
    const h = harness();
    const state = withHistory(h, [{ role: "user", content: "Register my business", at: 900 }]);
    const result = h.turn(state, "ok", [{ kind: "start", initialFacts: [], definitionId: "registration", versionId: "v1", evidence: "Register my business" }]);
    expect(Object.keys(result.state.instances)).toHaveLength(1);
  });

  it.each([
    ["the business's or staff's words", [{ role: "assistant" as const, content: "Register my business here", at: 900 }]],
    ["a request that already ended", [{ role: "user" as const, content: "Register my business", at: 800 }, { role: "assistant" as const, content: "Done.", at: 800, closed: true as const }]],
    ["a message older than a day", [{ role: "user" as const, content: "Register my business", at: 1000 - 25 * 3600000 }]],
  ])("does not start a process from %s", (_, history) => {
    const h = harness();
    expect(() => h.turn(withHistory(h, history), "ok", [{ kind: "start", initialFacts: [], definitionId: "registration", versionId: "v1", evidence: "Register my business" }]))
      .toThrow("invalid_evidence");
  });

  it("keeps approvals and other commands bound to the current message", () => {
    const h = harness();
    const reviewed = { ...h.reviewed(), history: [{ role: "user" as const, content: "Go ahead", at: 900 }] };
    expect(() => h.turn(reviewed, "hmm", [{ kind: "approve", instanceId: reviewed.focusId!, waitId: reviewed.instances[reviewed.focusId!].wait!.id, evidence: "Go ahead" }]))
      .toThrow("invalid_evidence");
  });
});

describe("agreeing to a review that expired", () => {
  it("shows the current review again without acting, then accepts agreement to the new one", () => {
    const h = harness();
    const state = h.reviewed();
    const id = state.focusId!, expired = state.instances[id].wait!.id;
    h.env.now = state.instances[id].wait!.expiresAt + 1;
    const again = h.turn(state, "Po, konfirmoj", [{ kind: "approve", instanceId: id, waitId: expired, evidence: "Po, konfirmoj" }]);
    const fresh = again.state.instances[id].wait!;
    expect(again.state.instances[id].status).toBe("waiting_approval");
    expect(fresh.id).not.toBe(expired);
    expect(again.actions).toEqual([]);
    expect(again.notices).toContainEqual(expect.objectContaining({ kind: "approval", targetId: fresh.id }));
    const presented = recordPresentation(again.state, [fresh.id], h.env.now);
    const approved = h.turn(presented, "Po", [{ kind: "approve", instanceId: id, waitId: fresh.id, evidence: "Po" }]);
    expect(approved.actions[0]).toMatchObject({ tool: "business.provision" });
  });
});

describe("delivery details the customer already gave", () => {
  // Synthetic order-like form: the customer fields an order asks for, then a product note.
  const order: ProcessDefinition = { id: "order", versionId: "v1", businessId: "business-1", name: "Order", purpose: "Take an order", offerPolicy: "on_request", entry: "name",
    fields: ["name", "phone", "city", "address"].map(name => ({ id: `customer_${name}`, subject: "customer", label: name, type: "text" as const, required: true }))
      .concat([{ id: "item", subject: "order", label: "Item", type: "text", required: true }]),
    steps: [...["name", "phone", "city", "address"].map((name, i, all) => ({ id: name, kind: "collect" as const, fieldId: `customer_${name}`, next: all[i + 1] ?? "item" })),
      { id: "item", kind: "collect", fieldId: "item", next: "done" }, { id: "done", kind: "end", label: "Saved" }] };
  const details = { name: "Arta Testi", phone: "0691234567", city: "Tiranë", address: "Rruga Test 10" };
  it("reuses the city and address of an earlier order in the conversation, and the stored ones in a new conversation", () => {
    const h = harness({ definitions: [order] });
    const message = Object.values(details).join(", ") + ", libri A";
    const first = h.turn(h.initial, message, [{ kind: "start", definitionId: "order", versionId: "v1", evidence: message,
      initialFacts: [...Object.entries(details).map(([k, v]) => ({ fieldId: `customer_${k}`, value: v, evidence: v })), { fieldId: "item", value: "libri A", evidence: "libri A" }] }]).state;
    const again = h.turn(first, "edhe libri B", [{ kind: "start", definitionId: "order", versionId: "v1", evidence: "edhe libri B", initialFacts: [] }]);
    const next = again.state.instances[again.state.focusId!];
    expect(next.facts.customer_city).toMatchObject({ value: "Tiranë", evidence: "conversation_memory" });
    expect(next.facts.customer_address).toMatchObject({ value: "Rruga Test 10", evidence: "conversation_memory" });
    expect(next.wait?.fieldId).toBe("item");
    const stored = { ...h.initial, profileMemory: { city: { value: "Durrës", type: "text" as const }, address: { value: "Lagja 1", type: "text" as const } } };
    const fresh = h.turn(stored, "dua libri C", [{ kind: "start", definitionId: "order", versionId: "v1", evidence: "dua libri C", initialFacts: [] }]);
    expect(fresh.state.instances[fresh.state.focusId!].facts.customer_address).toMatchObject({ value: "Lagja 1", evidence: "profile_memory" });
  });
});
