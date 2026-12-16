import { createHash } from "node:crypto";
import { beforeEach, expect, it, vi } from "vitest";
/**
 * Pins planRequest's paths the other tests do not reach. For each scenario: what the model was sent on every attempt
 * (a hash of the whole input without the clock, plus the parts that decide the loop: the context's keys, the repairs,
 * the search result, the workflow) and the final result or error. Model answers are test data, never runtime logic.
 * Written before planRequest was split into named steps; the snapshot must not change when its structure does.
 */
type Row = Record<string, unknown>;
const m = vi.hoisted(() => ({
  model: vi.fn(), tables: {} as Record<string, Row[]>, failing: new Set<string>(), review: vi.fn(), ticket: null as unknown,
  loadPlan: vi.fn(), renewPlan: vi.fn(), preparePlan: vi.fn(), executePlan: vi.fn(), operationPlan: vi.fn(), prepareOperation: vi.fn(), workflow: vi.fn(),
}));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/settings/store", () => ({ settingsContext: async () => ({ stock: { deduct: false } }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const filters: [string, unknown][] = [];
  const result = () => m.failing.has(table) ? { data: null, count: null, error: { message: "down" } } : (() => {
    const data = (m.tables[table] ?? []).filter(row => filters.every(([key, value]) => row[key] === value));
    return { data, count: data.length, error: null };
  })();
  const q = { select: () => q, eq: (key: string, value: unknown) => { filters.push([key, value]); return q; }, gte: () => q, order: () => q, limit: () => q, ilike: () => q, in: () => q,
    returns: () => q, maybeSingle: async () => { const r = result(); return { data: r.data?.[0] ?? null, error: r.error }; },
    then: (ok: (r: unknown) => unknown) => Promise.resolve(result()).then(ok) };
  return q;
} }) }));
vi.mock("./configuration-review", async original => ({ ...await original<typeof import("./configuration-review")>(), reviewConfigurationRequest: m.review }));
vi.mock("./ticket", async original => ({ ...await original<typeof import("./ticket")>(), openTicket: () => m.ticket }));
vi.mock("./workflow-service", async original => ({ ...await original<typeof import("./workflow-service")>(), loadAssistantWorkflow: m.workflow }));
vi.mock("./product-fields", async original => ({ ...await original<typeof import("./product-fields")>(),
  loadProductSetup: async () => { throw Error("unavailable"); },
  describeProducts: async (_b: string, _setup: unknown, rows: Row[]) => ({ schema: { fields: [] }, variants: [], rows: rows.map(row => ({ id: row.id, name: row.name })), cut: false }) }));
vi.mock("@/lib/actions/operations/plans", async original => ({ ...await original<typeof import("@/lib/actions/operations/plans")>(),
  loadConfigurationPlan: m.loadPlan, renewConfigurationPlan: m.renewPlan, prepareConfigurationPlan: m.preparePlan, executeConfigurationPlan: m.executePlan,
  prepareOperationPlan: m.operationPlan }));
vi.mock("@/lib/actions/operations/service", async original => ({ ...await original<typeof import("@/lib/actions/operations/service")>(), prepareOperation: m.prepareOperation }));
import { planRequest } from "./service";
import { ConfigurationClarification } from "./configuration-review";

const knowledge = "33333333-3333-4333-8333-333333333333", product = "11111111-1111-4111-8111-111111111111", other = "22222222-2222-4222-8222-222222222222";
const access = { businessId: "business", userId: "owner", modules: ["knowledge", "products", "workflows"], catalogSource: "internal" as const };
const answer = (action: string, changes: { field: string; value: string }[] = [], extra: Row = {}) =>
  ({ status: "completed", output_text: JSON.stringify({ action, id: null, message: "Në rregull.", planRelation: null, choices: [], automation: null, changes, ...extra }) });
const graph = { version: 2, name: "Procesi", nodes: [], edges: [], flows: [] };
const card = (revision: number) => ({ workspace: { revision, publishedVersionId: null, graph }, title: "Procesi" });
const plan = (authored: boolean) => ({ id: "plan-1", fingerprint: "f", steps: [{ definition: authored ? { key: "knowledge.save", input: { title: "Pagesa", body: "Me transfertë." } } : { key: "agent.behavior", input: { voice: false } },
  authority: { request: "Kërkesa e parë", expires: 4_102_444_800_000 } }] });

