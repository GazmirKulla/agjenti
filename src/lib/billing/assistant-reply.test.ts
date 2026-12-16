import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: m.rpc }) }));
import { consumeAssistantReply } from "./service";

const reply = { p_business: "b", p_conversation: "c", p_request: "r" };
beforeEach(() => m.rpc.mockReset());

it("counts a reply by its conversation and request, and reports a reply that was counted before as counted", async () => {
  m.rpc.mockResolvedValueOnce({ data: "charged", error: null }).mockResolvedValueOnce({ data: "settled", error: null });
  expect(await consumeAssistantReply("b", "c", "r")).toBe(true);
  expect(await consumeAssistantReply("b", "c", "r")).toBe(true);
  expect(m.rpc.mock.calls).toEqual([["consume_assistant_reply", reply], ["consume_assistant_reply", reply]]);
});

it("reports a reply left uncounted when nothing is left, or when no stored reply of the business matches", async () => {
  m.rpc.mockResolvedValueOnce({ data: "unavailable", error: null }).mockResolvedValueOnce({ data: "missing", error: null });
  expect(await consumeAssistantReply("b", "c", "r")).toBe(false);
  expect(await consumeAssistantReply("b", "c", "r")).toBe(false);
});

it("counts as before while the migration is not applied", async () => {
  m.rpc.mockResolvedValueOnce({ data: null, error: { code: "PGRST202", message: "not found" } }).mockResolvedValueOnce({ data: true, error: null });
  expect(await consumeAssistantReply("b", "c", "r")).toBe(true);
  expect(m.rpc.mock.calls[1]).toEqual(["consume_assistant_message", { p_business: "b" }]);
});

it("never blocks a reply already given when counting fails", async () => {
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  m.rpc.mockResolvedValueOnce({ data: null, error: { code: "57014", message: "timeout" } });
  expect(await consumeAssistantReply("b", "c", "r")).toBe(true);
  expect(m.rpc).toHaveBeenCalledTimes(1);
});
