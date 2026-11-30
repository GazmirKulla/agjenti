import { beforeEach, expect, it, vi } from "vitest";

// The campaign context of a conversation: none for one without a channel, an error never hidden for one with a channel.
const m = vi.hoisted(() => ({ conversation: {} as Record<string, unknown>, preferenceError: null as unknown, calls: [] as string[] }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  m.calls.push(table);
  const q = { select: () => q, eq: () => q, gte: () => q, order: () => q, limit: async () => ({ data: [], error: null }),
    single: async () => ({ data: m.conversation, error: null }), maybeSingle: async () => ({ data: null, error: m.preferenceError }) };
  return q;
} }) }));
import { campaignContext } from "./service";
beforeEach(() => { m.calls = []; m.preferenceError = null; });

it("a conversation without a channel (the real chat in ChatLab) has no campaign context and does not fail", async () => {
  m.conversation = { instagram_connection_id: null, whatsapp_connection_id: null, instagram_participant_id: null, whatsapp_participant_id: null };
  await expect(campaignContext("business", "conversation")).resolves.toBeUndefined();
  expect(m.calls).not.toContain("marketing_preferences");
});
it("a channel conversation still reads its marketing preference, and a read failure is not hidden", async () => {
  m.conversation = { instagram_connection_id: "connection", whatsapp_connection_id: null, instagram_participant_id: "participant", whatsapp_participant_id: null };
  await expect(campaignContext("business", "conversation")).resolves.toMatchObject({ offers: [], preference: null });
  m.preferenceError = { code: "XX000" };
  await expect(campaignContext("business", "conversation")).rejects.toThrow("campaign_context_unavailable");
});