beforeEach(() => {
  vi.clearAllMocks();
  m.model.mockReset().mockResolvedValue(answer("clarify")); m.review.mockReset(); m.loadPlan.mockReset();
  vi.stubEnv("OPENAI_API_KEY", "synthetic-key");
  process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.failing = new Set(); m.ticket = null;
  m.tables = {
    knowledge_entries: [{ id: knowledge, business_id: "business", title: "Orari", body: "9–17", is_active: true, intent_key: null, updated_at: "2026-11-24T09:00:00Z" }],
    products: [{ id: product, business_id: "business", name: "Bluza", updated_at: "2026-11-24T09:00:00Z" }, { id: other, business_id: "business", name: "Kapele", updated_at: "2026-11-24T09:00:00Z" }],
  };
  m.review.mockResolvedValue({ steps: [], question: "", remainingQuestion: "" });
  m.loadPlan.mockResolvedValue(plan(false));
  m.renewPlan.mockResolvedValue(undefined);
  m.preparePlan.mockImplementation(async (_b: string, _u: string, steps: unknown) => ({ ...plan(false), steps: [{ definition: (steps as Row[])[0], authority: { request: "x", expires: 4_102_444_800_000 } }] }));
  m.executePlan.mockResolvedValue({ message: "U zbatua.", state: "completed" });
  m.prepareOperation.mockImplementation(async (_b: string, _u: string, key: string, input: Row) => ({ version: 1, key, input, snapshot: {}, requestId: "request-1", preview: { title: "Veprimi", subject: "Studio", fields: [] } }));
  m.workflow.mockResolvedValue(card(4));
  m.operationPlan.mockImplementation(async (_b: string, _u: string, raw: unknown) => ({ id: "plan-2", steps: raw, preview: { title: "Plani", subject: "Studio", fields: [] } }));
});

type Call = { data: Row; attemptsRemaining: number; uiContext?: Row; history: unknown[]; request: string; materials: unknown[]; now?: unknown };
function sent() {
  return m.model.mock.calls.filter(([request]) => request.text?.format?.name === "business_action").map(([request]) => {
    const input = JSON.parse(request.input) as Call;
    delete input.now;
    const data = input.data;
    const workflow = data.workflow as { pendingDraft?: boolean; workspace?: { revision: number } } | undefined;
    return {
      hash: createHash("sha256").update(JSON.stringify(input)).digest("hex").slice(0, 16),
      attemptsRemaining: input.attemptsRemaining, keys: Object.keys(data).sort(),
      productRows: (data.product as { rows: Row[] } | undefined)?.rows.map(row => row.id),
      repairs: { proposal: data.proposalRepair, workflow: data.workflowRepair, configuration: data.configurationRepair },
      search: data.searchResult, workflow: workflow && { revision: workflow.workspace?.revision, pendingDraft: workflow.pendingDraft ?? false },
      selected: input.uiContext?.selectedEntity,
    };
  });
}
const masked = (value: unknown) => JSON.parse(JSON.stringify(value ?? null, (key, v) => key === "token" && typeof v === "string" ? "<sealed>" : v));
async function run(answers: unknown[], options: { text?: string; context?: Row; pending?: string; recovered?: unknown; modules?: string[] } = {}) {
  for (const reply of answers) m.model.mockResolvedValueOnce(reply);
  let result: unknown;
  try { result = await planRequest({ ...access, modules: options.modules ?? access.modules }, options.text ?? "Kërkesa e pronarit", [], options.context as never, options.pending, [], undefined, options.recovered as never); }
  catch (error) { result = { error: (error as Error).message }; }
  return { result: masked(result), sent: sent() };
}

