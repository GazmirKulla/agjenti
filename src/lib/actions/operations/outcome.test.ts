import { beforeEach, expect, it, vi } from "vitest";

/**
 * Phase 4b: what a failed confirmation means for the change is set where the code knows it: refused before the claim
 * (nothing written) is failed, a claim already running or a failure after it is uncertain, and a completed claim
 * replays its stored result without running again. Never read from the error's text.
 */
const m = vi.hoisted(() => ({ actor: vi.fn(), rpc: vi.fn(), from: vi.fn(), updates: [] as unknown[] }));
vi.mock("./access", () => ({ operationActor: m.actor }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: m.rpc, from: m.from }) }));
import { executeOperation, type PreparedOperation } from "./service";
import { outcomeOf } from "./outcome";

const id = "00000000-0000-4000-8000-000000000001";
const prepared = { version: 1, key: "product.remove", input: { scope: "ids", ids: [id] }, requestId: "00000000-0000-4000-8000-0000000000aa",
  snapshot: { rows: [{ id, name: "Synthetic", updated_at: "2026-11-04T00:00:00Z", operation: "delete" }] }, preview: { title: "x", subject: "y", fields: [] } } as unknown as PreparedOperation;
beforeEach(() => {
  vi.clearAllMocks(); m.updates = [];
  m.actor.mockResolvedValue({ userId: "owner", business: { id: "business", name: "Synthetic", catalog_source: "internal" } });
  m.from.mockImplementation(() => { const q = { update: (v: unknown) => { m.updates.push(v); return q; }, select: () => q, eq: () => q, returns: () => q, maybeSingle: async () => ({ data: null, error: null }) }; return q; });
});
const failure = async () => { try { await executeOperation("business", "owner", prepared); } catch (error) { return outcomeOf(error); } throw Error("expected a failure"); };

it("access revoked or the claim refused before anything runs: failed, and nothing is claimed or written", async () => {
  m.actor.mockRejectedValueOnce(Error("Revoked"));
  expect(await failure()).toBe("failed");
  expect(m.rpc).not.toHaveBeenCalled();
  m.rpc.mockResolvedValueOnce({ data: null, error: { message: "x" } });
  expect(await failure()).toBe("failed");
  expect(m.updates).toEqual([]);
});

it("a confirmation already running elsewhere (double click, second tab): uncertain, never run twice", async () => {
  m.rpc.mockResolvedValueOnce({ data: { execute: false, state: "running" }, error: null });
  expect(await failure()).toBe("uncertain");
  expect(m.rpc.mock.calls.map(c => c[0])).toEqual(["claim_business_operation"]);
});

it("a replayed confirmation returns the stored result; a failure after the claim is uncertain and marks the receipt", async () => {
  m.rpc.mockResolvedValueOnce({ data: { execute: false, state: "completed", result: { message: "Done", path: "products" } }, error: null });
  expect(await executeOperation("business", "owner", prepared)).toEqual({ message: "Done", path: "products" });
  m.rpc.mockImplementation(async (name: string) => name === "claim_business_operation" ? { data: { execute: true }, error: null } : { data: null, error: { message: "connection reset" } });
  expect(await failure()).toBe("uncertain");
  expect(m.updates).toContainEqual(expect.objectContaining({ state: "uncertain" }));
});
