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
import { blockCaption } from "./blocks";

const access = { businessId: "business", userId: "owner", modules: ["products"], catalogSource: "internal" };
const context = { page: "products", entryPoint: "contextual" as const, searchQuery: "", filters: { status: "all" } };
const reply = (proposal: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", ...proposal }) });
const inputOf = (call: number) => JSON.parse(m.model.mock.calls[call][0].input);
const wrappedSearch = { action: "operation", changes: [{ field: "key", value: "search" }, { field: "input", value: "{\"kind\":\"product\"}" }] };
const search = { action: "search", changes: [{ field: "kind", value: "product" }, { field: "filters", value: JSON.stringify([{ field: "faqe", op: "gt", value: 60 }]) }] };

beforeEach(() => { vi.clearAllMocks(); process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key"; });

it("returns a contract-breaking proposal to the model, then answers from the server's query", async () => {
  m.model.mockResolvedValueOnce(reply(wrappedSearch))
    .mockResolvedValueOnce(reply(search))
    .mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "1 produkt ka më shumë se 60 faqe." }));
  const result = await planRequest(access, "sa produkte kanë më shumë se 60 faqe?", [], context);
  expect(m.prepare).not.toHaveBeenCalled();
  expect(inputOf(1).data.proposalRepair).toMatchObject({ diagnostic: "unregistered_operation" });
  expect(inputOf(2).data.searchResult).toMatchObject({ mode: "filter", display: "table", matchedCount: 1, rows: [expect.objectContaining({ name: "A" })] });
  expect(result.blocks).toMatchObject([{ type: "table", total: 1, rows: [{ cells: { name: "A", f_0: "120" } }] }]);
  expect(blockCaption(result.message, result.blocks!)).toBe("1 produkt ka më shumë se 60 faqe.");
});

it("lets the model correct a malformed search", async () => {
  m.model.mockResolvedValueOnce(reply({ action: "search", changes: [{ field: "made_up", value: "x" }] }))
    .mockResolvedValueOnce(reply(search))
    .mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "ok" }));
  await planRequest(access, "sa produkte kanë më shumë se 60 faqe?", [], context);
  expect(inputOf(1).data.proposalRepair).toMatchObject({ diagnostic: "invalid_search" });
});

it("stops after two corrections without preparing any action", async () => {
  m.model.mockResolvedValue(reply(wrappedSearch));
  await expect(planRequest(access, "sa produkte kanë më shumë se 60 faqe?", [], context)).rejects.toThrow("nuk mbështetet");
  expect(m.model).toHaveBeenCalledTimes(3);
  expect(m.prepare).not.toHaveBeenCalled();
});

it("does not run the same search twice and points the model at the result it already has", async () => {
  m.model.mockResolvedValueOnce(reply(search))
    .mockResolvedValueOnce(reply(search))
    .mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "A" }));
  const result = await planRequest(access, "cili produkt ka më shumë faqe?", [], context);
  expect(inputOf(1).data.searchResult).toMatchObject({ mode: "filter", note: expect.any(String) });
  expect(inputOf(2).data.proposalRepair).toMatchObject({ diagnostic: "repeated_search" });
  expect(blockCaption(result.message, result.blocks!)).toBe("A");
});

it("returns an operation with fields outside its contract to the model instead of failing the request", async () => {
  m.model.mockResolvedValueOnce(reply({ action: "operation", changes: [{ field: "kind", value: "product" }, { field: "sort", value: "{}" }] }))
    .mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "ok" }));
  const result = await planRequest(access, "cili produkt është më i shtrenjtë?", [], context);
  expect(inputOf(1).data.proposalRepair.diagnostic).toMatch(/^invalid_proposal: /);
  expect(result.message).toBe("ok");
});

it("formats the owner's answer alongside verified search rows without changing the proposal choices", async () => {
  m.model.mockResolvedValueOnce(reply(search)).mockResolvedValueOnce(reply({
    action: "clarify", changes: [], message: "U gjet **1 produkt**.", choices: ["Shiko produktin", "Mbyll"],
  }));
  const result = await planRequest(access, "sa produkte kanë më shumë se 60 faqe?", [], context);
  expect(result.blocks?.map(block => block.type)).toEqual(["rich_text", "table"]);
  expect(blockCaption(result.message, result.blocks!)).toBe("U gjet 1 produkt.");
  expect(result.choices).toEqual(["Shiko produktin", "Mbyll"]);
  expect(m.prepare).not.toHaveBeenCalled();
});

const searchOver = (pages: number) => ({ action: "search", changes: [{ field: "kind", value: "product" }, { field: "filters", value: JSON.stringify([{ field: "faqe", op: "gt", value: pages }]) }] });
const actionsOf = (call: number) => m.model.mock.calls[call][0].text.format.schema.properties.action.enum as string[];

it("keeps every search of the request for the model, so a later search does not erase what an earlier one found", async () => {
  m.model.mockResolvedValueOnce(reply(searchOver(60))).mockResolvedValueOnce(reply(searchOver(100)))
    .mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "A ka 120 faqe." }));
  await planRequest(access, "cilat produkte kanë më shumë se 60 faqe, dhe më shumë se 100?", [], context);
  const third = inputOf(2).data;
  expect(third.searchResult).toMatchObject({ matchedCount: 1, note: expect.any(String) });
  expect(third.earlierSearchResults).toEqual([expect.objectContaining({ matchedCount: 1, rows: [expect.objectContaining({ name: "A" })] })]);
  expect(third.earlierSearchResults[0]).not.toHaveProperty("note");
});

it("does not run a search again later in the same request, even after a different one", async () => {
  m.model.mockResolvedValueOnce(reply(searchOver(60))).mockResolvedValueOnce(reply(searchOver(100))).mockResolvedValueOnce(reply(searchOver(60)))
    .mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "ok" }));
  await planRequest(access, "sa produkte kanë më shumë se 60 faqe?", [], context);
  expect(inputOf(3).data.proposalRepair).toMatchObject({ diagnostic: "repeated_search" });
});

it("runs at most three searches, then asks the model to answer from them", async () => {
  m.model.mockResolvedValueOnce(reply(searchOver(10))).mockResolvedValueOnce(reply(searchOver(60))).mockResolvedValueOnce(reply(searchOver(100)))
    .mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "ok" }));
  const result = await planRequest(access, "sa produkte kanë më shumë se 10, 60 dhe 100 faqe?", [], context);
  expect(actionsOf(2)).toContain("search");
  expect(actionsOf(3)).not.toContain("search");
  expect(inputOf(3).data.searchLimit).toEqual(expect.any(String));
  expect(inputOf(3).data.earlierSearchResults).toHaveLength(2);
  expect(blockCaption(result.message, result.blocks!)).toBe("ok");
});
