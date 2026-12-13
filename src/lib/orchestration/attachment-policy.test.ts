import { describe, expect, it } from "vitest";
import { initialSnapshot, type ProcessDefinition } from "./contracts";
import { offeredPhotos, transitionCustomer, recordPresentation, type Environment } from "./transition";
import { observationContext, observationHandles, parseObservation, resolveObservation } from "./observation";
import { digest } from "./definition";
const definition: ProcessDefinition = { id: "photo", versionId: "v", businessId: "b", name: "Photo", purpose: "Collect a photo", offerPolicy: "on_request", entry: "photo",
  fields: [{ id: "image", label: "Photo", subject: "request", type: "photo", required: true }],
  steps: [{ id: "photo", kind: "collect", fieldId: "image", next: "done" }, { id: "done", kind: "end", label: "Collected" }] };
const event = { id: "start", businessId: "b", conversationId: "c", message: "Start", actor: "customer" as const };
function setup() {
  const env: Environment = { mode: "test", now: 10, promptTtlMs: 1000, definitions: [definition], startableVersionIds: new Set(["v"]), tools: [] };
  const state = transitionCustomer(initialSnapshot("b", "c", "test"), event, { revision: 0, needsClarification: false,
    commands: [{ kind: "start", definitionId: "photo", versionId: "v", initialFacts: [], evidence: "Start" }] }, env).state;
  return { env, state, id: state.focusId! };
}
it("accepts a verified attachment only for an already delivered photo prompt", () => {
  const h = setup(); h.env.photoReceived = true;
  const observation = { revision: h.state.revision, needsClarification: false, commands: [] };
  expect(transitionCustomer(h.state, { ...event, id: "attachment", message: "" }, observation, h.env).state.instances[h.id].status).toBe("waiting_input");
  const delivered = recordPresentation(h.state, [h.state.instances[h.id].wait!.id], 10);
  const result = transitionCustomer(delivered, { ...event, id: "attachment", message: "" }, { ...observation, revision: delivered.revision }, h.env);
  expect(result.state.instances[h.id].status).toBe("completed");
  expect(result.state.instances[h.id].facts.image).toMatchObject({ value: true, eventId: "attachment", evidence: "attachment:attachment" });
});
it("refuses model-supplied photo claims", () => {
  const h = setup();
  expect(() => transitionCustomer(h.state, event, { revision: h.state.revision, needsClarification: false,
    commands: [{ kind: "facts", instanceId: h.id, values: [{ fieldId: "image", value: true, evidence: "Start" }] }] }, h.env)).toThrow("invalid_fact");
});
it("never assigns one attachment to two pending photo requests", () => {
  const h = setup();
  const second = transitionCustomer(h.state, { ...event, id: "second" }, { revision: h.state.revision, needsClarification: false,
    commands: [{ kind: "start", definitionId: "photo", versionId: "v", initialFacts: [], evidence: "Start" }] }, h.env).state;
  const state = recordPresentation(second, Object.values(second.instances).map(i => i.wait!.id), 10);
  const next = transitionCustomer(state, { ...event, id: "attachment", message: "" }, { revision: state.revision, needsClarification: false, commands: [] }, { ...h.env, photoReceived: true });
  expect(Object.values(next.state.instances).every(i => !i.facts.image)).toBe(true);
});
it("a changed execution policy blocks progress but still permits cancellation", () => {
  const h = setup(); h.env.definitions = [{ ...definition, policyKey: digest({ collectionOnly: true }) }];
  expect(() => transitionCustomer(h.state, event, { revision: h.state.revision, needsClarification: false,
    commands: [{ kind: "suspend", instanceId: h.id, evidence: "Start" }] }, h.env)).toThrow("process_policy_changed");
  const cancelled = transitionCustomer(h.state, event, { revision: h.state.revision, needsClarification: false,
    commands: [{ kind: "cancel", instanceId: h.id, evidence: "Start" }] }, h.env);
  expect(cancelled.state.instances[h.id].status).toBe("cancelled");
});

describe("a photo the customer sent before it was asked for", () => {
  const ids = ["11111111-1111-4111-8111-111111111111:0", "22222222-2222-4222-8222-222222222222:0"];
  const use = (id: string, revision: number, photos: string[], evidence = "Start") => ({ revision, needsClarification: false, commands: [{ kind: "use_photo" as const, instanceId: id, fieldId: "image", photos, evidence }] });
  const withPhotos = () => { const h = setup(); h.env.customerPhotos = [{ id: ids[0], at: 5, text: "Start" }, { id: ids[1], at: 6 }]; return h; };

  it("answers the photo question with the photo the customer means, without a new attachment", () => {
    const h = withPhotos();
    const next = transitionCustomer(h.state, { ...event, id: "later", message: "e dërgova" }, use(h.id, h.state.revision, [ids[0]], "e dergova"), h.env).state;
    expect(next.instances[h.id]).toMatchObject({ status: "completed", facts: { image: { value: true, media: [ids[0]], eventId: "later" } } });
    // Taken by a process that ended: never offered to the next one.
    expect(offeredPhotos(next, h.env).map(photo => photo.id)).toEqual([ids[1]]);
  });
  it("asks for the photo when the reading names one the server did not offer", () => {
    const h = withPhotos();
    const next = transitionCustomer(h.state, event, use(h.id, h.state.revision, ["f9"]), h.env);
    expect(next.state.instances[h.id].facts.image).toBeUndefined();
    expect(next.notices).toContainEqual(expect.objectContaining({ kind: "question", instanceId: h.id }));
  });
  it("needs the customer's own words, and a photo field", () => {
    const h = withPhotos();
    expect(() => transitionCustomer(h.state, event, use(h.id, h.state.revision, [ids[0]], "never said"), h.env)).toThrow("invalid_evidence");
    h.env.definitions = [{ ...definition, fields: [{ ...definition.fields[0], type: "text" }] }];
    expect(() => transitionCustomer(h.state, event, use(h.id, h.state.revision, [ids[0]]), h.env)).toThrow("invalid_fact");
  });
  it("offers only photos of the request in progress, from the last day", () => {
    const h = withPhotos();
    h.state.history = [{ role: "assistant", content: "Porosia u regjistrua", at: 5, closed: true }];
    expect(offeredPhotos(h.state, h.env).map(photo => photo.id)).toEqual([ids[1]]);
    expect(offeredPhotos(h.state, { ...h.env, now: 25 * 3600000 })).toEqual([]);
  });
  it("gives the reading short names for the photos and maps them back", () => {
    const h = withPhotos(), handles = observationHandles(h.state, h.env);
    expect(observationContext(h.state, h.env, undefined, handles)).toMatchObject({ customerPhotos: [{ id: "f1", sentWith: "Start", inThisMessage: false, usedBy: [] }, { id: "f2" }] });
    expect(resolveObservation(parseObservation(use("p1", 1, ["f2"])), handles).commands[0]).toMatchObject({ instanceId: h.id, photos: [ids[1]] });
  });
});
