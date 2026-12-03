import { expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ rpc: vi.fn() }));
vi.mock("next/navigation", () => ({ redirect: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ getSessionUser: async () => ({ id: "user" }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: m.rpc }) }));
vi.mock("@/lib/prospects/instagram-scan", () => ({ prefillAcceptedBusiness: vi.fn() }));
import { acceptInvitation } from "./actions";

const form = () => { const data = new FormData(); data.set("request", "a".repeat(43)); return data; };

it("asks for the invited email only when the database names that refusal exactly", async () => {
  m.rpc.mockResolvedValueOnce({ data: null, error: { message: "recipient_mismatch" } });
  expect((await acceptInvitation(form())).error).toContain("Hyr me emailin");
  m.rpc.mockResolvedValueOnce({ data: null, error: { message: "invalid_invitation" } });
  expect((await acceptInvitation(form())).error).toContain("ka skaduar");
  m.rpc.mockResolvedValueOnce({ data: null, error: { message: "recipient_mismatch_check failed" } });
  expect((await acceptInvitation(form())).error).toContain("ka skaduar");
});
