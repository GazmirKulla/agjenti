import { beforeEach, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ model: vi.fn(), prepare: vi.fn() }));
vi.mock("@/lib/actions/operations/service", () => ({ prepareOperation: m.prepare, executeOperation: vi.fn() }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/supabase/service", () => {
  const products = [
    { id: "00000000-0000-4000-8000-000000000001", name: "A", price_amount: 10, currency: "ALL", is_active: true, archived_at: null, updated_at: "t1", attributes: { faqe: "120" } },
    { id: "00000000-0000-4000-8000-000000000002", name: "B", price_amount: 20, currency: "ALL", is_active: true, archived_at: null, updated_at: "t2", attributes: { faqe: "48" } },
  ];
  const result = (table: string, calls: string[]) => table === "products" ? { data: products, count: products.length, error: null }
    : table === "businesses" ? { data: { product_fields: [{ key: "faqe", label: "Faqe", type: "text" }] }, error: null }
    : { data: calls.includes("maybeSingle") ? null : [], error: null };
  return { createServiceSupabase: () => ({ from: (table: string) => {
    const calls: string[] = [];
    const chain: Record<string, unknown> = { then: (resolve: (v: unknown) => unknown) => Promise.resolve(result(table, calls)).then(resolve) };
    for (const name of ["select", "eq", "in", "order", "limit", "range", "returns", "maybeSingle"]) chain[name] = () => { calls.push(name); return chain; };
    return chain;
  } }) };
});
import { planRequest } from "./service";
import { proposalModelSchema, readProposal } from "./model";

const access = { businessId: "business", userId: "owner", modules: ["products"], catalogSource: "internal" };
const context = { page: "products", entryPoint: "contextual" as const, searchQuery: "", filters: { status: "all" } };
const inputOf = (call: number) => JSON.parse(m.model.mock.calls[call][0].input);
beforeEach(() => { vi.clearAllMocks(); process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key"; });

/**
 * Response-contract characterization (docs/research/business-assistant-response-contract.md). Pins what the server
 * accepts today, where the model's strict schema says nothing (modelJsonSchema drops every refine), and what the owner
 * sees when the model keeps breaking it. The `todo`s are the proposed behaviour, pending approval.
 */
const INVALID = "Përgjigjja e asistentit nuk është e vlefshme.";
const clarify = (fields: Record<string, unknown>) => ({ planRelation: null, automation: null, choices: [], action: "clarify", id: null, message: "ok", changes: [], ...fields });
const plan = Array.from({ length: 7 }, (_, d) => `Dita ${d + 1}: veprim, evidenca (analitika: njësitë e shitura), prioriteti i lartë, matja: porositë e ditës kundrejt mesatares.`).join("\n").padEnd(2600, " Evidenca dhe matja.");

it("accepts a message of exactly 2,000 characters and refuses 2,001 with the generic text", () => {
  expect(readProposal(clarify({ message: "a".repeat(2000) })).message).toHaveLength(2000);
  expect(() => readProposal(clarify({ message: "a".repeat(2001) }))).toThrow(INVALID);
});

it("refuses a non-UUID id and more than 12 changes with the same generic text", () => {
  expect(() => readProposal(clarify({ id: "plani-7-ditor" }))).toThrow(INVALID);
  expect(() => readProposal(clarify({ action: "search", changes: Array.from({ length: 13 }, () => ({ field: "kind", value: "analytics" })) }))).toThrow(INVALID);
});

it("the model's strict schema states none of these limits", () => {
  const { properties } = proposalModelSchema(["clarify", "search"], false) as { properties: Record<string, unknown> };
  expect(properties.message).toEqual({ type: "string" });
  expect(properties.id).toEqual({ type: ["string", "null"] });
  expect(properties.changes).not.toHaveProperty("maxItems");
});

it("a seven-day plan over 2,000 characters fails three times, then reaches the owner as the generic text, nothing prepared", async () => {
  expect(plan.length).toBeGreaterThan(2000);
  m.model.mockResolvedValue({ status: "completed", output_text: JSON.stringify(clarify({ message: plan })) });
  await expect(planRequest(access, "Më përgatit një plan konkret për shtatë ditët e ardhshme.", [], context)).rejects.toThrow(INVALID);
  expect(m.model).toHaveBeenCalledTimes(3);
  expect(m.prepare).not.toHaveBeenCalled();
  // The repair the model receives does not say which limit was broken.
  expect(inputOf(1).data.proposalRepair.diagnostic).toBe(`invalid_proposal: ${INVALID}`);
  expect(inputOf(2).data.proposalRepair.diagnostic).toBe(`invalid_proposal: ${INVALID}`);
});

it("a plan within the limit is answered as text and prepares nothing", async () => {
  m.model.mockResolvedValueOnce({ status: "completed", output_text: JSON.stringify(clarify({ message: plan.slice(0, 2000) })) });
  const result = await planRequest(access, "Më përgatit një plan konkret për shtatë ditët e ardhshme.", [], context);
  expect(result.message).toBe(plan.slice(0, 2000).trim()); // whole, only edge whitespace trimmed
  expect(m.prepare).not.toHaveBeenCalled();
});

it.todo("repair names the broken field and limit (message_too_long:2600>2000, id_not_uuid, too_many_changes:13>12)");
it.todo("planning failure records the broken field and lengths as codes, never the message text");
it.todo("a long analytical answer within the agreed limit (or as presentation prose blocks) is shown whole, never truncated");
it.todo("a long answer that proposes a change still goes through prepare and confirmation unchanged");
