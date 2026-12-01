import { expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
import { answerRequestChanges } from "./requests";

const base = { requestId: "request-1", question: "A dërgojmë në Kosovë?" };
it("saves a business answer as new knowledge in the same change that closes the question", () => {
  expect(answerRequestChanges({ ...base, scope: "business", answer: " Po, 500 lekë. " }, "knowledge-1")).toEqual([
    { type: "knowledge.save", newId: "knowledge-1", title: "A dërgojmë në Kosovë?", body: "Po, 500 lekë.", is_active: true, intent_key: null },
    { type: "knowledge_request.answer", id: "request-1", scope: "business", answer: "Po, 500 lekë.", knowledge: "knowledge-1" },
  ]);
});
it("keeps a customer-specific answer out of the knowledge, and a dismissal without an answer", () => {
  expect(answerRequestChanges({ ...base, scope: "customer", answer: "E hënë" }, "k")).toEqual([{ type: "knowledge_request.answer", id: "request-1", scope: "customer", answer: "E hënë" }]);
  expect(answerRequestChanges({ ...base, scope: "dismiss", answer: "ignored" }, "k")).toEqual([{ type: "knowledge_request.answer", id: "request-1", scope: "dismiss" }]);
});
