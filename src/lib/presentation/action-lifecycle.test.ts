import { describe, expect, it } from "vitest";
import { actionReducer, initialAction, type ActionEvent, type ActionState } from "./action-lifecycle";

const preview = { title: "Ndrysho produktin", fields: [{ label: "Çmimi", before: "2 400 ALL", after: "2 600 ALL" }] };
const run = (...events: ActionEvent[]) => events.reduce<ActionState>(actionReducer, initialAction);
const prepared = (expiresAt?: number) => ({ type: "prepared", revision: 0, prepared: { preview, token: "t", ...(expiresAt ? { expiresAt } : {}) } }) as const;

describe("action lifecycle (Phase 4b)", () => {
  it("goes draft → preparing → prepared → executing → completed, with the server's message", () => {
    const s = run({ type: "submit" }, prepared(), { type: "confirm", now: 1 }, { type: "outcome", status: "completed", message: "U ruajt." });
    expect(s).toMatchObject({ phase: "completed", prepared: null, message: "U ruajt." });
  });

  it("returns a refused input to the draft with the server's message, never prepared", () => {
    const s = run({ type: "submit" }, { type: "refused", revision: 0, message: "Çmimi duhet të jetë 0 ose më shumë." });
    expect(s).toMatchObject({ phase: "draft", prepared: null, message: "Çmimi duhet të jetë 0 ose më shumë." });
  });

  it("drops the prepared change when the input changes, so the old preview cannot be confirmed", () => {
    const s = run({ type: "submit" }, prepared(), { type: "edit" });
    expect(s.phase).toBe("draft");
    expect(s.prepared).toBeNull();
    expect(actionReducer(s, { type: "confirm", now: 1 }).phase).toBe("draft");
  });

  it("ignores a preview that answers an older input", () => {
    // Submitted, then edited while the server was preparing, then submitted again: the first answer is stale.
    const s = run({ type: "submit" });
    const edited = actionReducer({ ...s, phase: "draft" }, { type: "edit" });
    const again = actionReducer(edited, { type: "submit" });
    expect(actionReducer(again, prepared()).phase).toBe("preparing");
    expect(actionReducer(again, { ...prepared(), revision: again.revision }).phase).toBe("prepared");
  });

  it("sends one confirmation: a second confirm while executing changes nothing", () => {
    const executing = run({ type: "submit" }, prepared(), { type: "confirm", now: 1 });
    expect(actionReducer(executing, { type: "confirm", now: 2 })).toBe(executing);
    expect(actionReducer(executing, { type: "submit" })).toBe(executing);
    expect(actionReducer(executing, { type: "edit" })).toBe(executing);
  });

  it("cancels a prepared change without doing anything, and may prepare again", () => {
    const s = run({ type: "submit" }, prepared(), { type: "cancel" });
    expect(s).toMatchObject({ phase: "cancelled", prepared: null });
    expect(actionReducer(s, { type: "submit" }).phase).toBe("preparing");
  });

  it("expires a prepared change at the server's time; confirming after it does not execute", () => {
    const s = run({ type: "submit" }, prepared(1000));
    expect(actionReducer(s, { type: "expire", now: 999 }).phase).toBe("prepared");
    expect(actionReducer(s, { type: "expire", now: 1000 }).phase).toBe("expired");
    expect(actionReducer(s, { type: "confirm", now: 1500 })).toMatchObject({ phase: "expired", prepared: null });
  });

  it("keeps uncertain and completed final: no edit, no new prepare", () => {
    for (const status of ["uncertain", "completed"] as const) {
      const s = run({ type: "submit" }, prepared(), { type: "confirm", now: 1 }, { type: "outcome", status });
      expect(actionReducer(s, { type: "edit" })).toBe(s);
      expect(actionReducer(s, { type: "submit" })).toBe(s);
    }
  });

  it("lets a failed or expired outcome be edited and prepared again", () => {
    const failed = run({ type: "submit" }, prepared(), { type: "confirm", now: 1 }, { type: "outcome", status: "failed", message: "Ndryshoi ndërkohë." });
    expect(failed).toMatchObject({ phase: "failed", message: "Ndryshoi ndërkohë." });
    expect(actionReducer(failed, { type: "submit" }).phase).toBe("preparing");
    expect(actionReducer(failed, { type: "edit" }).phase).toBe("draft");
  });

  it("never reports an outcome that was not executing", () => {
    expect(run({ type: "outcome", status: "completed" }).phase).toBe("draft");
    expect(run({ type: "submit" }, prepared(), { type: "outcome", status: "completed" }).phase).toBe("prepared");
  });
});
