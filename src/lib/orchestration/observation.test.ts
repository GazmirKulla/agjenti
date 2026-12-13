import { describe, expect, it } from "vitest";
import { initialSnapshot, type ProcessDefinition } from "./contracts";
import { observationContext, observationHandles, parseObservation, resolveObservation } from "./observation";
import { recordPresentation, transitionCustomer, type Environment } from "./transition";

describe("semantic observation boundary", () => {
  it.each([
    { revision: 0, commands: [], needsClarification: false, authorized: true },
    { revision: 0, commands: [{ kind: "approve", instanceId: "i", waitId: "w", evidence: "yes", presentedAt: 1 }], needsClarification: false },
    { revision: 0, commands: [{ kind: "facts", instanceId: "i", values: [{ fieldId: "email", value: {}, evidence: "yes" }] }], needsClarification: false },
    { revision: -1, commands: [], needsClarification: false },
    { revision: 0, commands: Array.from({ length: 33 }, () => ({ kind: "cancel", instanceId: "i", evidence: "stop" })), needsClarification: false },
    { revision: 0, commands: [{ kind: "execute", tool: "sql" }], needsClarification: false },
  ])("rejects malformed or authority-bearing output %#", value => {
    expect(() => parseObservation(value)).toThrow("invalid_observation");
  });

  it("shows the conversation's progress record to the reading only when there is something to weigh", () => {
    const env: Environment = { mode: "test", now: 0, definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 1000, id: () => "i" };
    const state = initialSnapshot("b", "c", "test");
    expect(observationContext(state, env, { progress: { refusedReadingsInARow: 0, questionsWaitingForOwner: [] } })).not.toHaveProperty("progress");
    const progress = { refusedReadingsInARow: 2, lastRefusal: "invalid_fact", questionsWaitingForOwner: [] };
    expect(observationContext(state, env, { progress })).toMatchObject({ progress });
    expect(observationContext(state, env, { progress: { refusedReadingsInARow: 0, questionsWaitingForOwner: ["A ka garanci?"] } }).progress?.questionsWaitingForOwner).toEqual(["A ka garanci?"]);
  });
  it("shows the business's own fields to the reading as read-only, apart from the fields the customer fills", () => {
    // An order with two fields labelled alike: the line's quantity is the server's, the customer's answer is order_quantity.
    const definition: ProcessDefinition = { id: "order", versionId: "v1", businessId: "b", name: "Order", purpose: "Order a product", offerPolicy: "on_request",
      entry: "qty", fields: [
        { id: "line_quantity", source: "server", subject: "order", label: "Quantity", type: "number", required: true },
        { id: "order_quantity", subject: "order", label: "Quantity", type: "number", required: true }],
      steps: [{ id: "qty", kind: "collect", fieldId: "order_quantity", next: "done" }, { id: "done", kind: "end", label: "Saved" }] };
    const env: Environment = { mode: "test", now: 0, definitions: [definition], startableVersionIds: new Set(["v1"]), tools: [], promptTtlMs: 1000, id: () => "instance" };
    const context = observationContext(initialSnapshot("b", "c", "test"), env);
    expect(context.processes[0].fields.map(field => field.id)).toEqual(["order_quantity"]);
    expect(context.processes[0].readOnlyFields).toEqual([{ id: "line_quantity", label: "Quantity", type: "number" }]);
    const started = transitionCustomer(initialSnapshot("b", "c", "test"), { id: "e", businessId: "b", conversationId: "c", actor: "customer", message: "I want to order" }, parseObservation({
      revision: 0, needsClarification: false, commands: [{ kind: "start", definitionId: "order", versionId: "v1", evidence: "I want to order", initialFacts: [] }],
    }), env);
    const instance = observationContext(started.state, env).instances[0] as { fields: { id: string }[]; readOnlyFields?: unknown };
    expect(instance.fields.map(field => field.id)).toEqual(["order_quantity"]);
    expect(instance.readOnlyFields).toEqual([{ id: "line_quantity", label: "Quantity", type: "number" }]);
  });

  it("includes the entire pending custom field schema before any value has been saved", () => {
    const definition: ProcessDefinition = { id: "inquiry", versionId: "v1", businessId: "b", name: "Inquiry", purpose: "Collect a business contact", offerPolicy: "when_relevant",
      entry: "email", fields: [{ id: "email_registration", subject: "organization", label: "Registration email", type: "email", required: true }],
      steps: [{ id: "email", kind: "collect", fieldId: "email_registration", next: "done" }, { id: "done", kind: "end", label: "Saved" }] };
    const env: Environment = { mode: "test", now: 0, definitions: [definition], startableVersionIds: new Set(["v1"]), tools: [], promptTtlMs: 1000, id: () => "instance" };
    const context = observationContext(initialSnapshot("b", "c", "test"), env);
    expect(context.processes[0].fields).toEqual(definition.fields);
    expect(context.instances).toEqual([]);
    const result = transitionCustomer(initialSnapshot("b", "c", "test"), { id: "e", businessId: "b", conversationId: "c", actor: "customer", message: "Send this inquiry to me@example.test" }, parseObservation({
      revision: 0, needsClarification: false, commands: [{ kind: "start", definitionId: "inquiry", versionId: "v1", evidence: "Send this inquiry", initialFacts: [{ fieldId: "email_registration", value: "me@example.test", evidence: "me@example.test" }] }],
    }), env);
    expect(result.state.instances.instance.status).toBe("completed");
    expect(result.state.instances.instance.facts.email_registration.subject).toBe("organization");
    expect(result.notices.some(n => n.kind === "question")).toBe(false);
  });
  it("includes presented catalog ids and profile memory without treating them as authorization", () => {
    const state = initialSnapshot("b", "c", "test");
    state.profileMemory = { name: { value: "Ana", type: "text" } };
    const env: Environment = { mode: "test", now: 0, definitions: [], startableVersionIds: new Set(), tools: [], promptTtlMs: 1000 };
    const context = observationContext(state, env, { catalog: { kind: "product", entities: [{ id: "p2", displayOrder: 1, available: true, name: "Second" }] }, products: [{ id: "p2", name: "Second" }] });
    expect(context.profileMemory).toEqual({ name: { value: "Ana", type: "text" } });
    expect(context.catalogPresentation).toEqual({ kind: "product", entities: [{ id: "p2", displayOrder: 1, available: true, name: "Second" }] });
    expect(context.catalog.products).toEqual([{ id: "p2", name: "Second" }]);
  });
});

