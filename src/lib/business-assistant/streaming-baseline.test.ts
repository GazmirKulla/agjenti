/**
 * Phase 5A baseline: today's behaviour that the stream (M1) and Stop (M2) are built on, pinned before either exists.
 * Each test must keep passing unchanged after M1 and M2; a failure means the new work changed an existing guarantee.
 */
import { describe, expect, it, vi } from "vitest";
// The Next server installs AsyncLocalStorage globally (node-environment-baseline.js) before its after() binds snapshots.
vi.hoisted(async () => { (globalThis as { AsyncLocalStorage?: unknown }).AsyncLocalStorage ??= (await import("node:async_hooks")).AsyncLocalStorage; });
const m = vi.hoisted(() => ({ begin: { duplicate: false } as Record<string, unknown>, previous: null as { kind: string } | null, write: vi.fn(), events: vi.fn() }));
vi.mock("@/lib/conversations/semantic-title", () => ({ semanticConversationTitle: vi.fn() }));
vi.mock("@/lib/business-assistant/service", () => ({ openTicket: vi.fn(), loadSelectedContext: vi.fn() }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: m.events }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ rpc: async (_name: string, args: { p_operation: string }) => {
  m.write(args);
  return { data: args.p_operation === "begin" ? { revision: 2, ...m.begin } : { revision: 2 }, error: null };
} }) }));
vi.mock("@/lib/supabase/server", () => ({ createServerSupabase: async () => ({ from: (table: string) => {
  const result = () => ({ error: null, data: table === "assistant_conversations" ? { revision: 2, plan_revision: 0, title_generated: true }
    : table === "assistant_messages" ? m.previous : null });
  const q = { select: () => q, eq: () => q, lt: () => q, order: () => q, limit: () => q,
    maybeSingle: async () => result(), then: (ok: (v: unknown) => void) => Promise.resolve(table === "assistant_messages" ? { error: null, data: [] } : result()).then(ok) };
  return q;
} }) }));
import { bindSnapshot } from "next/dist/server/app-render/async-local-storage";
import { persistedTurn, PersistenceError } from "./persistence";
import { assistantRequestId, markPossibleEffect, withAssistantRequest } from "@/lib/tracking/assistant-request";
import { aiUsageBusiness, withAiUsage } from "@/lib/ai/usage";

const access = { businessId: "b", userId: "u", modules: [], catalogSource: "internal" };
const body = { conversationId: "00000000-0000-4000-8000-0000000000c1", requestId: "00000000-0000-4000-8000-0000000000a1", revision: 1 };

describe("idempotency: a resend after a broken stream never runs the turn twice", () => {
  it("a request id whose reply is not stored yet (still running, or interrupted) is refused with 409, without running", async () => {
    const run = vi.fn();
    m.begin = { duplicate: true };
    for (const previous of [null, { kind: "interrupted" }]) {
      m.previous = previous;
      const error = await persistedTurn(access, body, { mode: "plan", content: "Sa porosi kam?", readsUntilMarked: true }, run).catch(e => e);
      expect(error).toBeInstanceOf(PersistenceError);
      expect(error).toMatchObject({ status: 409 });
    }
    expect(run).not.toHaveBeenCalled();
  });

  it("a request id whose reply is stored returns the history as recovered, without running", async () => {
    const run = vi.fn();
    m.begin = { duplicate: true }; m.previous = { kind: "assistant" };
    const result = await persistedTurn(access, body, { mode: "plan", content: "Sa porosi kam?", readsUntilMarked: true }, run);
    expect(result).toMatchObject({ recovered: true, saved: false });
    expect(run).not.toHaveBeenCalled();
    m.begin = { duplicate: false }; m.previous = null;
  });
});

describe("effect state: what Stop (M2) will rely on", () => {
  it("the state object a turn runs with is the one markPossibleEffect turns on, synchronously", () => {
    const state = { effect: false };
    withAssistantRequest("r1", () => {
      expect(state.effect).toBe(false);
      markPossibleEffect();
      // No await in between: a Stop handled in another task sees either false (before) or true (after), never a gap.
      expect(state.effect).toBe(true);
    }, state);
  });

  it("outside a turn, marking an effect does nothing", () => {
    expect(() => markPossibleEffect()).not.toThrow();
    expect(assistantRequestId()).toBeUndefined();
  });
});

describe("why streaming state must never live in AsyncLocalStorage (rule R1)", () => {
  it("work scheduled with after() keeps every AsyncLocalStorage of the Assistant request", async () => {
    // Next binds each after() callback with bindSnapshot (after-context.js). Confirming knowledge.answer_request
    // schedules after(continueTransport): real customer replies then run inside these stores.
    const later = withAiUsage("owner-business", () => withAssistantRequest("owner-request", () =>
      bindSnapshot(() => ({ request: assistantRequestId(), business: aiUsageBusiness() })), { effect: true }));
    expect(later()).toEqual({ request: "owner-request", business: "owner-business" });
  });

  it("a customer turn's own attribution replaces the business, but the Assistant request store is still visible inside it", () => {
    const later = withAssistantRequest("owner-request", () => bindSnapshot(() =>
      withAiUsage("customer-business", () => ({ request: assistantRequestId(), business: aiUsageBusiness() }))), { effect: true });
    expect(later()).toEqual({ request: "owner-request", business: "customer-business" });
  });
});
