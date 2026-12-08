import { describe, expect, it } from "vitest";
import { evaluateOutcome, OBSERVATION_DAYS, type OutcomeFacts } from "./action-outcomes";

const EXECUTED = "2026-12-10T10:00:00Z";
const at = (days: number) => Date.parse(EXECUTED) + days * 86_400_000;
const iso = (days: number) => new Date(at(days)).toISOString();
const finding = (extra: Partial<OutcomeFacts> = {}): OutcomeFacts => ({
  action: { state: "executed", operation: "knowledge.save", sourceKind: "finding", executedAt: EXECUTED, decidedAt: EXECUTED },
  receipt: { state: "completed", operation: "knowledge.save" },
  target: { exists: true, updatedAt: EXECUTED, status: null },
  finding: { lastRunId: "run-0" }, runs: [{ id: "run-0", status: "findings", finishedAt: iso(-3) }], episodes: [], ...extra });
const reading = (extra: Partial<OutcomeFacts> = {}): OutcomeFacts => ({
  action: { state: "executed", operation: "conversation.pause", sourceKind: "reading", executedAt: EXECUTED, decidedAt: EXECUTED },
  receipt: { state: "completed", operation: "conversation.pause" },
  target: { exists: true, updatedAt: iso(0.5), status: "paused" },
  finding: null, runs: [], episodes: [{ observedAt: iso(-1), resolvedAt: null, stoppedAt: null }], ...extra });

describe("execution: only the receipt proves it ran", () => {
  it("is uncertain without a completed receipt for the same operation, and measures nothing further", () => {
    const missing = evaluateOutcome(finding({ receipt: null }), at(1));
    expect(missing).toMatchObject({ execution: "missing", effect: "not_checked", situation: "not_checked", verdict: "execution_uncertain", sufficient: true });
    expect(missing.reasons).toContain("receipt_missing");
    expect(evaluateOutcome(finding({ receipt: { state: "uncertain", operation: "knowledge.save" } }), at(1))).toMatchObject({ execution: "uncertain", verdict: "execution_uncertain" });
    expect(evaluateOutcome(finding({ receipt: { state: "completed", operation: "product.edit" } }), at(1)).reasons).toContain("receipt_operation_mismatch");
  });
  it("trusts a completed receipt over an uncertain action state, and says so", () => {
    const e = evaluateOutcome(finding({ action: { ...finding().action, state: "uncertain", executedAt: null } }), at(1));
    expect(e.execution).toBe("confirmed");
    expect(e.reasons).toContain("receipt_completed_after_uncertain");
  });
});

describe("effect: whether what the action set still stands", () => {
  it("counts the action's own write as persisted, a later write as changed, a deleted record as removed", () => {
    expect(evaluateOutcome(finding({ target: { exists: true, updatedAt: new Date(at(0) + 30_000).toISOString(), status: null } }), at(1)).effect).toBe("persisted");
    expect(evaluateOutcome(finding({ target: { exists: true, updatedAt: iso(2), status: null } }), at(3)).effect).toBe("changed");
    expect(evaluateOutcome(finding({ target: { exists: false, updatedAt: null, status: null } }), at(3)).effect).toBe("removed");
    expect(evaluateOutcome(finding({ target: null }), at(3))).toMatchObject({ effect: "unknown", reasons: expect.arrayContaining(["target_unknown"]) });
  });
  it("reads a pause from the conversation's status, not its last write (every message moves it)", () => {
    expect(evaluateOutcome(reading({ target: { exists: true, updatedAt: iso(2), status: "paused" } }), at(3)).effect).toBe("persisted");
    expect(evaluateOutcome(reading({ target: { exists: true, updatedAt: iso(2), status: "open" } }), at(3)).effect).toBe("changed");
  });
});

