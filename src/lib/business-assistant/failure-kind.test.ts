import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ model: vi.fn(), prepare: vi.fn(), track: vi.fn() }));
vi.mock("@/lib/actions/operations/service", () => ({ prepareOperation: m.prepare, executeOperation: vi.fn() }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/tracking/events", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/tracking/events")>(), recordCapabilityEvents: m.track }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const chain: Record<string, unknown> = { then: (resolve: (v: unknown) => unknown) => Promise.resolve(
    table === "businesses" ? { data: { product_fields: [] }, error: null } : { data: [], count: 0, error: null }).then(resolve) };
  for (const name of ["select", "eq", "in", "order", "limit", "range", "returns", "gte", "maybeSingle"]) chain[name] = () => chain;
  return chain;
} }) }));
import { planRequest } from "./service";
import { AssistantError } from "./assistant-error";
import { assertEnabled } from "./ticket";
import { OperationError } from "@/lib/actions/operations/error";
import { outcomeOf, withOutcome } from "@/lib/actions/operations/outcome";
import { failureKindOf, isHarmlessRestriction, turnFailureEvent, withFailureKind } from "./failure-kind";
import { atStage } from "./failure-stage";
import { capabilities, outcomeOf as exitOutcome } from "@/lib/tracking/capabilities";
import type { Access } from "./ticket";

/**
 * P0-2 (docs/research/business-assistant-intelligence-correctness-and-context-2026-12-17.md): a business restriction
 * that changed nothing is neutral in Agent Health; model contract, provider and infrastructure failures stay failures and
 * stay apart. Classified by the throw site and the known outcome, never by the HTTP status.
 */
const access = { businessId: "business", userId: "owner", modules: ["products"], catalogSource: "internal" };
const proposal = (fields: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "ok", changes: [], ...fields }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const planningEvents = () => m.track.mock.calls.flatMap(([events]) => events as { capability: string; point: string; reason?: string }[]).filter(e => e.capability === "assistant.planning");
beforeEach(() => {
  vi.clearAllMocks(); m.model.mockReset(); m.prepare.mockReset(); process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.track.mockResolvedValue(undefined);
  vi.spyOn(console, "info").mockImplementation(() => undefined);
});

describe("the exits", () => {
  it("refused is neutral for planning and the turn; gave_up, interrupted and read_failed stay failures", () => {
    expect(exitOutcome("assistant.planning", "refused")).toBe("neutral");
    expect(exitOutcome("assistant.turn", "refused")).toBe("neutral");
    expect(exitOutcome("assistant.planning", "gave_up")).toBe("failure");
    expect(exitOutcome("assistant.turn", "interrupted")).toBe("failure");
    expect(exitOutcome("assistant.turn", "read_failed")).toBe("failure");
    expect(capabilities["assistant.stream"].exits.failed).toBe("neutral");
  });
});

describe("a failed turn as assistant.turn records it", () => {
  const restriction = () => withOutcome(new OperationError("Katalogu menaxhohet jashtë.", "check_failed"), "failed");
  it("a restriction refused before writing: refused, with its code, whether or not the turn could have changed data", () => {
    expect(turnFailureEvent(restriction(), false, "request")).toEqual({ point: "refused", reason: "check_failed" });
    expect(turnFailureEvent(new OperationError("Nuk ke leje.", "unauthorized"), true, "request")).toEqual({ point: "refused", reason: "unauthorized" });
  });
  it("assertEnabled's refusals are restrictions marked failed (nothing prepared)", () => {
    let error: unknown;
    try { assertEnabled({ ...access, modules: [] } as unknown as Access, "product_import"); } catch (e) { error = e; }
    expect(outcomeOf(error)).toBe("failed");
    expect(failureKindOf(error)).toEqual({ kind: "restriction", detail: "module_off" });
    expect(turnFailureEvent(error, false, "request")).toEqual({ point: "refused", reason: "module_off" });
  });
  it("the same code after a possible change, without a known outcome, is NOT a refusal", () => {
    expect(turnFailureEvent(new OperationError("Kontrolli dështoi.", "check_failed"), false, "request")).toEqual({ point: "interrupted", reason: "check_failed" });
  });
  it("an uncertain execution is never a refusal, even with a restriction code or mark", () => {
    const uncertain = withOutcome(new OperationError("Rezultati i pasigurt.", "check_failed"), "uncertain");
    expect(isHarmlessRestriction(uncertain, false)).toBe(false);
    expect(isHarmlessRestriction(withOutcome(withFailureKind(new AssistantError("x"), "restriction"), "uncertain"), true)).toBe(false);
    expect(turnFailureEvent(uncertain, false, "request").point).toBe("interrupted");
  });
  it("codes that are not restrictions stay failures: invalid input, stale data, not found", () => {
    for (const code of ["invalid_input", "stale", "not_found", "unavailable"] as const)
      expect(turnFailureEvent(withOutcome(new OperationError("x", code), "failed"), true, "request").point).toBe("read_failed");
  });
  it("model contract, provider and infrastructure failures keep their kind in the reason", () => {
    expect(turnFailureEvent(withFailureKind(new AssistantError("x"), "model_contract", "message_too_long"), true, "request"))
      .toEqual({ point: "read_failed", reason: "model_contract:message_too_long" });
    expect(turnFailureEvent(withFailureKind(new AssistantError("x"), "provider", "provider_503"), true, "request"))
      .toEqual({ point: "read_failed", reason: "provider:provider_503" });
    expect(turnFailureEvent(withFailureKind(new Error("boom"), "infrastructure", "unexpected"), false, "request"))
      .toEqual({ point: "interrupted", reason: "infrastructure:unexpected" });
  });
  it("an unmarked error keeps today's code: a controlled code alone, anything else with its stage", async () => {
    expect(turnFailureEvent(new AssistantError("x"), true, "request")).toEqual({ point: "read_failed", reason: "assistant_refusal" });
    const staged = await atStage("search", async () => { throw new Error("boom"); }).catch(e => e);
    expect(turnFailureEvent(staged, true, "storage")).toEqual({ point: "read_failed", reason: "search:unexpected" });
  });
});