const steps = (value: unknown) => [{ field: "steps", value: JSON.stringify(value) }];
const operation = (key: string, input: unknown) => [{ field: "key", value: key }, { field: "input", value: JSON.stringify(input) }];
const scenarios: [string, () => Promise<unknown>][] = [
  ["the model's answer did not complete", () => run([{ status: "incomplete", output_text: "" }])],
  ["the model's answer is not JSON", () => run([{ status: "completed", output_text: "{not json" }])],
  ["a context read fails", async () => { m.failing.add("knowledge_entries"); return run([answer("clarify")]); }],
  ["configuration_resume runs the renewed plan", () => run([answer("configuration_resume", [{ field: "plan_id", value: "plan-1" }])])],
  ["configuration_resume without a plan", () => run([answer("configuration_resume")])],
  ["configuration_resume with authored content asks for review", async () => { m.loadPlan.mockResolvedValue(plan(true)); return run([answer("configuration_resume", [{ field: "plan_id", value: "plan-1" }])]); }],
  ["configuration_resume the review asks a question", async () => { m.review.mockRejectedValueOnce(new ConfigurationClarification("Cilën njohuri?")); return run([answer("configuration_resume", [{ field: "plan_id", value: "plan-1" }])]); }],
  ["configuration_apply without steps", () => run([answer("configuration_apply")])],
  ["configuration_apply repaired once, then valid", () => run([answer("configuration_apply", [{ field: "steps", value: "[{\"key\":\"x\"}]" }]), answer("configuration_apply", steps([{ key: "agent.behavior", input: { voice: false } }]))])],
  ["configuration_apply invalid on every attempt", () => run(Array.from({ length: 5 }, () => answer("configuration_apply", [{ field: "steps", value: "[]" }])))],
  ["configuration_apply with authored content asks for review", () => run([answer("configuration_apply", steps([{ key: "knowledge.save", input: { title: "Pagesa", body: "Me transfertë." } }]))])],
  ["configuration_apply sets the request on a workflow step", () => run([answer("configuration_apply", steps([{ key: "workflow.configure", input: { mode: "publish" } }]))], { text: "Publiko procesin" })],
  ["configuration_apply the review asks a question", async () => { m.review.mockRejectedValueOnce(new ConfigurationClarification("Cili titull?")); return run([answer("configuration_apply", steps([{ key: "agent.behavior", input: { voice: false } }]))]); }],
  ["several selected products lead the product rows", () => run([answer("clarify")], { context: { page: "products", entryPoint: "contextual", selectedEntityIds: [other, product] } })],
  ["several selected products refuse a single-item change", () => run([answer("knowledge_update", [{ field: "title", value: "x" }], { id: knowledge })], { context: { page: "products", entryPoint: "contextual", selectedEntityIds: [other, product] } })],
  ["several selected products without the products module", () => run([answer("clarify")], { context: { page: "products", entryPoint: "contextual", selectedEntityIds: [other, product] }, modules: ["knowledge"] })],
  ["one selected product is described for the model", () => run([answer("clarify")], { context: { page: "products", entryPoint: "contextual", entityType: "product", entityId: other } })],
  ["an update finds its row", () => run([answer("knowledge_update", [{ field: "body", value: "8–18" }], { id: knowledge })])],
  ["an update does not find its row", () => run([answer("knowledge_update", [{ field: "body", value: "8–18" }], { id: other })])],
  ["removing the listed products on the catalog page", () => run([answer("operation", operation("product.remove", { scope: "listed" }))], { context: { page: "products", entryPoint: "contextual", searchQuery: "bluz", filters: { status: "active" } } })],
  ["removing the listed products elsewhere", () => run([answer("operation", operation("product.remove", { scope: "listed" }))], { context: { page: "knowledge", entryPoint: "contextual" } })],
  ["removing products without the products module", () => run([answer("operation", operation("product.remove", { scope: "ids", ids: [product] }))], { modules: ["knowledge"] })],
  ["an operation with authored content is reviewed first", async () => { m.review.mockRejectedValueOnce(new ConfigurationClarification("Çfarë teksti?")); return run([answer("operation", operation("knowledge.save", { title: "Pagesa", body: "Me transfertë." }))]); }],
  ["an operation plan with authored content is reviewed and prepared", () => run([answer("operation_plan", steps([{ key: "knowledge.save", input: { title: "Pagesa", body: "Me transfertë." } }]))])],
  ["an unregistered operation is repaired", () => run([answer("operation", operation("orders.delete", {})), answer("clarify")])],
  ["a pending ticket that is not a workflow", async () => { m.ticket = { action: "knowledge_update" }; return run([answer("clarify")], { pending: "token" }); }],
  ["a pending workflow whose revision changed", async () => { m.ticket = { action: "workflow_draft", before: { revision: 3 }, values: { graph } }; return run([answer("clarify")], { pending: "token" }); }],
  ["a pending workflow is shown as the draft", async () => { m.ticket = { action: "workflow_draft", before: { revision: 4 }, values: { graph: { ...graph, name: "Drafti" } } }; return run([answer("clarify")], { pending: "token" }); }],
  ["a selected flow that no longer exists", () => run([answer("clarify")], { context: { page: "workflows", entryPoint: "contextual", workflowSelection: { revision: 4, flowId: "missing", dirty: false } } })],
  ["a workflow change with unsaved editor changes", () => run([answer("workflow_draft", [], { automation: { requestedBehaviors: [], assumptions: [], clarificationQuestions: [] } })], { context: { page: "workflows", entryPoint: "contextual", workflowSelection: { revision: 4, dirty: true } } })],
  ["a workflow draft without its automation is repaired", () => run([answer("workflow_draft", [{ field: "operations", value: "[]" }]), answer("clarify")], { context: { page: "workflows", entryPoint: "contextual" } })],
  ["five searches use every attempt", () => run(["a", "b", "c", "d", "e"].map(query => answer("search", [{ field: "kind", value: "knowledge" }, { field: "query", value: query }])))],
];

it.each(scenarios)("%s", async (_name, scenario) => {
  expect(await scenario()).toMatchSnapshot();
});

it("only the selected product reaches the model in full; the others are catalog entries to find a product by", async () => {
  const details = { price_amount: 2200, currency: "ALL", price_mode: "from", image_url: "https://example.test/p.png", description: "Me personazhe." };
  m.tables.products = (m.tables.products as Row[]).map(row => ({ ...row, ...details, is_active: true }));
  await run([answer("clarify")], { context: { page: "products", entryPoint: "contextual", entityType: "product", entityId: other } });
  const input = JSON.parse(m.model.mock.calls[0][0].input) as Call;
  const rows = (input.data.product as { rows: Row[]; details: string }).rows;
  const listed = rows.find(row => row.id === product)!, chosen = rows.find(row => row.id === other)!;
  expect(listed).toEqual({ id: product, name: "Bluza", is_active: true });
  // The selected product goes through describeProducts (stubbed here to id and name), the full description the model reads.
  expect(chosen).toEqual({ id: other, name: "Kapele" });
  expect(m.model.mock.calls.length).toBe(1);
  expect((input.data.product as { details: string }).details).toBeTruthy();
});
