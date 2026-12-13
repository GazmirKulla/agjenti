import { beforeEach, describe, expect, it, vi } from "vitest";
const m = vi.hoisted(() => ({ role: "owner" as string | null, stored: {} as unknown, save: vi.fn() }));
vi.mock("@/lib/tenant/access", () => ({ isPlatformAdmin: async () => false }));
vi.mock("@/lib/agent-configuration/service", () => ({ saveConfiguration: m.save, ConfigurationError: class extends Error {} }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const query = { select: () => query, eq: () => query,
    maybeSingle: async () => ({ data: table === "business_users" ? (m.role ? { role: m.role } : null) : { agent_behavior: m.stored }, error: null }) };
  return query;
} }) }));
import { readAgentBehavior, storeAgentBehavior } from "./behavior";

beforeEach(() => { m.role = "owner"; m.stored = {}; m.save.mockReset(); m.save.mockResolvedValue({}); });

it("takes orders unless the owner switched them off", () => {
  expect(readAgentBehavior({}).orders).toBe(true);
  expect(readAgentBehavior({ orders: false }).orders).toBe(false);
  expect(readAgentBehavior({ orders: "no" }).orders).toBe(true);
});

it("saves the orders switch as a versioned configuration change, only for the owner", async () => {
  expect(await storeAgentBehavior("b", "u", { orders: false })).toEqual({ behavior: expect.objectContaining({ orders: false, voice: true }) });
  expect(m.save).toHaveBeenCalledWith("b", "u", [{ type: "behavior.set", orders: false }], "owner");
  expect(await storeAgentBehavior("b", "u", { orders: "off" })).toEqual({ error: expect.stringContaining("porositë") });
  m.role = "staff";
  expect(await storeAgentBehavior("b", "u", { orders: true })).toEqual({ error: expect.stringContaining("pronari") });
  expect(m.save).toHaveBeenCalledTimes(1);
});

it("starts an order with the chat account's name unless the owner switched it off", async () => {
  expect(readAgentBehavior({}).nameFromChannel).toBe(true);
  expect(readAgentBehavior({ nameFromChannel: false }).nameFromChannel).toBe(false);
  expect(readAgentBehavior({ nameFromChannel: "no" }).nameFromChannel).toBe(true);
  expect(await storeAgentBehavior("b", "u", { nameFromChannel: false })).toEqual({ behavior: expect.objectContaining({ nameFromChannel: false, orders: true }) });
  expect(m.save).toHaveBeenCalledWith("b", "u", [{ type: "behavior.set", nameFromChannel: false }], "owner");
  expect(await storeAgentBehavior("b", "u", { nameFromChannel: "off" })).toEqual({ error: expect.stringContaining("emrin") });
});

describe("answer policy settings (Agent Core P1-3, P1-4)", () => {
  it("reads them when stored, and keeps today's behaviour when they are absent or malformed", async () => {
    const { readAgentBehavior } = await import("./behavior");
    expect(readAgentBehavior({})).toMatchObject({ derivedAnswers: true, priceNegotiation: null });
    expect(readAgentBehavior({ derivedAnswers: false, priceNegotiation: "fixed" })).toMatchObject({ derivedAnswers: false, priceNegotiation: "fixed" });
    expect(readAgentBehavior({ derivedAnswers: "no", priceNegotiation: "maybe" })).toMatchObject({ derivedAnswers: true, priceNegotiation: null });
  });
});
