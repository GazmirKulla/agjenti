import { beforeEach, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ save: vi.fn(), check: vi.fn(), after: vi.fn(), request: null as unknown, links: [] as unknown[] }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("next/server", () => ({ after: m.after }));
vi.mock("@/lib/actions/command-actor", () => ({ manualCommandActor: async () => ({ userId: "owner", business: { id: "b", slug: "filiz" } }) }));
vi.mock("@/lib/agent-configuration/service", () => ({ saveConfiguration: m.save, ConfigurationError: class extends Error {} }));
vi.mock("./write-check", () => ({ checkKnowledgeWrites: m.check, writeCheckNotice: () => "E njëjta temë" }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const q: Record<string, unknown> = {};
  for (const name of ["select", "eq"]) q[name] = () => q;
  q.maybeSingle = async () => ({ data: m.request, error: null });
  q.then = (ok: (r: unknown) => unknown) => Promise.resolve({ data: table === "knowledge_request_conversations" ? m.links : [], error: null }).then(ok);
  return q;
} }) }));
import { answerKnowledgeQuestion } from "./request-actions";

const recent = new Date(Date.now() - 3600_000).toISOString(), old = new Date(Date.now() - 30 * 3600_000).toISOString();
beforeEach(() => {
  vi.clearAllMocks();
  m.request = { id: "r1", question: "A ka parkim pranë studios?", status: "open" };
  m.links = [{ conversation_id: "c1", conversations: { participant_display_name: "Miqail", channel: "instagram", last_inbound_at: recent } },
    { conversation_id: "c2", conversations: { participant_display_name: "Arta", channel: "instagram", last_inbound_at: old } }];
  m.save.mockResolvedValue({});
  m.check.mockResolvedValue({ status: "clean", lines: [] });
});

it("answers only the customers who asked unless the owner chose to save it as knowledge", async () => {
  const result = await answerKnowledgeQuestion("filiz", { requestId: "r1", answer: " Po, përballë studios. " });
  expect(m.save.mock.calls[0][2]).toEqual([{ type: "knowledge_request.answer", id: "r1", scope: "customer", answer: "Po, përballë studios." }]);
  expect(m.check).not.toHaveBeenCalled();
  expect(result.done).toEqual({ scope: "customer", answer: "Po, përballë studios.", chats: [
    { conversationId: "c1", name: "Miqail", written: true }, { conversationId: "c2", name: "Arta", written: false }] });
  expect(m.after).toHaveBeenCalledOnce();
});

it("saves as knowledge only when asked, after showing what it overlaps", async () => {
  m.check.mockResolvedValue({ status: "overlap", lines: [{ label: "Parkimi", before: "x", after: "y" }] });
  const review = await answerKnowledgeQuestion("filiz", { requestId: "r1", answer: "Po.", saveAsKnowledge: true });
  expect(review.review).toBeDefined();
  expect(m.save).not.toHaveBeenCalled();
  const saved = await answerKnowledgeQuestion("filiz", { requestId: "r1", answer: "Po.", saveAsKnowledge: true, confirmed: true });
  expect(m.save.mock.calls[0][2].map((change: { type: string }) => change.type)).toEqual(["knowledge.save", "knowledge_request.answer"]);
  expect(saved.done?.scope).toBe("business");
});

it("closes without writing to anyone, and refuses a question already answered", async () => {
  const closed = await answerKnowledgeQuestion("filiz", { requestId: "r1", dismiss: true });
  expect(closed.done?.chats.every(chat => !chat.written)).toBe(true);
  expect(m.after).not.toHaveBeenCalled();
  m.request = { id: "r1", question: "x", status: "answered" };
  expect((await answerKnowledgeQuestion("filiz", { requestId: "r1", answer: "Po." })).error).toMatch(/përgjigjur/);
});
