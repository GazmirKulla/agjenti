import { describe, expect, it } from "vitest";
import { initialSnapshot, type ProcessDefinition, type Snapshot } from "./contracts";
import { recordPresentation, transitionCustomer, type Environment } from "./transition";
import { staffRecordsFor, unseenStaffRecords, type StaffRecord } from "./staff-records";

// An order and a booking process as any business may publish them: details, a review, then the effect.
const flow = (id: string, tool: string): ProcessDefinition => ({ id, versionId: "v1", businessId: "b", name: id, purpose: id, offerPolicy: "on_request", entry: "name",
  fields: [{ id: "customer_name", subject: "customer", label: "Name", type: "text", required: true }],
  steps: [{ id: "name", kind: "collect", fieldId: "customer_name", next: "review" },
    { id: "review", kind: "confirm", fieldIds: ["customer_name"], yes: "prepare", no: "stop", label: "Confirm" },
    { id: "prepare", kind: "message", text: "Placing it", next: "act" },
    { id: "act", kind: "effect", tool, toolVersion: 1, inputs: { name: "customer_name" }, next: "done", failed: "stop" },
    { id: "done", kind: "end", label: "Done" }, { id: "stop", kind: "end", label: "Stopped" }] });
const order = flow("order", "order.create"), booking = flow("booking", "booking.create");
const tool = (key: string) => ({ key, version: 1, effect: "write" as const, approval: "required" as const, allowed: true, inputs: [{ key: "name", type: "text" as const, required: true }] });
const staffOrder = (id: string, createdAt: number): StaffRecord => ({ kind: "order", id, createdAt, summary: `#${id} · 1 × Barrierë · 3500 ALL` });

function harness() {
  let serial = 0;
  const env: Environment = { mode: "live", now: 1000, definitions: [order, booking], startableVersionIds: new Set(["v1"]), promptTtlMs: 60000,
    id: () => `id-${++serial}`, tools: [tool("order.create"), tool("booking.create")], staffRecords: [] };
  const turn = (state: Snapshot, message: string, commands: Parameters<typeof transitionCustomer>[2]["commands"]) =>
    transitionCustomer(state, { id: `e-${++serial}`, businessId: "b", conversationId: "c", actor: "customer", message }, { revision: state.revision, needsClarification: false, commands }, env);
  const reviewed = (definitionId = "order", from = initialSnapshot("b", "c", "live")) => {
    const started = turn(from, "Dua një, jam Arta", [{ kind: "start", definitionId, versionId: "v1", evidence: "Dua një", initialFacts: [{ fieldId: "customer_name", value: "Arta", evidence: "Arta" }] }]);
    const id = Object.values(started.state.instances).find(i => i.definitionId === definitionId && i.status === "waiting_approval")!.id;
    return { result: started, id, state: recordPresentation(started.state, [started.state.instances[id].wait!.id], env.now) };
  };
  const approve = (state: Snapshot, id: string, waitId = state.instances[id].wait!.id) => turn(state, "Po", [{ kind: "approve", instanceId: id, waitId, evidence: "Po" }]);
  return { env, turn, reviewed, approve };
}

