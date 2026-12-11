import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Dataset } from "@/lib/presentation/protocol";

/**
 * Step 1b through the whole planner path: a scripted model output goes through readProposal, the analytics argument
 * contract, the reader registry, authorization, the executor, the evidence the next model call receives, and the reply
 * with its source. Only the model, the database rows and the assistant_analytics function's result are stand-ins (its
 * SQL is proven by supabase/tests/assistant_analytics.sql); readProposal, runSearch, readers.ts, the period resolver,
 * the executor and the result builder are the real code.
 */
const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222", OTHER = "33333333-3333-4333-8333-333333333333";
const P1 = "44444444-4444-4444-8444-444444444444", P2 = "55555555-5555-4555-8555-555555555555", P3 = "66666666-6666-4666-8666-666666666666";
const m = vi.hoisted(() => ({
  model: vi.fn(),
  role: "owner" as "owner" | "staff" | null,
  /** Membership removed between the authorization and the end of the read. */
  revokeAfterRead: false,
  actorCalls: 0,
  rpcCalls: [] as Record<string, unknown>[],
  rpcResult: vi.fn(),
  writes: [] as string[],
  business: {} as Record<string, unknown> | null,
}));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async () => undefined }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "eq", "neq", "gte", "in", "or", "order", "limit", "range", "returns", "is", "ilike"]) chain[name] = () => chain;
    for (const name of ["insert", "update", "upsert", "delete"]) chain[name] = () => { m.writes.push(`${table}.${name}`); throw new Error("wrote"); };
    const data = table === "businesses" ? m.business : null;
    chain.maybeSingle = () => Promise.resolve({ data, error: null });
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: data ?? [], error: null }).then(resolve);
    return chain;
  },
  rpc: (name: string, params: Record<string, unknown>) => {
    if (name === "allowed_business_modules") return Promise.resolve({ data: null, error: null });
    if (name !== "assistant_analytics") { m.writes.push(`rpc.${name}`); return Promise.resolve({ data: null, error: null }); }
    m.rpcCalls.push(params);
    const result = Promise.resolve(m.rpcResult(params));
    return { abortSignal: () => result, then: result.then.bind(result) };
  },
}) }));
vi.mock("@/lib/actions/operations/access", () => ({
  operationActor: async (businessId: string) => {
    m.actorCalls++;
    if (businessId !== BUSINESS || !m.role || (m.revokeAfterRead && m.actorCalls > 1)) throw new Error("Nuk ke qasje në këtë biznes.");
    return { userId: ME, business: { id: BUSINESS, name: "Zana", catalog_source: "internal" } };
  },
  configurationActor: async () => { throw new Error("not in this test"); },
}));

import { planRequest } from "../service";
import { newReaderTurn, runReader } from "../readers";
import type { Access } from "../ticket";

const request = new Request("https://agjenti.app/api/business-assistant?slug=zana");
const access = (over: Partial<Access> = {}): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge", "reports"], catalogSource: "internal",
  session: { slug: "zana", request }, ...over });
