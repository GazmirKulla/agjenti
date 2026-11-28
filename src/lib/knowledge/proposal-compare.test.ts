import { describe, expect, it, vi } from "vitest";
const { response } = vi.hoisted(() => ({ response: vi.fn() }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: vi.fn() }));
vi.mock("@/lib/conversation-training/apply", () => ({ operationId: vi.fn(), withStyleBlock: vi.fn() }));
vi.mock("@/lib/ai/usage", () => ({ withAiUsage: (_businessId: string, call: () => unknown) => call() }));
vi.mock("@/lib/ai/openai", () => ({ default: class { responses = { create: response }; } }));
vi.mock("@/lib/conversations/process-conversation-message", () => ({ processConversationMessage: vi.fn() }));
vi.mock("@/lib/agents/test-chat/session", () => ({ readTestSession: vi.fn() }));
import { createServiceSupabase } from "@/lib/supabase/service";
import { CompareUnavailable, compareProposal, proposalPreview, validMatches } from "./proposal-compare";
import { applyTrainingPreview } from "@/lib/conversation-training/preview";

const entries = [
  { id: "a", title: "Dërgesa", body: "Dërgesa është falas në gjithë Shqipërinë.", updated_at: "2026-11-28T10:00:00Z" },
  { id: "b", title: "Kthimet", body: "Kthimet pranohen brenda 14 ditëve.", updated_at: "2026-11-28T10:00:00Z" },
];

describe("validMatches", () => {
  it("keeps a real candidate once, only with a quote from that same entry", () => {
    const result = validMatches({ matches: [
      { index: 0, evidence: "falas në gjithë Shqipërinë", differs: true, difference: "Propozimi: 300 lekë; njohuria aktuale: falas" },
      { index: 0, evidence: "falas në gjithë Shqipërinë", differs: true, difference: "again" },
      { index: 1, evidence: "brenda 30 ditëve", differs: false, difference: "" },
      { index: 9, evidence: "x", differs: false, difference: "" },
    ] }, entries);
    expect(result.map(match => [match.id, match.differs, match.difference])).toEqual([["a", true, "Propozimi: 300 lekë; njohuria aktuale: falas"]]);
    expect(result[0].updatedAt).toBe(entries[0].updated_at);
  });
  it("drops the difference text when the entries agree, and fails on a malformed result", () => {
    expect(validMatches({ matches: [{ index: 1, evidence: "Kthimet", differs: false, difference: "noise" }] }, entries)[0].difference).toBe("");
    expect(() => validMatches({}, entries)).toThrow(CompareUnavailable);
  });
});

it("tests with the proposal on and the replaced entries off, for this business only", () => {
  const grounding = { knowledge: { records: entries.map(entry => ({ ...entry, intent_key: null })), total: 2 }, services: { records: [], total: 0 }, products: { records: [], total: 0 } };
  const preview = proposalPreview("biz", { id: "p", title: "Dërgesa", body: "Me postë; kostoja sipas destinacionit." }, ["a"]);
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const result = applyTrainingPreview(grounding as any, preview);
  expect(result.knowledge.records.map((record: { id: string }) => record.id).sort()).toEqual(["b", "p"]);
  expect(preview.businessId).toBe("biz");
});


it("compares the version the owner edited, including the ancillary delivery details they kept", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const query = {
    eq: vi.fn().mockReturnThis(),
    maybeSingle: vi.fn().mockResolvedValue({ data: { id, title: "Dërgesa", body: "300 lekë", is_active: false, updated_at: entries[0].updated_at } }),
    limit: vi.fn().mockResolvedValue({ data: entries }),
  };
  vi.mocked(createServiceSupabase).mockReturnValue({ from: () => ({ select: () => query }) } as unknown as ReturnType<typeof createServiceSupabase>);
  response.mockResolvedValue({ status: "completed", output_text: JSON.stringify({ matches: [], question: "" }) });
  const body = "300 lekë në gjithë Shqipërinë. Mbërrin brenda 2 ditëve.";
  vi.stubEnv("OPENAI_API_KEY", "test");
  try {
    const result = await compareProposal("biz", id, { title: "Dërgesa", body });
    expect(result.proposal.body).toBe(body);
    expect(JSON.parse(response.mock.lastCall![0].input).proposal.body).toBe(body);
    expect(query.eq).toHaveBeenCalledWith("business_id", "biz");
  } finally {
    vi.unstubAllEnvs();
  }
});
