import { AsyncLocalStorage } from "node:async_hooks";
import { beforeEach, describe, expect, it, vi } from "vitest";
const mocks = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("next/server", () => ({ after: () => { throw new Error("outside request"); } }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: mocks.rpc }) }));
vi.mock("./model-choice", async original => ({ ...(await original<typeof import("./model-choice")>()), effectiveModel: async () => "gpt-test" }));
import { meteredFetch, withAiUsage } from "./usage";
import { AI_WORKLOADS, withAiWorkload } from "@/lib/tracking/ai-workload";
import { capabilities } from "@/lib/tracking/capabilities";
import { createIsolatedExecution, runWithExecution } from "@/lib/runtime/execution-context";

const json = (body: unknown) => new Response(JSON.stringify(body), { status: 200, headers: { "content-type": "application/json" } });
const settle = () => new Promise(resolve => setTimeout(resolve, 0));
const body = { model: "gpt-test", usage: { input_tokens: 100, output_tokens: 7, input_tokens_details: { cached_tokens: 64 } } };
const request = (model: string) => ({ method: "POST", body: JSON.stringify({ model, input: "x" }) });
const call = (model = "agjenti:utility") => meteredFetch(async () => json(body))("https://api.openai.com/v1/responses", request(model));
const attributed = () => mocks.rpc.mock.calls.filter(([name]) => name === "record_ai_usage_attributed").map(([, args]) => args);

beforeEach(() => { vi.clearAllMocks(); mocks.rpc.mockResolvedValue({ error: null }); });

describe("usage attribution", () => {
  it("records agent and workload from the entry point, the role from the request, live execution", async () => {
    await withAiUsage("b1", () => withAiWorkload("assistant.turn", () => call("agjenti:utility")));
    await settle();
    expect(attributed()).toEqual([{ p_business: "b1", p_model: "gpt-test", p_input: 100, p_output: 7, p_cached: 64,
      p_agent: "assistant", p_role: "utility", p_workload: "assistant.turn", p_execution: "live" }]);
  });

  it("the model role never decides the agent: a utility call in a customer turn is the customer's", async () => {
    await withAiUsage("b1", () => withAiWorkload("customer.reply", () => call("agjenti:utility")));
    await settle();
    expect(attributed()[0]).toMatchObject({ p_agent: "customer", p_role: "utility", p_workload: "customer.reply" });
  });

  it("unlabeled work and a concrete model id are unknown and none, never guessed", async () => {
    await withAiUsage("b1", () => call("gpt-4o-mini"));
    await settle();
    expect(attributed()[0]).toMatchObject({ p_agent: "unknown", p_role: "none", p_workload: "unknown" });
  });

  it("an isolated run (Chat Lab, tests, suggestions) is recorded as isolated", async () => {
    await withAiUsage("b1", () => withAiWorkload("customer.reply", () => runWithExecution(createIsolatedExecution(), () => call("agjenti:customer"))));
    await settle();
    expect(attributed()[0]).toMatchObject({ p_execution: "isolated", p_role: "customer", p_agent: "customer" });
  });

  it("the outermost entry point decides: a suggestion's inner customer turn stays a suggestion", async () => {
    await withAiUsage("b1", () => withAiWorkload("customer.reply_suggestion", () => withAiWorkload("customer.reply", () => call("agjenti:customer"))));
    await settle();
    expect(attributed()[0]).toMatchObject({ p_workload: "customer.reply_suggestion" });
  });

  it("an unregistered code labels nothing", async () => {
    await withAiUsage("b1", () => withAiWorkload("made.up", () => call()));
    await settle();
    expect(attributed()[0]).toMatchObject({ p_agent: "unknown", p_workload: "unknown" });
  });

  it("the label carries into work registered from inside the scope and run later (Next.js after() binds the context)", async () => {
    let later: (() => Promise<Response>) | null = null;
    await withAiUsage("b1", () => withAiWorkload("assistant.turn", async () => { later = AsyncLocalStorage.bind(() => call()); }));
    await later!();
    await settle();
    expect(attributed()[0]).toMatchObject({ p_business: "b1", p_workload: "assistant.turn" });
  });

  it("every workload an entry point uses is a registered capability", () => {
    for (const code of AI_WORKLOADS) expect(capabilities[code], code).toBeDefined();
  });
});

describe("totals are never lost to attribution", () => {
  it("any other failure is reported, not retried through the old function: a call is never counted twice", async () => {
    const error = vi.spyOn(console, "error").mockImplementation(() => undefined);
    mocks.rpc.mockResolvedValue({ error: { code: "57014", message: "canceling statement due to statement timeout" } });
    await withAiUsage("b1", () => call());
    await settle();
    expect(mocks.rpc.mock.calls.map(([name]) => name)).toEqual(["record_ai_usage_attributed"]);
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });

  it("falls back to record_ai_usage once when the attributed function does not exist yet, then skips it for a while", async () => {
    mocks.rpc.mockImplementation(async (name: string) => name === "record_ai_usage_attributed"
      ? { error: { code: "PGRST202", message: "Could not find the function public.record_ai_usage_attributed" } } : { error: null });
    await withAiUsage("b1", () => call());
    await settle();
    await withAiUsage("b1", () => call());
    await settle();
    const names = mocks.rpc.mock.calls.map(([name]) => name);
    expect(names).toEqual(["record_ai_usage_attributed", "record_ai_usage", "record_ai_usage"]);
    expect(mocks.rpc).toHaveBeenLastCalledWith("record_ai_usage", { p_business: "b1", p_model: "gpt-test", p_input: 100, p_output: 7, p_cached: 64 });
  });
});
