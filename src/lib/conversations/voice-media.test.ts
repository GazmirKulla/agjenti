import { describe, expect, it, vi } from "vitest";
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({}) }));
vi.mock("@/lib/ai/usage", () => ({ withAiUsage: (_b: string, work: () => unknown) => work() }));
import { messageWithVoice } from "./voice-media";
import { parseObservation } from "@/lib/orchestration/observation";
import { readAgentBehavior } from "@/lib/agents/behavior";

describe("voice messages and videos the customer sends", () => {
  it("gives the agent what was said, and says plainly when it could not be heard", () => {
    expect(messageWithVoice("", [{ kind: "audio", transcript: "A e keni në të kuqe?" }])).toBe("[Mesazh zanor i klientit, i transkriptuar] A e keni në të kuqe?");
    expect(messageWithVoice("Përshëndetje", [{ kind: "video", failure: "too_large" }]))
      .toBe("Përshëndetje\n[Video i klientit që nuk u dëgjua (too_large); kërkoji klientit ta shkruajë.]");
  });
});

describe("a customer who needs a person", () => {
  const base = { revision: 1, commands: [], needsClarification: false };
  it("counts only a reading with a reason and a quote", () => {
    expect(parseObservation({ ...base, escalation: { needed: true, reason: "complaint", severity: "serious", evidence: "Më erdhi i thyer" } }).escalation)
      .toEqual({ reason: "complaint", severity: "serious", evidence: "Më erdhi i thyer" });
    expect(parseObservation({ ...base, escalation: { needed: false, reason: "none", severity: "mild", evidence: "" } }).escalation).toBeUndefined();
    expect(parseObservation({ ...base, escalation: { needed: true, reason: "dissatisfied", severity: "mild", evidence: "" } }).escalation).toBeUndefined();
    expect(parseObservation(base).escalation).toBeUndefined();
    expect(() => parseObservation({ ...base, escalation: { needed: true, reason: "approve_order", severity: "mild", evidence: "x" } })).toThrow();
    // A concern (doubt before buying, haggling, asking who they talk to) is the agent's to answer, never a person's.
    expect(parseObservation({ ...base, escalation: { needed: true, reason: "concern", severity: "mild", evidence: "Mos jeni mashtrues?" } }).escalation).toBeUndefined();
    expect(() => parseObservation({ ...base, escalation: { needed: true, reason: "complaint", evidence: "x" } })).toThrow();
  });
  it("reads a staff need only with a kind and a quote", () => {
    expect(parseObservation({ ...base, staffNeed: { kind: "person_requested", evidence: "dua të flas me dikë" } }).staffNeed)
      .toEqual({ kind: "person_requested", evidence: "dua të flas me dikë" });
    expect(parseObservation({ ...base, staffNeed: { kind: "none", evidence: "" } }).staffNeed).toBeUndefined();
    expect(parseObservation({ ...base, staffNeed: { kind: "staff_action", evidence: "" } }).staffNeed).toBeUndefined();
  });
  it("hands off by default, reads voice by default, waits for the owner by default, and keeps only allowed values", () => {
    expect(readAgentBehavior({})).toEqual({ voice: true, escalation: "handoff", missingKnowledge: "wait", orders: true, nameFromChannel: true, derivedAnswers: true, priceNegotiation: null });
    expect(readAgentBehavior({ voice: false, escalation: "notify", missingKnowledge: "acknowledge" })).toEqual({ voice: false, escalation: "notify", missingKnowledge: "acknowledge", orders: true, nameFromChannel: true, derivedAnswers: true, priceNegotiation: null });
    expect(readAgentBehavior({ voice: "yes", escalation: "shout", missingKnowledge: "guess" })).toEqual({ voice: true, escalation: "handoff", missingKnowledge: "wait", orders: true, nameFromChannel: true, derivedAnswers: true, priceNegotiation: null });
  });
});
