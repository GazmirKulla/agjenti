import { beforeEach, describe, expect, it, vi } from "vitest";

const m = vi.hoisted(() => ({ model: vi.fn(), prepare: vi.fn(), track: vi.fn() }));
vi.mock("@/lib/actions/operations/service", () => ({ prepareOperation: m.prepare, executeOperation: vi.fn() }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/tracking/events", async importOriginal => ({ ...await importOriginal<typeof import("@/lib/tracking/events")>(), recordCapabilityEvents: m.track }));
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
import { PROPOSAL_LIMITS, proposalModelSchema, readProposal, type ContractIssue } from "./model";
import { APPENDIX_MAX, REPLY_SUMMARY_MAX, REPLY_TEXT_MAX, blockCaption, blockReply, type TableBlock } from "./blocks";
import { formatOwnerReply, shownSummary } from "./format-reply";
import { modelHistory } from "./persistence-model";
import { newReaderTurn } from "./readers";
import { turnTiming } from "./turn-timing";
import { AssistantError } from "./assistant-error";

const access = { businessId: "business", userId: "owner", modules: ["products"], catalogSource: "internal" };
const context = { page: "products", entryPoint: "contextual" as const, searchQuery: "", filters: { status: "all" } };
const inputOf = (call: number) => JSON.parse(m.model.mock.calls[call][0].input);
const answer = (proposal: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify(proposal), usage: { input_tokens: 100, output_tokens: 50 } });
const planning = () => m.track.mock.calls.flatMap(([events]) => events as { capability: string; point: string; reason?: string; ref?: string }[]).filter(e => e.capability === "assistant.planning");
let logged: string[] = [];
beforeEach(() => {
  vi.clearAllMocks(); process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.track.mockResolvedValue(undefined);
  logged = [];
  vi.spyOn(console, "info").mockImplementation((...args: unknown[]) => { logged.push(args.map(String).join(" ")); });
});

/**
 * The proposal's response contract (docs/research/business-assistant-response-contract-implementation.md). One set of
 * limits (PROPOSAL_LIMITS) is stated to the model by the schema and checked by the server; a refusal names the broken
 * limit to the model as codes and numbers, and a planning failure is recorded the same way, never with the text.
 */
const INVALID = "Përgjigjja e asistentit nuk është e vlefshme.";
const clarify = (fields: Record<string, unknown>) => ({ planRelation: null, automation: null, choices: [], action: "clarify", id: null, message: "ok", changes: [], ...fields });
const refusal = (proposal: unknown) => { try { readProposal(proposal); } catch (e) { return { text: (e as AssistantError).message, issues: (e as AssistantError).contract }; } return null; };
// Synthetic Albanian text (multilingual: ë, ç), a seven-day plan with evidence, priority and a metric per day.
const day = (d: number) => `Dita ${d}: veprim konkret për çdo kategori, evidenca (analitika: njësitë e shitura), prioriteti i lartë, matja: porositë e ditës kundrejt mesatares.`;
const plan = (length: number) => Array.from({ length: 7 }, (_, d) => day(d + 1)).join("\n").padEnd(length, " Evidenca dhe matja.");

describe("limits: one definition, stated to the model and checked by the server", () => {
  it("the bound is the longest summary blockReply keeps whole: 12,000 minus the largest appendix", () => {
    expect(PROPOSAL_LIMITS.message).toBe(REPLY_SUMMARY_MAX);
    expect(REPLY_SUMMARY_MAX).toBe(REPLY_TEXT_MAX - APPENDIX_MAX);
    expect(REPLY_SUMMARY_MAX).toBe(3998);
  });

  it.each([[2000, null], [2001, null], [3998, null], [3999, { code: "message_too_long", field: "message", actual: 3999, limit: 3998 }]])("a message of %i characters", (length, issue) => {
    const read = refusal(clarify({ message: "ë".repeat(length as number) }));
    expect(read).toEqual(issue ? { text: INVALID, issues: [issue] } : null);
  });

  it("refuses a non-UUID id, too many changes, too many or too long choices, each with its code and the owner's text unchanged", () => {
    expect(refusal(clarify({ id: "plani-7-ditor" }))).toEqual({ text: INVALID, issues: [{ code: "id_not_uuid", field: "id" }] });
    expect(refusal(clarify({ action: "search", changes: Array.from({ length: 13 }, () => ({ field: "kind", value: "analytics" })) })))
      .toEqual({ text: INVALID, issues: [{ code: "too_many_changes", field: "changes", actual: 13, limit: 12 }] });
    expect(refusal(clarify({ choices: ["a", "b", "c", "d", "e"] }))).toEqual({ text: "Zgjedhje të pavlefshme.", issues: [{ code: "too_many_choices", field: "choices", actual: 5, limit: 4 }] });
    expect(refusal(clarify({ choices: ["a", "x".repeat(161)] }))).toEqual({ text: "Zgjedhje të pavlefshme.", issues: [{ code: "choice_too_long", field: "choices.1", actual: 161, limit: 160 }] });
    expect(refusal(clarify({ choices: ["  "] }))).toEqual({ text: "Zgjedhje të pavlefshme.", issues: [{ code: "choice_empty", field: "choices.0" }] });
    // Every broken field of a stage is named at once, so one repair can fix them all.
    expect(refusal(clarify({ id: "x", message: "a".repeat(4000) }))?.issues?.map(i => i.code)).toEqual(["message_too_long", "id_not_uuid"]);
  });

  it("names a change's field and value limit without its content", () => {
    expect(refusal({ action: "knowledge_create", id: null, message: "ok", changes: [{ field: "title", value: "T" }, { field: "body", value: "b".repeat(8001) }] }))
      .toEqual({ text: "Asistenti propozoi një fushë të pavlefshme.", issues: [{ code: "value_too_long", field: "changes.1.value", actual: 8001, limit: 8000 }] });
    expect(refusal({ action: "knowledge_create", id: null, message: "ok", changes: [{ field: "price", value: "1" }] })?.issues)
      .toEqual([{ code: "field_not_allowed", field: "changes.0.field" }]);
  });

  it("the model's strict schema states the same limits the server checks, and nothing else changed", () => {
    const { properties } = proposalModelSchema(["clarify", "search"], false) as { properties: Record<string, Record<string, unknown>> };
    expect(properties.message).toEqual({ type: "string", maxLength: PROPOSAL_LIMITS.message });
    expect(properties.changes).toMatchObject({ type: "array", maxItems: PROPOSAL_LIMITS.changes });
    expect(properties.choices).toEqual({ type: "array", items: { type: "string", maxLength: PROPOSAL_LIMITS.choice }, maxItems: PROPOSAL_LIMITS.choices });
    // A real UUID cannot be stated safely in strict mode next to null: it stays a server check, named in the repair.
    expect(properties.id).toEqual({ type: ["string", "null"] });
    // At each stated limit the server accepts, one past it refuses: the schema and the validator agree.
    const at = (n: number) => clarify({ message: "a".repeat(n), choices: Array.from({ length: Math.min(n, 4) }, () => "c".repeat(PROPOSAL_LIMITS.choice)) });
    expect(refusal(at(properties.message.maxLength as number))).toBeNull();
    expect(refusal(at((properties.message.maxLength as number) + 1))).not.toBeNull();
    expect(refusal(clarify({ choices: Array.from({ length: properties.choices.maxItems as number }, () => "c") }))).toBeNull();
    expect(refusal(clarify({ action: "search", changes: Array.from({ length: properties.changes.maxItems as number }, (_, i) => ({ field: `f${i}`, value: "v" })) }))?.issues?.map(i => i.code)).not.toContain("too_many_changes");
  });
});

describe("repair: the model is told which limit it broke, within the same budget", () => {
  it("a seven-day plan of 2,600 characters is answered on the first call, whole", async () => {
    m.model.mockResolvedValueOnce(answer(clarify({ message: plan(2600) })));
    const result = await planRequest(access, "Më përgatit një plan konkret për shtatë ditët e ardhshme.", [], context);
    expect(m.model).toHaveBeenCalledTimes(1);
    expect(result.message).toBe(plan(2600).trim());
    expect(m.prepare).not.toHaveBeenCalled();
    expect(planning()).toEqual([expect.objectContaining({ point: "answered" })]);
  });

  it("a plan over the bound is repaired once with the exact limit, then answered", async () => {
    m.model.mockResolvedValueOnce(answer(clarify({ message: plan(4500) }))).mockResolvedValueOnce(answer(clarify({ message: plan(3900) })));
    const result = await planRequest(access, "Më përgatit një plan konkret për shtatë ditët e ardhshme.", [], context);
    expect(m.model).toHaveBeenCalledTimes(2);
    const repair = inputOf(1).data.proposalRepair;
    expect(repair.diagnostic).toBe("invalid_proposal: message_too_long (message: 4500 > 3998)");
    expect(repair.instruction).toContain("at most 3998 characters (it had 4500)");
    // Codes and numbers only: no request, plan or customer text in the diagnostic or the instruction.
    expect(`${repair.diagnostic} ${repair.instruction}`).not.toMatch(/Dita|plan konkret|Evidenca/);
    expect(result.message).toBe(plan(3900).trim());
    expect(planning()).toEqual([expect.objectContaining({ point: "answered" })]);
  });

  it("a plan that stays over the bound exhausts the same budget (3 calls), reaches the owner as the generic text and records why", async () => {
    const timing = turnTiming();
    m.model.mockResolvedValue(answer(clarify({ message: plan(4500) })));
    await expect(planRequest({ ...access, session: { timing } } as typeof access, "Më përgatit një plan konkret për shtatë ditët e ardhshme.", [], context)).rejects.toThrow(INVALID);
    expect(m.model).toHaveBeenCalledTimes(3);
    expect(m.prepare).not.toHaveBeenCalled();
    expect(inputOf(2).data.proposalRepair.diagnostic).toBe("invalid_proposal: message_too_long (message: 4500 > 3998)");
    // Failure telemetry: the field, the limit and the actual length as a code; the calls and repairs it took.
    expect(planning()).toEqual([expect.objectContaining({ point: "gave_up", reason: "invalid_proposal:message_too_long:message:4500:3998", ref: "reads:0:calls:3:repairs:2" })]);
    const line = logged.find(l => l.startsWith("[assistant.planning]"))!;
    expect(JSON.parse(line.slice("[assistant.planning] ".length))).toMatchObject({ answered: null, failure: "invalid_proposal:message_too_long:message:4500:3998",
      issues: [{ code: "message_too_long", field: "message", actual: 4500, limit: 3998 }], modelStarted: 3, modelCalls: 3, repairs: { proposal: 2, workflow: 0 }, tokens: { input: 300, output: 150 } });
    expect(line).not.toMatch(/Dita|Evidenca|shtatë/);
    // Existing timing: three planner calls started and completed, two repairs, usage counted once per response.
    expect(timing.summary({ mode: "json", status: 422 }).planner).toEqual({ started: 3, completed: 3, usageUnknown: 0, repairs: 2, tokens: { input: 300, output: 150, cached: 0, reasoning: 0 } });
  });

  it("a non-UUID id is repaired with its code and an instruction, never the value", async () => {
    m.model.mockResolvedValueOnce(answer(clarify({ id: "plani-7-ditor" }))).mockResolvedValueOnce(answer(clarify({ message: "Gati." })));
    await planRequest(access, "Plani?", [], context);
    expect(inputOf(1).data.proposalRepair).toMatchObject({ diagnostic: "invalid_proposal: id_not_uuid (id)", instruction: expect.stringContaining("UUID of a record from data, or null") });
    expect(inputOf(1).data.proposalRepair.diagnostic).not.toContain("plani-7-ditor");
  });

  it("a model call that throws is recorded as gave_up with its code, and counted as started but not completed", async () => {
    const timing = turnTiming();
    m.model.mockRejectedValue(new Error("synthetic timeout"));
    await expect(planRequest({ ...access, session: { timing } } as typeof access, "Plani?", [], context)).rejects.toThrow("Kërkesa nuk u analizua");
    expect(planning()).toEqual([expect.objectContaining({ point: "gave_up", reason: "model_call_failed" })]);
    expect(timing.summary({ mode: "json", status: 422 }).planner).toMatchObject({ started: 1, completed: 0, usageUnknown: 1 });
  });
});

describe("shown text: citations, presentation, storage, recovery", () => {
  const turn = () => {
    const t = newReaderTurn();
    t.quotes.set("q1", { text: "k".repeat(200) });
    return t;
  };
  it("a quote marker counts as the customer's words it shows; a message within the bound that would be shown longer is refused", async () => {
    const message = `${"a".repeat(3900)} [q1]`;
    expect(message.length).toBeLessThanOrEqual(3998);
    expect(shownSummary(message, turn()).length).toBe(3900 + 1 + 202);
    // Cite markers never lengthen the text: an unknown one is removed.
    expect(shownSummary(`${"a".repeat(3990)} [c1]`, newReaderTurn())).toBe("a".repeat(3990));
  });

  it("a 3,998-character answer beside the largest text appendix is stored whole, and the UI caption recovers it exactly", () => {
    const summary = "ë".repeat(3998);
    const table: TableBlock = { type: "table", version: 1, title: "Shitjet", total: 60, partial: false, columns: [{ key: "p", label: "Produkti" }],
      rows: Array.from({ length: 60 }, (_, i) => ({ cells: { p: `${i} ${"ç".repeat(290)}` } })) };
    const reply = formatOwnerReply(summary, [table], "business");
    expect(reply.blocks).toHaveLength(1);
    expect(reply.message.length).toBe(REPLY_TEXT_MAX); // the appendix is at its largest (8,002)
    expect(reply.message.startsWith(summary)).toBe(true);
    expect(blockCaption(reply.message, reply.blocks!)).toBe(summary); // what the panel shows as the answer
    // One character more would be cut silently by blockReply: the bound is exact.
    expect(blockReply(summary + "x", [table], "business").message.startsWith(summary + "x")).toBe(false);
    // Recovery and history read the stored text back whole (≤ 12,000).
    expect(modelHistory([{ role: "assistant", kind: "message", content: reply.message } as never])[0].content).toBe(reply.message);
  });

  it("a 3,998-character Markdown answer with a table is stored with its rich text, whole", () => {
    const rows = Array.from({ length: 40 }, (_, i) => `| Dita ${i} | ${"ë".repeat(60)} |`).join("\n");
    const message = `**Plani**\n\n| Dita | Veprimi |\n|---|---|\n${rows}`.slice(0, 3998);
    const shown = shownSummary(message, newReaderTurn());
    expect(shown.length).toBeLessThanOrEqual(3998);
    const reply = formatOwnerReply(message, [], "business");
    expect(reply.message).toBe(shown);
    expect(reply.blocks?.[0]?.type).toBe("rich_text");
  });
});

describe("safety: a long answer that proposes a change still goes through prepare and confirmation", () => {
  it("prepares, returns a confirmation ticket and its preview, executes nothing, and keeps the message whole", async () => {
    const message = plan(3998);
    m.prepare.mockResolvedValue({ version: 1, key: "product.archive", requestId: "r", input: { ids: ["00000000-0000-4000-8000-000000000001"] }, snapshot: { rows: [] },
      preview: { title: "Arkivo produktin", subject: "A", fields: [] } });
    m.model.mockResolvedValueOnce(answer({ planRelation: null, automation: null, choices: [], action: "operation", id: null, message,
      changes: [{ field: "key", value: "product.archive" }, { field: "input", value: JSON.stringify({ ids: ["00000000-0000-4000-8000-000000000001"] }) }] }));
    const result = await planRequest(access, "Arkivo produktin A dhe më jep planin.", [], context);
    expect(m.prepare).toHaveBeenCalledTimes(1);
    expect(result).toMatchObject({ token: expect.any(String), preview: { title: "Arkivo produktin" } });
    expect(result.message).toBe(message);
    expect(result.saved).toBeFalsy();
  });
});

describe("contract issue shape", () => {
  it("carries codes and numbers only", () => {
    const issues = refusal(clarify({ message: "sekret ".repeat(600) }))!.issues as ContractIssue[];
    expect(JSON.stringify(issues)).not.toContain("sekret");
  });
});

describe("search repairs keep their own guidance, owner text and codes (review P2-1)", () => {
  const search = (changes: { field: string; value: string }[]) => clarify({ action: "search", changes });
  const SEARCH_GUIDE = "Searches use action search with changes kind, query, filters, group_by, sort, offset";

  it("a search with an argument outside the operational fields is repaired as invalid_search, with the search guidance", async () => {
    m.model.mockResolvedValueOnce(answer(search([{ field: "kind", value: "product" }, { field: "bogus", value: "x" }]))).mockResolvedValueOnce(answer(clarify({ message: "Gati." })));
    const result = await planRequest(access, "Sa produkte kam?", [], context);
    expect(inputOf(1).data.proposalRepair).toMatchObject({ diagnostic: "invalid_search", instruction: expect.stringContaining(SEARCH_GUIDE) });
    expect(result.message).toBe("Gati.");
  });

  it("an exhausted search repair reaches the owner as the search text and records invalid_search", async () => {
    m.model.mockResolvedValue(answer(search([{ field: "kind", value: "product" }, { field: "bogus", value: "x" }])));
    await expect(planRequest(access, "Sa produkte kam?", [], context)).rejects.toThrow("Kërkimi nuk u formulua saktë. Provo ta shprehësh ndryshe.");
    expect(m.model).toHaveBeenCalledTimes(3);
    expect([inputOf(1), inputOf(2)].map(i => i.data.proposalRepair.diagnostic)).toEqual(["invalid_search", "invalid_search"]);
    expect(planning()).toEqual([expect.objectContaining({ point: "gave_up", reason: "invalid_search", ref: "reads:0:calls:3:repairs:2" })]);
  });

  it("a reader search with an argument outside its contract keeps the reader's own diagnostic and owner text", async () => {
    m.model.mockResolvedValue(answer(search([{ field: "kind", value: "product_detail" }, { field: "query", value: "x" }])));
    await expect(planRequest(access, "Më trego produktin A.", [], context)).rejects.toThrow("Këtë nuk mund ta llogaris me të dhënat që lexoj tani");
    const repair = inputOf(1).data.proposalRepair;
    expect(repair.diagnostic).toMatch(/^unsupported_search: /);
    expect(repair.instruction).toContain("The server cannot run this search as asked");
    expect(planning()).toEqual([expect.objectContaining({ point: "gave_up", reason: "unsupported_search" })]);
    expect(m.track.mock.calls.flat(2)).toContainEqual(expect.objectContaining({ capability: "assistant.reader", point: "invalid" }));
  });

  it("a search that breaks a limit of the proposal itself still gets the precise contract repair", async () => {
    m.model.mockResolvedValueOnce(answer(search(Array.from({ length: 13 }, (_, i) => ({ field: i ? `f${i}` : "kind", value: "product" })))))
      .mockResolvedValueOnce(answer(clarify({ message: "Gati." })));
    await planRequest(access, "Sa produkte kam?", [], context);
    expect(inputOf(1).data.proposalRepair).toMatchObject({ diagnostic: "invalid_proposal: too_many_changes (changes: 13 > 12)", instruction: expect.stringContaining("at most 12 entries (it had 13)") });
  });
});

describe("repair guidance never steers a long answer into composed prose (review P1-1)", () => {
  it("message_too_long asks for a shorter message only", async () => {
    m.model.mockResolvedValueOnce(answer(clarify({ message: plan(4500) }))).mockResolvedValueOnce(answer(clarify({ message: "Gati." })));
    await planRequest(access, "Më përgatit një plan konkret për shtatë ditët e ardhshme.", [], context);
    const { instruction } = inputOf(1).data.proposalRepair;
    expect(instruction).toContain("at most 3998 characters");
    // Narrative prose is stored without this bound (implementation report §3): the repair must not suggest it.
    expect(instruction).not.toMatch(/presentation|prose|component/i);
  });
});
