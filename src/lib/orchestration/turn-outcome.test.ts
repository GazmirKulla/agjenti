import { describe, expect, it } from "vitest";
import { initialSnapshot, type Instance, type Snapshot } from "./contracts";
import { turnOutcome, unsupportedClaims } from "./turn-outcome";

const instance = (over: Partial<Instance> = {}) => ({ id: "i1", definitionId: "order", versionId: "v1", stepId: "s", status: "running", facts: {}, ...over }) as Instance;
const snapshot = (...instances: Instance[]): Snapshot => ({ ...initialSnapshot("b", "c", "test"), instances: Object.fromEntries(instances.map(i => [i.id, i])) });
const fact = (value: string) => ({ value, evidence: value, sourceTurn: "t" }) as unknown as Instance["facts"][string];
const action = (status: string) => ({ id: "a1", tool: "order.create", toolVersion: 1, stepId: "s", status }) as unknown as Instance["action"];

describe("turn outcome", () => {
  it("lists what the turn changed, from the state alone", () => {
    const before = snapshot(instance({ facts: { address: fact("Rruga A") } }));
    const after = snapshot(instance({ facts: { address: fact("Rruga A"), phone: fact("069") }, action: action("simulated"), status: "completed" }), instance({ id: "i2", definitionId: "staff" }));
    expect(turnOutcome(before, after).map(({ kind, instanceId }) => `${instanceId}:${kind}`)).toEqual(["i1:facts_changed", "i1:effect", "i1:status", "i2:started"]);
  });

  it("has no entry for a correction the server did not apply (an order already placed hands the change to staff)", () => {
    const placed = instance({ facts: { address: fact("Rruga A") }, action: action("succeeded"), status: "completed" });
    const outcome = turnOutcome(snapshot(placed), snapshot(placed, instance({ id: "i2", definitionId: "staff", status: "handoff" })));
    expect(outcome.map(e => e.kind)).toEqual(["started"]);
    // "The address was changed" pointing at the staff handoff is unsupported; "staff will follow up" on a handoff is not.
    const staff = turnOutcome(snapshot(placed, instance({ id: "i2", definitionId: "staff" })), snapshot(placed, instance({ id: "i2", definitionId: "staff", status: "handoff" })));
    expect(unsupportedClaims([{ ref: staff[0].id, kind: "will_happen" }], staff)).toBe(0);
    expect(unsupportedClaims([{ ref: staff[0].id, kind: "done" }], staff)).toBe(1);
    // A staff process started and handed off in the same turn supports both "passed on" and "they will write to you"
    // (live benchmark B5-1, 13.12: the second claim was refused).
    const sameTurn = turnOutcome(snapshot(placed), snapshot(placed, instance({ id: "i2", definitionId: "staff", status: "handoff" })));
    expect(unsupportedClaims([{ ref: sameTurn[0].id, kind: "done" }, { ref: sameTurn[0].id, kind: "will_happen" }], sameTurn)).toBe(0);
  });

  it("counts a claim with no entry, an unknown entry or a malformed shape as unsupported", () => {
    const outcome = turnOutcome(snapshot(instance()), snapshot(instance({ action: action("prepared") })));
    expect(unsupportedClaims([], outcome)).toBe(0);
    expect(unsupportedClaims(undefined, outcome)).toBe(0);
    expect(unsupportedClaims([{ ref: null, kind: "done" }], outcome)).toBe(1);
    expect(unsupportedClaims([{ ref: "outcome_9", kind: "done" }], outcome)).toBe(1);
    expect(unsupportedClaims([{ ref: outcome[0].id, kind: "done" }], outcome)).toBe(1);
    expect(unsupportedClaims([{ ref: outcome[0].id, kind: "will_happen" }], outcome)).toBe(0);
    expect(unsupportedClaims("everything", outcome)).toBe(1);
  });
});
