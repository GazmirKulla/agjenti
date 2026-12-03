import { expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: m.rpc }) }));
vi.mock("@/lib/conversation-learning/settings", () => ({ loadLearningSettings: async () => ({ settings: { enabled: true, lookback_days: 365 } }) }));
import { startInbox } from "./sessions";

const status = async (error: { message: string }) => {
  m.rpc.mockResolvedValueOnce({ data: null, error });
  return startInbox("b", "u").then(() => "started", (thrown: { status: number }) => thrown.status);
};

it("names why an import cannot start only from the exact code the database raised", async () => {
  expect(await status({ message: "session_active" })).toBe(409);
  expect(await status({ message: "daily_limit" })).toBe(429);
  expect(await status({ message: "unauthorized" })).toBe(403);
  expect(await status({ message: "audio_daily_limit" })).toBe(503);
  expect(await status({ message: "connection reset while checking session_active" })).toBe(503);
});
