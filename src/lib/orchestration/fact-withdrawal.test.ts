import { expect, it } from "vitest";
import { initialSnapshot, type ProcessDefinition } from "./contracts";
import { transitionCustomer, transitionFactWithdrawal, type Environment } from "./transition";

// A deleted customer message withdraws the facts it gave, deterministically (no reading); never after an action began.
const definition: ProcessDefinition = { id: "lead", versionId: "v", businessId: "b", name: "Lead", purpose: "Collect a name and a city", offerPolicy: "on_request", entry: "name",
  fields: [{ id: "name", label: "Name", subject: "customer", type: "text", required: true }, { id: "city", label: "City", subject: "customer", type: "text", required: true }],
  steps: [{ id: "name", kind: "collect", fieldId: "name", next: "city" }, { id: "city", kind: "collect", fieldId: "city", next: "done" }, { id: "done", kind: "end", label: "Collected" }] };
const event = (id: string, message: string) => ({ id, businessId: "b", conversationId: "c", message, actor: "customer" as const });
function setup() {
  const env: Environment = { mode: "test", now: 10, promptTtlMs: 1000, definitions: [definition], startableVersionIds: new Set(["v"]), tools: [] };
  const started = transitionCustomer(initialSnapshot("b", "c", "test"), event("job:1:customer", "Ana nga Tirana"), { revision: 0, needsClarification: false,
    commands: [{ kind: "start", definitionId: "lead", versionId: "v", evidence: "Ana nga Tirana",
      initialFacts: [{ fieldId: "name", value: "Ana", evidence: "Ana" }, { fieldId: "city", value: "Tirana", evidence: "Tirana" }] }] }, env).state;
  return { env, state: started, id: started.focusId ?? Object.keys(started.instances)[0] };
}

it("withdraws the facts of the deleted message and asks again", () => {
  const h = setup();
  expect(h.state.instances[h.id].status).toBe("completed");
  // A completed process is closed: nothing to withdraw.
  expect(transitionFactWithdrawal(h.state, ["job:1:customer"], h.env).withdrawn).toEqual([]);
  const open = structuredClone(h.state);
  open.instances[h.id].status = "waiting_input";
  const result = transitionFactWithdrawal(open, ["job:1:customer"], h.env);
  expect(result.withdrawn).toEqual([h.id]);
  expect(result.state.instances[h.id].facts).toEqual({});
  expect(result.state.instances[h.id]).toMatchObject({ status: "waiting_input", stepId: "name" });
  expect(result.state.revision).toBe(open.revision + 1);
  expect(result.notices.some(n => n.kind === "question")).toBe(true);
});

it("changes nothing for another message's facts or an instance with an action", () => {
  const h = setup();
  const open = structuredClone(h.state);
  open.instances[h.id].status = "waiting_input";
  expect(transitionFactWithdrawal(open, ["job:2:customer"], h.env)).toMatchObject({ withdrawn: [], state: open });
  const acting = structuredClone(open);
  acting.instances[h.id].action = { id: "a", tool: "t", toolVersion: "1", status: "pending" } as never;
  expect(transitionFactWithdrawal(acting, ["job:1:customer"], h.env)).toMatchObject({ withdrawn: [], state: acting });
});

// Regression (release readiness, 9 Dec): a deleted address is not rebuilt from history. The agent's own earlier
// summary still shows "Tirana"; the customer then only says "po". The reading may propose the old value, but the
// server takes it back only when the customer writes it in the current message.
it("does not take a withdrawn value back from history, only from what the customer writes now", () => {
  const h = setup();
  const open = structuredClone(h.state);
  open.instances[h.id].status = "waiting_input";
  const withdrawn = transitionFactWithdrawal(open, ["job:1:customer"], h.env).state;
  expect(withdrawn.instances[h.id].withdrawnValues).toEqual({ name: expect.any(String), city: expect.any(String) });
  const history = [{ role: "assistant" as const, content: "Po e dërgojmë te Ana, Tirana. A e konfirmoni?", at: 5 }];
  const reread = (message: string, value: string, evidence: string) => transitionCustomer({ ...withdrawn, history }, event("job:3:customer", message),
    { revision: withdrawn.revision, needsClarification: false, commands: [{ kind: "facts", instanceId: h.id, values: [{ fieldId: "name", value, evidence }] }] }, h.env).state;
  const fromHistory = reread("po", "Ana", "po");
  expect(fromHistory.instances[h.id].facts.name).toBeUndefined();
  expect(fromHistory.instances[h.id]).toMatchObject({ status: "waiting_input", stepId: "name" });
  const retyped = reread("Ana", "Ana", "Ana");
  expect(retyped.instances[h.id].facts.name).toMatchObject({ value: "Ana", eventId: "job:3:customer" });
  expect(retyped.instances[h.id].withdrawnValues).toEqual({ city: expect.any(String) });
  // A different value is a new answer, not the withdrawn one.
  expect(reread("Quhem Besa", "Besa", "Besa").instances[h.id].facts.name).toMatchObject({ value: "Besa" });
});
