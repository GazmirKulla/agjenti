import { describe, expect, it } from "vitest";
import { initialSnapshot, type Escalation, type Instance, type Observation, type ProcessDefinition, type RuntimeNotice, type Snapshot } from "./contracts";
import { decideEscalation, MILD_UNHAPPINESS_TURNS, pauseForHandoff, screenStaffStarts, staffOnly } from "./handoff-policy";

// The decisions are the server's, from structured readings: the messages below are test data, never runtime logic.
const message = "PSE S'I MORËT QË TANI?! jam i lodhur";
const quoted = (quote: string) => message.toLowerCase().includes(quote.toLowerCase());
const unhappy = (severity: Escalation["severity"], reason: Escalation["reason"] = "dissatisfied"): Escalation => ({ reason, severity, evidence: "PSE S'I MORËT QË TANI?!" });
const decide = (state: Snapshot, escalation: Escalation | undefined, setting: "handoff" | "notify" | "off" = "handoff", inbox = true) =>
  decideEscalation(state, { escalation, quoted, setting, inbox });

describe("an unhappy customer, in proportion", () => {
  it("tells the owner the first time a customer is mildly unhappy and keeps helping; the owner's choice applies when it lasts", () => {
    const state = initialSnapshot("b", "c", "test");
    expect(decide(state, unhappy("mild"))).toMatchObject({ action: "notify", cause: "mild" });
    expect(state.mildUnhappiness).toEqual({ count: 1, reason: "dissatisfied" });
    expect(MILD_UNHAPPINESS_TURNS).toBe(2);
    expect(decide(state, unhappy("mild"))).toMatchObject({ action: "handoff", cause: "repeated" });
  });
  it("starts the count over after a turn without unhappiness", () => {
    const state = initialSnapshot("b", "c", "test");
    decide(state, unhappy("mild"));
    expect(decide(state, undefined)).toEqual({ action: "none" });
    expect(state.mildUnhappiness).toBeUndefined();
    expect(decide(state, unhappy("mild"))).toMatchObject({ action: "notify" });
  });
  it("applies the owner's choice at once for serious unhappiness and for a complaint, whatever its severity", () => {
    expect(decide(initialSnapshot("b", "c", "test"), unhappy("serious"))).toMatchObject({ action: "handoff", cause: "serious" });
    expect(decide(initialSnapshot("b", "c", "test"), unhappy("mild", "complaint"))).toMatchObject({ action: "handoff", cause: "complaint" });
    expect(decide(initialSnapshot("b", "c", "test"), unhappy("serious"), "notify")).toMatchObject({ action: "notify" });
  });
  it("never escalates when the owner turned it off, without the inbox, or without the customer's own words", () => {
    expect(decide(initialSnapshot("b", "c", "test"), unhappy("serious"), "off")).toEqual({ action: "none" });
    expect(decide(initialSnapshot("b", "c", "test"), unhappy("serious"), "handoff", false)).toEqual({ action: "none" });
    expect(decide(initialSnapshot("b", "c", "test"), { reason: "dissatisfied", severity: "serious", evidence: "words the agent wrote" })).toEqual({ action: "none" });
  });
});

const staff: ProcessDefinition = { id: "auto_handoff", versionId: "v", businessId: "b", name: "Staff", purpose: "Person", offerPolicy: "on_request", entry: "h",
  fields: [], steps: [{ id: "h", kind: "handoff", label: "A person will reply" }] };
const order: ProcessDefinition = { id: "auto_order", versionId: "v", businessId: "b", name: "Order", purpose: "Order", offerPolicy: "on_request", entry: "done",
  fields: [], steps: [{ id: "done", kind: "end", label: "Done" }] };
const observation = (staffNeed?: Observation["staffNeed"]): Observation => ({ revision: 0, needsClarification: false, ...(staffNeed ? { staffNeed } : {}),
  commands: [{ kind: "start", definitionId: "auto_order", versionId: "v", evidence: "e", initialFacts: [] }, { kind: "start", definitionId: "auto_handoff", versionId: "v", evidence: "e", initialFacts: [] }] });

describe("the staff process", () => {
  it("is a process whose entry is the handoff", () => {
    expect(staffOnly(staff)).toBe(true);
    expect(staffOnly(order)).toBe(false);
  });
  it("is not started by a reading without a staff need; the order next to it stays (barriera 48: a question about installation)", () => {
    const screened = screenStaffStarts(observation(), { offers: {} }, [staff, order], quoted);
    expect(screened.dropped).toBe(1);
    expect(screened.observation.commands.map(c => c.kind === "start" ? c.definitionId : c.kind)).toEqual(["auto_order"]);
  });
  it("starts when the customer's own words show the need, and never on a quote the customer did not write", () => {
    expect(screenStaffStarts(observation({ kind: "person_requested", evidence: "jam i lodhur" }), { offers: {} }, [staff, order], quoted).dropped).toBe(0);
    expect(screenStaffStarts(observation({ kind: "person_requested", evidence: "talk to a person" }), { offers: {} }, [staff, order], quoted).dropped).toBe(1);
  });
  it("applies to an accepted offer of the staff process too", () => {
    const accepted: Observation = { revision: 0, needsClarification: false, commands: [{ kind: "accept_offer", offerId: "o1", evidence: "po", initialFacts: [] }] };
    const offers = { o1: { id: "o1", definitionId: "auto_handoff", versionId: "v", expiresAt: 10 } };
    expect(screenStaffStarts(accepted, { offers }, [staff, order], quoted).observation.commands).toEqual([]);
  });
});

describe("a turn that hands over", () => {
  const instance = (id: string, status: Instance["status"]): Instance => ({ id, definitionId: "auto_order", versionId: "v", stepId: "s", status, facts: {} });
  it("pauses every process still asking, keeps an item waiting in the basket, and leaves no question, review or offer in the reply", () => {
    const state: Snapshot = { ...initialSnapshot("b", "c", "test"), focusId: "asking",
      instances: { asking: instance("asking", "waiting_input"), review: instance("review", "waiting_approval"), ready: instance("ready", "waiting_event"), done: instance("done", "completed") },
      mildUnhappiness: { count: 1, reason: "dissatisfied" }, refusedReadings: { count: 2, reason: "invalid_fact" } };
    const notices: RuntimeNotice[] = [{ kind: "question", instanceId: "asking", targetId: "w1" }, { kind: "approval", instanceId: "review", targetId: "w2" },
      { kind: "offer", targetId: "o1" }, { kind: "clarify", instanceId: "asking", reason: "invalid_value" }, { kind: "handoff", text: "A person will reply" }, { kind: "completed", instanceId: "done" }];
    const kept = pauseForHandoff(state, notices);
    expect(kept.map(n => n.kind)).toEqual(["handoff", "completed"]);
    expect(state.instances.asking).toMatchObject({ status: "suspended", suspendedStatus: "waiting_input" });
    expect(state.instances.review).toMatchObject({ status: "suspended", suspendedStatus: "waiting_approval" });
    expect(state.instances.ready.status).toBe("waiting_event");
    expect(state.focusId).toBeNull();
    expect(state.mildUnhappiness).toBeUndefined();
    expect(state.refusedReadings).toBeUndefined();
  });
});