describe("what the staff recorded by hand, at the agent's review", () => {
  it("shows a staff order made since the process started; an agreement to that review places it once", () => {
    const h = harness();
    h.env.staffRecords = [staffOrder("s1", 900), staffOrder("s2", 1000)];
    const { result, id, state } = h.reviewed();
    // Made before the process started (s1) is not this request's business; made since (s2) is shown.
    expect(result.notices).toContainEqual({ kind: "clarify", instanceId: id, reason: "staff_record_exists", text: "order: #s2 · 1 × Barrierë · 3500 ALL" });
    expect(state.instances[id].wait!.staffRecords).toEqual(["s2"]);
    const waitId = state.instances[id].wait!.id;
    const done = h.approve(state, id);
    expect(done.actions).toHaveLength(1);
    // The same agreement again changes nothing: the action is already under way.
    expect(() => h.approve(done.state, id, waitId)).toThrow("instance_not_editable");
  });

  it("a staff order made after the review was shown: the agreement places nothing and the review is shown again with it", () => {
    const h = harness();
    const { id, state } = h.reviewed();
    const oldWait = state.instances[id].wait!.id;
    h.env.staffRecords = [staffOrder("s3", 1000)];
    const held = h.approve(state, id);
    expect(held.actions).toEqual([]);
    // Never closed, never placed: the process waits for an answer to the review that shows the staff's order.
    expect(held.state.instances[id].status).toBe("waiting_approval");
    expect(held.state.instances[id].wait!.id).not.toBe(oldWait);
    expect(held.state.instances[id].wait!.staffRecords).toEqual(["s3"]);
    expect(held.notices).toContainEqual(expect.objectContaining({ reason: "staff_record_exists" }));
    expect(() => h.approve(held.state, id, oldWait)).toThrow("invalid_approval_target");
    const shown = recordPresentation(held.state, [held.state.instances[id].wait!.id], h.env.now);
    expect(h.approve(shown, id).actions).toHaveLength(1);
  });

  it("lists every staff order, and a staff booking never touches an order (nor an order a booking)", () => {
    const h = harness();
    h.env.staffRecords = [staffOrder("s4", 1000), staffOrder("s5", 1000), { kind: "booking", id: "b1", createdAt: 1000, summary: "Konsultë" }];
    const ordered = h.reviewed("order");
    expect(ordered.state.instances[ordered.id].wait!.staffRecords).toEqual(["s4", "s5"]);
    const booked = h.reviewed("booking", ordered.state);
    expect(booked.state.instances[booked.id].wait!.staffRecords).toEqual(["b1"]);
    // Two processes of the conversation: each answers for its own review.
    expect(booked.state.instances[ordered.id].wait!.staffRecords).toEqual(["s4", "s5"]);
  });

  it("after the staff hands the conversation back, an old agreement authorizes nothing and the new review shows the staff's order", () => {
    const h = harness();
    const { id, state } = h.reviewed();
    const oldWait = state.instances[id].wait!.id;
    // What the resume does in the database (suspend_process_ownership): the review and any agreement are dropped.
    const resumed = structuredClone(state);
    delete resumed.instances[id].wait; delete resumed.instances[id].approval;
    Object.assign(resumed.instances[id], { status: "suspended", suspendedStatus: "running" });
    h.env.staffRecords = [staffOrder("s6", 1000)];
    expect(() => h.approve(resumed, id, oldWait)).toThrow();
    const back = h.turn(resumed, "Vazhdojmë", [{ kind: "resume", instanceId: id, evidence: "Vazhdojmë" }]);
    expect(back.actions).toEqual([]);
    expect(back.state.instances[id].wait!.staffRecords).toEqual(["s6"]);
    expect(back.notices).toContainEqual(expect.objectContaining({ reason: "staff_record_exists" }));
  });

  it("compares a process from before startedAt with every record of the conversation, and a step without such an effect with none", () => {
    const records = [staffOrder("s7", 1)];
    const instance = { id: "i", definitionId: "order", versionId: "v1", stepId: "review", status: "waiting_approval" as const, facts: {} };
    expect(staffRecordsFor(records, order, instance, "review")).toEqual(records);
    expect(staffRecordsFor(records, order, { ...instance, startedAt: 5 }, "review")).toEqual([]);
    expect(staffRecordsFor(records, order, instance, "name")).toEqual([]);
    expect(staffRecordsFor(undefined, order, instance, "review")).toEqual([]);
  });

  it("the approval carries what its review showed, so the dispatch can tell a staff record made since then", () => {
    const h = harness();
    h.env.staffRecords = [staffOrder("s8", 1000)];
    const { id, state } = h.reviewed();
    const done = h.approve(state, id);
    const approval = done.actions[0].approval!;
    expect(approval).toMatchObject({ staffSince: 1000, staffRecords: ["s8"] });
    expect(unseenStaffRecords([staffOrder("s8", 1000)], "order.create", approval)).toEqual([]);
    expect(unseenStaffRecords([staffOrder("s8", 1000), staffOrder("s9", 1500)], "order.create", approval).map(r => r.id)).toEqual(["s9"]);
    expect(unseenStaffRecords([{ kind: "booking", id: "b2", createdAt: 1500, summary: "" }], "order.create", approval)).toEqual([]);
    expect(unseenStaffRecords([staffOrder("s9", 1500)], "order.create", { ...approval, staffSince: undefined })).toEqual([]);
  });
});

