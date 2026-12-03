import { expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: m.rpc }) }));
import { changeConversationLead } from "./status";

const conversation = "11111111-1111-4111-8111-111111111111";

it("recognises a missing conversation by its exact code, and not a longer code that contains it", async () => {
  m.rpc.mockResolvedValueOnce({ error: { message: "not_found" } });
  expect((await changeConversationLead("b", "u", conversation, "won")).error).toContain("nuk u gjet");
  m.rpc.mockResolvedValueOnce({ error: { message: "business_not_found" } });
  expect((await changeConversationLead("b", "u", conversation, "won")).error).toBe("Statusi nuk u ndryshua. Provo përsëri.");
});