const reply = (proposal: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", ...proposal }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const search = (args: Record<string, string>, kind = "analytics") => reply({ action: "search", changes: [{ field: "kind", value: kind }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
const answer = (message: string) => reply({ action: "clarify", changes: [], message });
const inputOf = (call: number) => JSON.parse(m.model.mock.calls[call][0].input);
async function turn(args: Record<string, string>, message = "ok", who = access()) {
  m.model.mockReset();
  m.model.mockResolvedValueOnce(search(args)).mockResolvedValueOnce(answer(message)).mockResolvedValueOnce(answer(message));
  const result = await planRequest(who, "pyetje", []);
  return { result, data: inputOf(1).data as Record<string, unknown> };
}
const factOf = (data: Record<string, unknown>) => (data.searchResult as { facts?: { values: Record<string, unknown>; cite?: string }[] }).facts?.[0];

/** The function's result shape (as supabase/tests/assistant_analytics.sql proves it), for one period. */
const rpc = (over: Record<string, unknown> = {}) => ({ data: { timezone: "Europe/Tirane", businessSince: "2025-06-01T00:00:00+00:00", countedUntil: "2026-12-07T00:00:00+01:00",
  generatedAt: "2026-12-11T10:00:00+00:00", totals: [{ currency: null, n: 5, total: 5, value: 5 }], pending: [], excluded: { draft: 0, failed: 0 }, gaps: {}, groups: null, groupCounts: null, ...over }, error: null });

beforeEach(() => {
  vi.clearAllMocks();
  m.model.mockReset();
  m.role = "owner"; m.revokeAfterRead = false; m.actorCalls = 0; m.rpcCalls = []; m.writes = [];
  m.business = { timezone: "Europe/Tirane", assistant_analytics: true, product_fields: [] };
  m.rpcResult.mockImplementation(() => rpc());
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = process.env.TOKEN_ENCRYPTION_KEY ?? "synthetic-test-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  // Friday 11 December 2026, 14:30 in Tirane: every relative period below resolves the same on any day the test runs.
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(new Date("2026-12-11T13:30:00Z"));
});
afterEach(() => { vi.useRealTimers(); });


/** Phase 3 on the planner path (harness copied from analytics.integration.test.ts, which the analytics session owns). */
const compose = (presentation: unknown) => ({ status: "completed", usage: { input_tokens: 10, output_tokens: 5 },
  output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, action: "clarify", changes: [], message: "Këtë muaj pate 5 porosi [c1].", presentation }) });
async function composedTurn() {
  m.business = { timezone: "Europe/Tirane", assistant_analytics: true, assistant_surfaces: true, product_fields: [] };
  m.rpcResult.mockImplementation(() => rpc({ totals: [{ currency: null, n: 0, total: 0, value: 5 }] }));
  m.model.mockReset();
  m.model.mockResolvedValueOnce(search({ metric: "orders.count", period: "this_month" }));
  let offered: { id: string; adjustable?: boolean }[] = [], guide = "";
  m.model.mockImplementationOnce(async (request: { input: string }) => {
    const input = JSON.parse(request.input);
    offered = input.presentation.datasets; guide = input.presentation.guide;
    return compose({ root: "root", components: [{ id: "root", type: "stack", direction: "vertical", children: ["p", "m"] },
      { id: "p", type: "prose", text: "Këtë muaj pate 5 porosi [c1]." }, { id: "m", type: "metric", data: offered[0].id, delta: false, adjust: ["period"] }] });
  });
  const result = await planRequest(access(), "si po shkon ky muaj?", []);
  return { result, offered, guide, surface: result.blocks!.find(b => b.type === "surface") as { queries?: Record<string, { args: Record<string, unknown>; signature: string }>; components: { type: string; adjust?: string[] }[] } };
}

it("signs the analytics query a control reads again, only while interactions are on", async () => {
  process.env.ASSISTANT_INTERACTIONS = "on";
  const on = await composedTurn();
  expect(on.offered[0]).toMatchObject({ adjustable: true });
  expect(on.guide).toContain("adjust");
  const [query] = Object.values(on.surface.queries ?? {});
  expect(query).toMatchObject({ args: { metric: "orders.count", period: "this_month" }, signature: expect.stringMatching(/^[a-f0-9]{64}$/) });
  expect(on.surface.components.find(c => c.type === "metric")!.adjust).toEqual(["period"]);
  // The stored text never carries the query.
  expect(on.result.message).not.toContain(query.signature);

  delete process.env.ASSISTANT_INTERACTIONS;
  const off = await composedTurn();
  expect(off.offered[0]).not.toHaveProperty("adjustable");
  expect(off.guide).not.toContain("adjust (period");
  expect(off.surface.queries).toBeUndefined();
  expect(off.surface.components.find(c => c.type === "metric")).not.toHaveProperty("adjust");
});