describe("buying interest reading", () => {
  const base = { revision: 0, commands: [], needsClarification: false };
  it("keeps interest only with a kind, a summary and a quote", () => {
    expect(parseObservation({ ...base, interest: { shown: true, kind: "price", summary: "Çmimi i bluzës me foto", evidence: "sa kushton bluza" } }).interest)
      .toEqual({ kind: "price", summary: "Çmimi i bluzës me foto", evidence: "sa kushton bluza" });
    expect(parseObservation({ ...base, interest: { shown: false, kind: "none", summary: "", evidence: "" } }).interest).toBeUndefined();
    expect(parseObservation({ ...base, interest: { shown: true, kind: "price", summary: "", evidence: "sa kushton" } }).interest).toBeUndefined();
    expect(parseObservation({ ...base, interest: { shown: true, kind: "contact", summary: "Do ta telefonojnë", evidence: "" } }).interest).toBeUndefined();
    expect(parseObservation(base).interest).toBeUndefined();
  });
  it("rejects malformed or extra interest fields", () => {
    expect(() => parseObservation({ ...base, interest: { shown: true, kind: "discount", summary: "x", evidence: "x" } })).toThrow();
    expect(() => parseObservation({ ...base, interest: { shown: true, kind: "price", summary: "x", evidence: "x", leadStatus: "won" } })).toThrow();
  });
});

describe("short names for process handles", () => {
  // Synthetic configuration: a contact form with a final review, as in an order or booking confirmation.
  const definition: ProcessDefinition = { id: "inquiry", versionId: "0d3fdff5-160a-5001-a7d5-4e1a14ce263b", businessId: "b", name: "Inquiry", purpose: "Collect a contact", offerPolicy: "when_relevant",
    entry: "email", fields: [{ id: "email", subject: "customer", label: "Email", type: "email", required: true }],
    steps: [{ id: "email", kind: "collect", fieldId: "email", next: "review" }, { id: "review", kind: "confirm", fieldIds: ["email"], label: "Review", yes: "done", no: "done" }, { id: "done", kind: "end", label: "Saved" }] };
  let serial = 0;
  const env: Environment = { mode: "test", now: 1000, definitions: [definition], startableVersionIds: new Set([definition.versionId]), tools: [], promptTtlMs: 60000,
    id: () => `00000000-0000-4000-8000-00000000000${++serial}` };
  const event = (message: string) => ({ id: `e${++serial}`, businessId: "b", conversationId: "c", actor: "customer" as const, message });
  function reviewing() {
    const started = transitionCustomer(initialSnapshot("b", "c", "test"), event("me@example.test"), { revision: 0, needsClarification: false, commands: [
      { kind: "start", definitionId: "inquiry", versionId: definition.versionId, evidence: "me@example.test", initialFacts: [{ fieldId: "email", value: "me@example.test", evidence: "me@example.test" }] }] }, env).state;
    const instance = Object.values(started.instances)[0];
    return recordPresentation(started, [instance.wait!.id], env.now);
  }

  it("shows the model short names and maps its approval back to the delivered review", () => {
    const state = reviewing();
    const handles = observationHandles(state, env);
    const context = observationContext(state, env, undefined, handles);
    expect(context.processes[0].versionId).toBe("v1");
    expect(context.instances[0]).toMatchObject({ id: "p1", versionId: "v1", pending: { id: "w1", instanceId: "p1", kind: "approval" } });
    const observation = resolveObservation(parseObservation({ revision: state.revision, needsClarification: false,
      commands: [{ kind: "approve", instanceId: "p1", waitId: "w1", evidence: "yes" }] }), handles);
    const instance = Object.values(state.instances)[0];
    expect(observation.commands[0]).toMatchObject({ instanceId: instance.id, waitId: instance.wait!.id });
    expect(transitionCustomer(state, event("yes"), observation, env).state.instances[instance.id].status).toBe("completed");
  });

  it("refuses a name it did not issue, like any unknown identifier", () => {
    const state = reviewing();
    const handles = observationHandles(state, env);
    const observation = resolveObservation(parseObservation({ revision: state.revision, needsClarification: false,
      commands: [{ kind: "approve", instanceId: "p1", waitId: "w2", evidence: "yes" }] }), handles);
    expect(() => transitionCustomer(state, event("yes"), observation, env)).toThrow("invalid_approval_target");
  });

  it("shows an ended process only by its name and outcome", () => {
    const state = reviewing();
    const handles = observationHandles(state, env);
    const done = transitionCustomer(state, event("yes"), resolveObservation(parseObservation({ revision: state.revision, needsClarification: false,
      commands: [{ kind: "approve", instanceId: "p1", waitId: "w1", evidence: "yes" }] }), handles), env).state;
    expect(observationContext(done, env, undefined, observationHandles(done, env)).instances).toEqual([{ id: "p1", definitionId: "inquiry", status: "completed" }]);
  });
});
