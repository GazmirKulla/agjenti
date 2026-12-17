/**
 * Phase 5A baseline for usage metering, which 5A must leave unchanged (src/lib/ai/* has no diff). Stop (M2) aborts the
 * planner's own request; this pins what metering does with an aborted request today: the same as with a timeout.
 */
import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("next/server", () => ({ after: () => { throw new Error("outside request"); } }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: m.rpc }) }));
import { guardAiRequests, meteredFetch, withAiUsage } from "@/lib/ai/usage";

const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const abortError = () => Object.assign(new Error("This operation was aborted"), { name: "AbortError" });

beforeEach(() => { vi.clearAllMocks(); m.rpc.mockResolvedValue({ error: null }); });

it("an aborted request records no usage and the abort reaches the caller unchanged", async () => {
  const controller = new AbortController();
  const inner = vi.fn(async (_input: RequestInfo | URL, init?: RequestInit) => {
    controller.abort();
    if (init?.signal?.aborted) throw abortError();
    return new Response("{}");
  });
  const call = withAiUsage("b1", () => meteredFetch(inner as typeof fetch)("https://api.openai.com/v1/responses", { method: "POST", body: "{}", signal: controller.signal }));
  await expect(call).rejects.toMatchObject({ name: "AbortError" });
  await settle();
  // The documented gap: the provider may have billed part of it; nothing is recorded (as for a timeout today).
  expect(m.rpc).not.toHaveBeenCalled();
});

it("a budget guard is told an aborted request ended without a response (settled at its ceiling, never under-counted)", async () => {
  const ended = vi.fn(async () => undefined);
  const guard = vi.fn(async () => ended);
  await expect(guardAiRequests("b1", guard, () => meteredFetch(async () => { throw abortError(); })("https://api.openai.com/v1/responses", { method: "POST", body: "{}" })))
    .rejects.toMatchObject({ name: "AbortError" });
  expect(ended).toHaveBeenCalledWith("no_response");
});

it("a request in one business is never affected by another business's aborted request", async () => {
  const json = new Response(JSON.stringify({ model: "gpt-x", usage: { input_tokens: 10, output_tokens: 2 } }), { headers: { "content-type": "application/json" } });
  const aborted = withAiUsage("owner", () => meteredFetch(async () => { throw abortError(); })("https://api.openai.com/v1/responses", { method: "POST", body: "{}" }));
  const customer = withAiUsage("customer", () => meteredFetch(async () => json)("https://api.openai.com/v1/responses", { method: "POST", body: "{}" }));
  await expect(aborted).rejects.toMatchObject({ name: "AbortError" });
  await expect(customer).resolves.toBeInstanceOf(Response);
  await settle();
  expect(m.rpc).toHaveBeenCalledTimes(1);
  expect(m.rpc).toHaveBeenCalledWith("record_ai_usage_attributed", expect.objectContaining({ p_business: "customer", p_input: 10, p_output: 2 }));
});