describe("planning, through the real planner path", () => {
  it("a product edit refused by the catalog check (V10): planning refused, check_failed; the owner still gets the refusal", async () => {
    m.prepare.mockRejectedValueOnce(new OperationError("Ky katalog menaxhohet nga burimi i jashtëm.", "check_failed"));
    m.model.mockResolvedValueOnce(proposal({ action: "operation", changes: [{ field: "key", value: "product.edit" }, { field: "input", value: JSON.stringify({ id: "00000000-0000-4000-8000-000000000001", price_amount: 5 }) }] }));
    const error = await planRequest(access, "Ndrysho çmimin.", []).catch(e => e);
    expect(error).toBeInstanceOf(OperationError);
    expect((error as Error).message).toContain("burimi i jashtëm");
    expect(outcomeOf(error)).toBe("failed");
    expect(planningEvents()).toEqual([expect.objectContaining({ point: "refused", reason: "check_failed" })]);
    // The operation's own preparation event is neutral too, with the same code.
    const edit = m.track.mock.calls.flatMap(([events]) => events as { capability: string; point: string; reason?: string }[]).filter(e => e.capability === "assistant.product.edit");
    expect(edit.map(e => [e.point, e.reason])).toEqual([["requested", undefined], ["restricted", "check_failed"]]);
    expect(exitOutcome("assistant.product.edit", "restricted")).toBe("neutral");
    expect(turnFailureEvent(error, false, "request")).toEqual({ point: "refused", reason: "check_failed" });
  });

  it("exhausted repairs: gave_up with the contract code, marked model_contract", async () => {
    m.model.mockResolvedValue(proposal({ action: "clarify", id: "not-a-uuid" }));
    const error = await planRequest(access, "Plani?", []).catch(e => e);
    expect(m.model).toHaveBeenCalledTimes(3);
    expect(planningEvents()).toEqual([expect.objectContaining({ point: "gave_up", reason: "invalid_proposal:id_not_uuid:id" })]);
    expect(failureKindOf(error)).toEqual({ kind: "model_contract", detail: "id_not_uuid" });
    expect(turnFailureEvent(error, true, "request")).toEqual({ point: "read_failed", reason: "model_contract:id_not_uuid" });
  });

  it("a provider failure: gave_up with the provider's status, marked provider; an unknown throw stays infrastructure", async () => {
    m.model.mockRejectedValueOnce(Object.assign(new Error("unavailable"), { status: 503 }));
    const provider = await planRequest(access, "Plani?", []).catch(e => e);
    expect(planningEvents()).toEqual([expect.objectContaining({ point: "gave_up", reason: "model_call_failed:provider_503" })]);
    expect(failureKindOf(provider)).toEqual({ kind: "provider", detail: "provider_503" });
    m.track.mockClear();
    m.model.mockRejectedValueOnce(new Error("synthetic"));
    const other = await planRequest(access, "Plani?", []).catch(e => e);
    expect(planningEvents()).toEqual([expect.objectContaining({ point: "gave_up", reason: "model_call_failed" })]);
    expect(failureKindOf(other)).toEqual({ kind: "infrastructure", detail: "unexpected" });
  });

  it("an incomplete response: gave_up model_incomplete, marked provider", async () => {
    m.model.mockResolvedValueOnce({ status: "incomplete", output_text: "", usage: { input_tokens: 10, output_tokens: 9000 } });
    const error = await planRequest(access, "Plani?", []).catch(e => e);
    expect(planningEvents()).toEqual([expect.objectContaining({ point: "gave_up", reason: "model_incomplete" })]);
    expect(failureKindOf(error)).toEqual({ kind: "provider", detail: "model_incomplete" });
  });

  it("unreadable model output: marked model_contract, not provider", async () => {
    m.model.mockResolvedValueOnce({ status: "completed", output_text: "{not json", usage: { input_tokens: 10, output_tokens: 5 } });
    const error = await planRequest(access, "Plani?", []).catch(e => e);
    expect(planningEvents()).toEqual([expect.objectContaining({ point: "gave_up", reason: "model_output_unreadable" })]);
    expect(failureKindOf(error)).toEqual({ kind: "model_contract", detail: "model_output_unreadable" });
  });
});
