import { beforeEach, expect, it, vi } from "vitest";
/**
 * An operational search the server cannot run as asked (live, Zana Store 2026-12-10: an order search with a date range
 * and no query) goes back to the model as a repair. It used to throw a plain Error and end the turn as "unexpected".
 * Model answers here are test data, never runtime logic.
 */
const m = vi.hoisted(() => ({ model: vi.fn(), orders: [] as Record<string, unknown>[], down: false }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/actions/operations/access", () => ({ operationActor: async (businessId: string, userId: string) => ({ userId, business: { id: businessId } }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const result = () => m.down && table === "orders" ? { data: null, count: null, error: { message: "down" } }
    : table === "orders" ? { data: m.orders, count: m.orders.length, error: null } : { data: [], count: 0, error: null };
  const chain: Record<string, unknown> = { then: (resolve: (v: unknown) => unknown) => Promise.resolve(result()).then(resolve) };
  for (const name of ["select", "eq", "in", "ilike", "order", "limit", "range", "returns"]) chain[name] = () => chain;
  chain.maybeSingle = async () => ({ data: null, error: null });
  return chain;
} }) }));
import { planRequest } from "./service";
import { searchOperations } from "@/lib/actions/operations/search";
import { OperationError } from "@/lib/actions/operations/error";
import { failureCode } from "@/lib/tracking/failure";

const access = { businessId: "business", userId: "owner", modules: ["orders", "customers"], catalogSource: "internal" as const };
const reply = (proposal: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", ...proposal }) });
const inputOf = (call: number) => JSON.parse(m.model.mock.calls[call][0].input);
const dated = JSON.stringify([{ field: "created_at", op: "gte", value: "2026-12-07" }, { field: "created_at", op: "lt", value: "2026-12-11" }]);
const order = { id: "00000000-0000-4000-8000-000000000001", status: "submitted", currency: "ALL", total_amount: 1500, created_at: "2026-12-08T10:00:00Z" };

beforeEach(() => { vi.clearAllMocks(); m.orders = [order]; m.down = false; process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key"; });

it("returns an order search with a date range to the model instead of ending the turn", async () => {
  m.model.mockResolvedValueOnce(reply({ action: "search", changes: [{ field: "kind", value: "order" }, { field: "filters", value: dated }] }))
    .mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "Nuk e kam totalin e ndarë sipas javës." }));
  const result = await planRequest(access, "krahaso këtë javë me javën e kaluar", [], undefined);
  expect(result.message).toBe("Nuk e kam totalin e ndarë sipas javës.");
  const repair = inputOf(1).data.proposalRepair;
  expect(repair.diagnostic).toMatch(/^unsupported_search: .*filters/);
  expect(repair.instruction).toMatch(/Never present an unfiltered result as filtered/);
  expect(inputOf(1).data.searchResult).toBeUndefined();
});

it("runs an order search without a query as a search of every order", async () => {
  m.model.mockResolvedValueOnce(reply({ action: "search", changes: [{ field: "kind", value: "order" }, { field: "filters", value: "[]" }] }))
    .mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "1 porosi." }));
  await planRequest(access, "sa porosi kam?", [], undefined);
  expect(inputOf(1).data.proposalRepair).toBeUndefined();
  expect(inputOf(1).data.searchResult).toMatchObject({ kind: "order", query: "*", total: 1, summary: { counted: 1, byStatus: { submitted: 1 } } });
});

it("ends with a controlled refusal, not an unexpected failure, when the model keeps asking for what search cannot do", async () => {
  let n = 0;
  m.model.mockImplementation(async () => reply({ action: "search", changes: [{ field: "kind", value: "customer" }, { field: "group_by", value: "orders" }, { field: "query", value: `emri ${++n}` }] }));
  const failure = await planRequest(access, "5 klientët me më shumë porosi", [], undefined).catch(e => e);
  expect(failure.message).toMatch(/nuk mund ta llogaris/);
  expect(failureCode(failure)).not.toBe("unexpected");
  expect(m.model).toHaveBeenCalledTimes(3);
});

it("refuses invalid operational searches with controlled codes", async () => {
  const run = (input: Record<string, string>) => searchOperations("business", "owner", { kind: "order", ...input });
  for (const input of [{ offset: "-1" }, { query: "x".repeat(121) }, { status: "Not a status" }, { customer_id: "nope" }] as Record<string, string>[]) {
    const error = await run(input).catch(e => e);
    expect(error).toBeInstanceOf(OperationError);
    expect(failureCode(error)).toBe("invalid_input");
  }
  expect(failureCode(await searchOperations("business", "owner", { kind: "made_up" }).catch(e => e))).toBe("invalid_input");
  m.down = true;
  expect(failureCode(await run({}).catch(e => e))).toBe("unavailable");
});

it("leaves a turn that only searched and answered as read-only, and marks one that reached a change", async () => {
  const { withAssistantRequest } = await import("@/lib/tracking/assistant-request");
  const turn = async () => { const state = { effect: false }; await withAssistantRequest("r", () => planRequest(access, "sa porosi kam?", [], undefined), state).catch(() => undefined); return state.effect; };
  m.model.mockResolvedValueOnce(reply({ action: "search", changes: [{ field: "kind", value: "order" }, { field: "query", value: "*" }] }))
    .mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "1 porosi." }));
  expect(await turn()).toBe(false);
  m.model.mockResolvedValueOnce(reply({ action: "operation", changes: [{ field: "key", value: "order.cancel" }, { field: "input", value: "{}" }] }));
  expect(await turn()).toBe(true);
});
