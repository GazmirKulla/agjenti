import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: vi.fn() }));
vi.mock("@/lib/conversations/process-conversation-message", () => ({ processConversationMessage: vi.fn() }));
vi.mock("@/lib/agents/test-chat/session", () => ({ readTestSession: vi.fn() }));
import { CompareUnavailable, proposalPreview, validMatches } from "./proposal-compare";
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
