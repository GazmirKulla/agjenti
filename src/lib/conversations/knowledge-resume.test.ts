import { beforeEach, expect, it, vi } from "vitest";
import { initialSnapshot } from "@/lib/orchestration/contracts";
import type { WorkflowJob } from "./workflow-queue";

const m = vi.hoisted(() => ({ rpc: vi.fn(), turn: vi.fn(), prepare: vi.fn(), events: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => {
  const rows: Record<string, unknown> = {
    conversation_states: { collected: { ...initialSnapshot("business", "conversation", "live"), revision: 7 }, revision: 7 },
    conversations: { status: "active", auto_reply: true }, businesses: { auto_reply: true },
  };
  return { rpc: m.rpc, from: (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "or", "order"]) chain[name] = () => chain;
    chain.limit = () => Object.assign(Promise.resolve({ data: table === "messages" ? [{ body: "A dërgoni në Kosovë?", direction: "inbound", source: "customer", external_message_id: "m1" }] : [], error: null }), chain);
    chain.maybeSingle = async () => ({ data: rows[table] ?? null, error: null });
    return chain;
  } };
} }));
vi.mock("./process-conversation-message", () => ({ processConversationMessage: m.turn }));
vi.mock("./workflow-queue", () => ({ prepareWorkflowReply: m.prepare }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
import { handleKnowledgeResume } from "./knowledge-resume";

const job = { id: 9, business_id: "business", connection_id: "connection", participant_id: "ig-1", lease_token: "lease", status: "processing", reply: null,
  conversation_id: "conversation", knowledge_link_id: "link-1", payload: { channel: "instagram", timestamp: new Date().toISOString() } } as unknown as WorkflowJob;
const ready = { linkId: "link-1", requestId: "request-1", question: "A dërgojmë në Kosovë?", answer: "Po, 500 lekë.", scope: "business", customerMessage: "A dërgoni në Kosovë?", conversationId: "conversation" };
beforeEach(() => { vi.clearAllMocks(); m.prepare.mockResolvedValue(null); });

it("writes nothing and records why when the database closed the wait", async () => {
  m.rpc.mockResolvedValue({ data: { closed: "answered_by_staff" }, error: null });
  expect(await handleKnowledgeResume(job)).toEqual({ skipped: "knowledge_answered_by_staff" });
  expect(m.turn).not.toHaveBeenCalled();
  expect(m.events).toHaveBeenCalledWith([expect.objectContaining({ capability: "customer.knowledge_resume", point: "answered_by_staff" })]);
});

it("runs one turn on the latest conversation with the owner's answer, never the old message as a new one", async () => {
  m.rpc.mockResolvedValue({ data: ready, error: null });
  m.turn.mockResolvedValue({ reply: "Po, dërgojmë.", knowledgeResume: { linkId: "link-1", answered: true } });
  expect(await handleKnowledgeResume(job)).toBeUndefined();
  const params = m.turn.mock.calls[0][0];
  expect(params).toMatchObject({ message: "", businessId: "business", processTransport: { jobId: 9, leaseToken: "lease", conversationId: "conversation", revision: 7 },
    knowledgeResume: { linkId: "link-1", answer: "Po, 500 lekë.", scope: "business", customerMessage: "A dërgoni në Kosovë?" } });
  expect(params.state.recentMessages).toEqual([expect.objectContaining({ role: "user", content: "A dërgoni në Kosovë?" })]);
  expect(m.prepare).toHaveBeenCalledWith(job, "conversation", 7, expect.anything());
  expect(m.events).toHaveBeenCalledWith([expect.objectContaining({ capability: "customer.knowledge_resume", point: "answered" })]);
});

it("ends without a message when the customer no longer needs the answer", async () => {
  m.rpc.mockResolvedValue({ data: ready, error: null });
  m.turn.mockResolvedValue({ reply: "", knowledgeResume: { linkId: "link-1", answered: false } });
  expect(await handleKnowledgeResume(job)).toEqual({ skipped: "knowledge_superseded" });
  expect(m.events).toHaveBeenCalledWith([expect.objectContaining({ point: "superseded" })]);
});

it("does not guess when the database answer is unreadable", async () => {
  m.rpc.mockResolvedValue({ data: { linkId: "link-1" }, error: null });
  await expect(handleKnowledgeResume(job)).rejects.toThrow("knowledge_resume_invalid");
  expect(m.turn).not.toHaveBeenCalled();
});