describe("situation from a finding: later covered discovery runs", () => {
  it("is pending until a run finishes after the action", () =>
    expect(evaluateOutcome(finding(), at(2))).toMatchObject({ situation: "not_observed", verdict: "pending", sufficient: false, reasons: expect.arrayContaining(["no_run_since"]) }));
  it("is improved (after, not because of) when a covered run did not see it again", () => {
    const e = evaluateOutcome(finding({ runs: [...finding().runs, { id: "run-1", status: "none", finishedAt: iso(6) }] }), at(7));
    expect(e).toMatchObject({ situation: "resolved", verdict: "improved", sufficient: true, coverage: { coveredRuns: 1, uncoveredRuns: 0, days: 7 } });
    expect(e.reasons).toContain("correlation_only");
  });
  it("is unchanged when a later run observed it again", () =>
    expect(evaluateOutcome(finding({ finding: { lastRunId: "run-1" }, runs: [{ id: "run-1", status: "findings", finishedAt: iso(6) }] }), at(7)))
      .toMatchObject({ situation: "persisting", verdict: "no_change", sufficient: true }));
  it("does not count a run that could not read enough conversations, or a failed one", () => {
    const e = evaluateOutcome(finding({ runs: [{ id: "run-1", status: "unobserved", finishedAt: iso(6) }, { id: "run-2", status: "failed", finishedAt: iso(13) }] }), at(14));
    expect(e).toMatchObject({ situation: "not_observed", verdict: "pending", coverage: { coveredRuns: 0, uncoveredRuns: 2 } });
    expect(e.reasons).toContain("runs_without_coverage");
  });
  it("closes as inconclusive when the window ends without coverage", () =>
    expect(evaluateOutcome(finding(), at(OBSERVATION_DAYS))).toMatchObject({ verdict: "inconclusive", sufficient: true, reasons: expect.arrayContaining(["observation_window_closed"]) }));
  it("cannot be measured when the finding is gone", () =>
    expect(evaluateOutcome(finding({ finding: null }), at(7))).toMatchObject({ situation: "not_observable", verdict: "not_measurable" }));
});

describe("situation from a reading: the monitor's episodes", () => {
  it("is improved when an episode resolved after the action", () =>
    expect(evaluateOutcome(reading({ episodes: [{ observedAt: iso(-1), resolvedAt: iso(1), stoppedAt: null }] }), at(2))).toMatchObject({ situation: "resolved", verdict: "improved" }));
  it("waits before calling an open situation unchanged", () => {
    expect(evaluateOutcome(reading(), at(1))).toMatchObject({ situation: "persisting", verdict: "pending", sufficient: false });
    expect(evaluateOutcome(reading(), at(3))).toMatchObject({ situation: "persisting", verdict: "no_change", sufficient: true, coverage: { episodes: 1, openEpisodes: 1 } });
  });
  it("does not credit the action with a resolution that came before it", () =>
    expect(evaluateOutcome(reading({ episodes: [{ observedAt: iso(-3), resolvedAt: iso(-1), stoppedAt: null }] }), at(2)))
      .toMatchObject({ verdict: "inconclusive", reasons: expect.arrayContaining(["resolved_before_action"]) }));
  it("cannot be measured without an episode, or when monitoring stopped", () => {
    expect(evaluateOutcome(reading({ episodes: [] }), at(2))).toMatchObject({ verdict: "not_measurable", reasons: expect.arrayContaining(["no_episode"]) });
    expect(evaluateOutcome(reading({ episodes: [{ observedAt: iso(-1), resolvedAt: null, stoppedAt: iso(1) }] }), at(2)))
      .toMatchObject({ verdict: "not_measurable", reasons: expect.arrayContaining(["monitoring_stopped"]) });
  });
});

describe("signature", () => {
  it("does not change as days pass, and changes when any finding does", () => {
    const one = evaluateOutcome(reading(), at(3)), two = evaluateOutcome(reading(), at(9));
    expect(one.coverage.days).not.toBe(two.coverage.days);
    expect(one.signature).toBe(two.signature);
    expect(evaluateOutcome(reading({ target: { exists: true, updatedAt: null, status: "open" } }), at(3)).signature).not.toBe(one.signature);
  });
});
