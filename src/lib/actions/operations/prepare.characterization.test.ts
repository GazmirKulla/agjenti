import { beforeEach, expect, it, vi } from "vitest";
/**
 * Pins prepareOperation's exact result for every operation and its refusals: the input kept, the snapshot, the preview
 * (title, subject, fields, notice) and every error's message and code. Collaborators in other modules are stubs that
 * echo what they were given, so the snapshot shows what this function passes on. Written before the function was
 * split into named steps; the snapshot must not change when its structure does.
 */
type Row = Record<string, unknown>;
const m = vi.hoisted(() => ({
  tables: {} as Record<string, Row[]>, failing: new Set<string>(), uuid: 0,
  actor: { business: { id: "b", name: "Studio", catalog_source: "internal", auto_reply: false } } as Record<string, unknown>,
  refusal: null as string | null, workflow: { token: "sealed", preview: { title: "Procesi", subject: "Studio", fields: [] } } as Record<string, unknown>,
  sources: { website: "https://studio.al", instagram: null, connectedInstagram: true } as Record<string, unknown>,
  gate: null as string | null, versions: [] as Row[], removal: vi.fn(), settings: vi.fn(), configuration: vi.fn(), check: { lines: [] as Row[] },
}));
vi.mock("node:crypto", async original => ({ ...await original<typeof import("node:crypto")>(), randomUUID: () => `00000000-0000-4000-8000-${String(++m.uuid).padStart(12, "0")}` }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const filters: [string, unknown][] = [];
  const result = () => m.failing.has(table) ? { data: null, error: { message: "down" } }
    : { data: (m.tables[table] ?? []).filter(row => filters.every(([key, value]) => row[key] === value)), error: null };
  const q = { select: () => q, eq: (key: string, value: unknown) => { filters.push([key, value]); return q; }, returns: () => q,
    maybeSingle: async () => { const r = result(); return { data: r.data?.[0] ?? null, error: r.error }; } };
  return q;
} }) }));
vi.mock("./access", () => ({ operationActor: async () => m.actor }));
vi.mock("@/lib/business-assistant/custom-process-policy", () => ({ customProcessRefusal: async () => m.refusal }));
vi.mock("@/lib/business-assistant/workflow-service", () => ({ prepareWorkflow: async (_access: unknown, request: unknown) => ({ ...m.workflow, request }), executeWorkflow: vi.fn() }));
vi.mock("@/lib/crypto/tokens", async original => ({ ...await original<typeof import("@/lib/crypto/tokens")>(), decryptSecret: (token: string) => JSON.stringify({ opened: token }) }));
vi.mock("@/lib/dashboard/modules/entitlements", () => ({ loadAllowedModules: async () => ["products", "workflows"] }));
vi.mock("@/lib/products/removal", () => ({ prepareProductRemoval: m.removal, executeProductRemoval: vi.fn() }));
vi.mock("@/lib/calendar/configuration", () => ({ prepareCalendarConfiguration: async (_b: string, input: Row) => ({ before: { timezone: "Europe/Tirane", confirmation_mode: "auto" }, values: input }), saveCalendarConfiguration: vi.fn() }));
vi.mock("@/lib/agents/communication-configuration", () => ({ prepareCommunicationConfiguration: async (_b: string, input: Row) => ({
  mode: input.mode, before: { id: "a1", name: "Agjenti", updated_at: "2026-11-24T08:00:00Z", is_active: input.id !== "active" ? false : true }, values: { instructions: "Fol shqip.", communication: { tone: "formal" } } }) }));
vi.mock("@/lib/agents/manage", () => ({ prepareManagedAgent: async (_b: string, input: Row) => ({ values: { name: input.name ?? "Shitësi", is_active: input.is_active === true }, before: { name: "Agjenti i vjetër" }, activeNames: input.is_active === true ? ["Agjenti"] : [] }), saveManagedAgent: vi.fn() }));
vi.mock("@/lib/agents/behavior", () => ({ loadAgentBehavior: async () => ({ voice: true, escalation: "handoff", missingKnowledge: "wait" }) }));
vi.mock("@/lib/knowledge/source-refresh", () => ({ businessSources: async () => m.sources, refreshBusinessSources: vi.fn() }));
vi.mock("@/lib/setup/status", () => ({ loadSetupStatus: async () => ({}) }));
vi.mock("@/lib/setup/model", async original => ({ ...await original<typeof import("@/lib/setup/model")>(), setupGateMessage: () => m.gate }));
vi.mock("@/lib/settings/operations", async original => ({ ...await original<typeof import("@/lib/settings/operations")>(), prepareSettingsOperation: m.settings }));
vi.mock("@/lib/knowledge/write-check", () => ({ checkKnowledgeWrites: async () => m.check, writeCheckNotice: (check: { lines: unknown[] }) => check.lines.length ? "U krahasua me njohuritë." : "" }));
vi.mock("@/lib/agent-configuration/service", async original => ({ ...await original<typeof import("@/lib/agent-configuration/service")>(),
  prepareConfiguration: m.configuration, listConfigurationVersions: async () => m.versions }));
import { prepareOperation } from "./service";
import { ConfigurationError } from "@/lib/agent-configuration/service";

const id = (n: number) => `${String(n).repeat(8)}-${String(n).repeat(4)}-4${String(n).repeat(3)}-8${String(n).repeat(3)}-${String(n).repeat(12)}`;
const product = id(1), archived = id(2), knowledge = id(3), service = id(4), memory = id(5), booking = id(6), conversation = id(7), question = id(8), missing = id(9);
const stamp = "2026-11-24T09:00:00Z";

beforeEach(() => {
  m.uuid = 0; m.failing = new Set(); m.refusal = null; m.gate = null; m.check = { lines: [] };
  m.actor = { business: { id: "b", name: "Studio", catalog_source: "internal", auto_reply: false } };
  m.workflow = { token: "sealed", preview: { title: "Procesi", subject: "Studio", fields: [] } };
  m.sources = { website: "https://studio.al", instagram: null, connectedInstagram: true };
  m.versions = [{ revision: 9, current: true, summary: "Tani" }, { revision: 8, current: false, summary: "Udhëzimet" }, { revision: 7, current: false, summary: null }];
  m.removal.mockReset().mockImplementation(async (_b: string, _u: string, input: Row) => ({
    rows: ((input.ids as string[] | undefined) ?? [product]).map(row => ({ id: row, operation: row === archived ? "archive" : "delete", updated_at: row === product ? stamp : "2026-01-01T00:00:00Z" })),
    preview: { title: "Hiq produktet", subject: "1 produkt", fields: [] } }));
  m.settings.mockReset().mockResolvedValue({ snapshot: { revision: 2 }, subject: "Cilësimet", lines: [{ label: "Stoku", before: "Jo", after: "Po" }] });
  m.configuration.mockReset().mockImplementation(async (_b: string, requests: Row[], options: unknown) => ({
    baseRevision: 7, changes: requests, lines: requests.map(request => ({ label: String(request.type), before: "—", after: JSON.stringify(options) })), summary: "s" }));
  m.tables = {
    products: [
      { id: product, business_id: "b", name: "Bluza", sku: "B1", price_amount: 1200, currency: "ALL", is_active: true, archived_at: null, updated_at: stamp, description: "" },
      { id: archived, business_id: "b", name: "E vjetra", sku: "V1", price_amount: 500, currency: "ALL", is_active: false, archived_at: stamp, updated_at: stamp, description: "" },
    ],
    knowledge_entries: [{ id: knowledge, business_id: "b", title: "Orari", body: "9–17", is_active: true, intent_key: "hours", updated_at: stamp }],
    booking_services: [{ id: service, business_id: "b", name: "Konsulta", description: "", category: "", price_amount: 2000, currency: "ALL", price_mode: "fixed", booking_enabled: true, duration_minutes: 30, buffer_minutes: 0, is_active: true, hours: null }],
    agent_training_memories: [{ id: memory, business_id: "b", instruction: "Fol me ju", revision: 3 }],
    bookings: [{ id: booking, business_id: "b", customer_name: "Ana", revision: 2, sync_status: "failed" }],
    conversations: [{ id: conversation, business_id: "b", status: "open", auto_reply: true, updated_at: stamp, participant_display_name: "Ana" }],
    conversation_states: [{ business_id: "b", conversation_id: conversation, revision: 4 }],
    knowledge_requests: [{ id: question, business_id: "b", question: "A keni parkim?", status: "open" }],
    business_automation_policies: [{ business_id: "b", revision: 3, local_orders: true }],
    business_attention_preferences: [{ business_id: "b", user_id: "u", enabled: true }],
    business_users: [{ business_id: "b", user_id: "u" }],
  };
});

const run = async (key: string, input: unknown) => {
  try { return await prepareOperation("b", "u", key, input); }
  catch (error) { return { error: (error as Error).message, code: (error as { code?: string }).code ?? null, kind: (error as Error).constructor.name }; }
};

const scenarios: [string, string, unknown][] = [
  ["unknown key", "orders.delete", {}], ["field not allowed", "product.delete", { id: product, extra: 1 }],
  ["business.verify", "business.verify", { messages: ["Përshëndetje", "Sa kushton?"] }], ["business.verify: none", "business.verify", { messages: [] }],
  ["business.verify: too long", "business.verify", { messages: ["x".repeat(2001)] }],
  ["workflow.configure: draft", "workflow.configure", { mode: "draft", request: "Shto hapin e adresës", operations: [{ op: "add" }] }],
  ["workflow.configure: publish", "workflow.configure", { mode: "publish", request: "Publiko" }],
  ["workflow.configure: invalid", "workflow.configure", { mode: "publish", request: "Publiko", operations: [] }],
  ["business.orders", "business.orders", { enabled: false }], ["business.orders: not boolean", "business.orders", { enabled: "no" }],
  ["product.remove", "product.remove", { scope: "ids", ids: [product] }],
  ["product.delete", "product.delete", { id: product }], ["product.delete: has history", "product.delete", { id: archived }],
  ["product.archive", "product.archive", { id: product }], ["product.restore", "product.restore", { id: archived }],
  ["product.edit", "product.edit", { id: product, name: "Bluza e re", price_amount: 1500 }], ["product.edit: archived", "product.edit", { id: archived, name: "x" }],
  ["product.field", "product.field", { id: product, field: "is_active", value: false }], ["product.field: other field", "product.field", { id: product, field: "price", value: 1 }],
  ["product.edit: not an id", "product.edit", { id: "x" }], ["product.edit: missing", "product.edit", { id: missing }],
  ["product.create", "product.create", { name: "Kapele", price_amount: 900 }], ["product.create: invalid", "product.create", { name: "" }],
  ["product.bulk", "product.bulk", { ids: [product, product], mode: "activate" }], ["product.bulk: archived", "product.bulk", { ids: [archived], mode: "draft" }],
  ["product.bulk: bad mode", "product.bulk", { ids: [product], mode: "delete" }],
  ["knowledge.delete", "knowledge.delete", { id: knowledge }],
  ["knowledge.save: new", "knowledge.save", { title: "Parkimi", body: "Po, falas." }], ["knowledge.save: edit", "knowledge.save", { id: knowledge, body: "8–18" }],
  ["knowledge.save: empty", "knowledge.save", { title: "", body: "x" }], ["knowledge.save: changes intent", "knowledge.save", { id: knowledge, body: "x", intent_key: "other" }],
  ["service.save: new", "service.save", { name: "Masazh", price_amount: 3000, duration_minutes: 60 }], ["service.save: edit", "service.save", { id: service, price_amount: 2500 }],
  ["calendar.settings", "calendar.settings", { timezone: "Europe/Rome", confirmation_mode: "manual" }],
  ["agent.restore", "agent.restore", { revision: 8 }], ["agent.restore: current", "agent.restore", { revision: 9 }], ["agent.restore: summary missing", "agent.restore", { revision: 7 }],
  ["agent.communication: apply, inactive", "agent.communication", { id: "a1", mode: "apply", instructions: "Fol shqip." }],
  ["agent.communication: discard", "agent.communication", { id: "active", mode: "discard" }],
  ["agent.communication: publish", "agent.communication", { id: "active", mode: "publish" }],
  ["agent.communication: restore", "agent.communication", { id: "active", mode: "restore", revision: 2 }],
  ["agent.manage: active", "agent.manage", { name: "Shitësi", is_active: true }], ["agent.manage: inactive", "agent.manage", { name: "Ndihmësi", is_active: false }],
  ["booking.sync", "booking.sync", { id: booking }],
  ["knowledge.answer_request: business", "knowledge.answer_request", { requestId: question, scope: "business", answer: "Po", title: "Parkimi" }],
  ["knowledge.answer_request: customer", "knowledge.answer_request", { requestId: question, scope: "customer", answer: "Po" }],
  ["knowledge.answer_request: dismiss", "knowledge.answer_request", { requestId: question, scope: "dismiss" }],
  ["knowledge.answer_request: bad scope", "knowledge.answer_request", { requestId: question, scope: "all" }],
  ["knowledge.answer_request: dismiss with answer", "knowledge.answer_request", { requestId: question, scope: "dismiss", answer: "x" }],
  ["knowledge.answer_request: no answer", "knowledge.answer_request", { requestId: question, scope: "customer" }],
  ["knowledge.answer_request: title for customer", "knowledge.answer_request", { requestId: question, scope: "customer", answer: "Po", title: "x" }],
  ["agent.behavior", "agent.behavior", { voice: false, escalation: "notify", missingKnowledge: "handoff" }],
  ["agent.behavior: bad voice", "agent.behavior", { voice: "no" }], ["agent.behavior: bad escalation", "agent.behavior", { escalation: "x" }],
  ["agent.behavior: bad missing knowledge", "agent.behavior", { missingKnowledge: "x" }],
  ["sources.refresh", "sources.refresh", {}], ["conversations.learn", "conversations.learn", { days: 30 }], ["conversations.learn: default", "conversations.learn", {}],
  ["conversations.learn: bad days", "conversations.learn", { days: 7 }],
  ["training.save: new style", "training.save", { kind: "style", instruction: "Fol shkurt" }],
  ["training.save: new example", "training.save", { kind: "example", instruction: "Përshëndet", customerMessage: "Hi", desiredResponse: "Përshëndetje!" }], ["training.save: edit", "training.save", { id: memory, kind: "style", instruction: "Fol shkurt", revision: 3 }],
  ["training.save: invalid", "training.save", { kind: "style", instruction: "" }],
  ["training.change: disable", "training.change", { id: memory, action: "disable", revision: 3 }], ["training.change: delete", "training.change", { id: memory, action: "delete", revision: 3 }],
  ["training.change: bad action", "training.change", { id: memory, action: "pause", revision: 3 }], ["training.change: stale", "training.change", { id: memory, action: "enable", revision: 1 }],
  ["attention.configure", "attention.configure", { enabled: false }], ["attention.configure: not boolean", "attention.configure", { enabled: 1 }],
  ["business.autoreply: on", "business.autoreply", { enabled: true }], ["business.autoreply: off", "business.autoreply", { enabled: false }],
  ["business.autoreply: not boolean", "business.autoreply", { enabled: "x" }],
  ["conversation.pause", "conversation.pause", { id: conversation }], ["conversation.resume: missing", "conversation.resume", { id: missing }],
  ["order.submit", "order.submit", { conversationId: conversation }],
  ["order.reconcile", "order.reconcile", { conversationId: conversation, orderId: id(1), status: "confirmed", externalOrderId: "W-1", evidence: "Konfirmuar" }],
  ["selling.settings", "selling.settings", { primary: "messages" }], ["modules.configure", "modules.configure", { hide: ["orders"] }], ["integrations.check", "integrations.check", {}],
  ["agent.configure", "agent.configure", { changes: [{ type: "behavior.set", voice: false }, { type: "knowledge.delete", id: knowledge }] }],
  ["agent.configure: no parts", "agent.configure", { changes: [] }], ["agent.configure: unknown part", "agent.configure", { changes: [{ type: "orders.delete" }] }],
];

it.each(scenarios)("%s", async (_name, key, input) => {
  expect(await run(key, input)).toMatchSnapshot();
});

it("pins the branches that depend on the business, the database and the configuration review", async () => {
  const results: Record<string, unknown> = {};
  m.actor = { business: { id: "b", name: "Studio", catalog_source: "external", auto_reply: false } };
  results.externalCatalog = await run("product.edit", { id: product, name: "x" });
  results.externalField = await run("product.field", { id: product, field: "is_active", value: true });
  m.actor = { business: { id: "b", name: "Studio", catalog_source: "internal", auto_reply: true } };
  results.autoReplyAlreadyOn = await run("business.autoreply", { enabled: true });
  m.actor = { business: { id: "b", name: "Studio", catalog_source: "internal", auto_reply: false } };
  m.gate = "Plotëso fillimisht katalogun.";
  results.autoReplyGated = await run("business.autoreply", { enabled: true });
  m.refusal = "Procesi yt është i publikuar.";
  results.workflowRefused = await run("workflow.configure", { mode: "publish", request: "Publiko" });
  m.refusal = null; m.workflow = { token: null, preview: null, message: "Nuk kaloi kontrollet." };
  results.workflowFailed = await run("workflow.configure", { mode: "publish", request: "Publiko" });
  m.workflow = { token: null, preview: null };
  results.workflowFailedSilently = await run("workflow.configure", { mode: "publish", request: "Publiko" });
  m.sources = { website: null, instagram: null, connectedInstagram: false };
  results.noSources = await run("sources.refresh", {});
  m.sources = { website: null, instagram: "studio", connectedInstagram: false };
  results.instagramSource = await run("sources.refresh", {});
  m.failing = new Set(["business_automation_policies"]);
  results.ordersUnavailable = await run("business.orders", { enabled: true });
  m.failing = new Set(["business_attention_preferences"]);
  results.attentionUnavailable = await run("attention.configure", { enabled: true });
  m.failing = new Set(["conversation_states"]);
  results.stateUnavailable = await run("conversation.pause", { id: conversation });
  m.failing = new Set();
  m.tables.business_automation_policies = []; m.tables.business_attention_preferences = [];
  results.ordersNoPolicy = await run("business.orders", { enabled: true });
  results.attentionNoPreference = await run("attention.configure", { enabled: true });
  m.tables.knowledge_requests[0].status = "answered";
  results.answered = await run("knowledge.answer_request", { requestId: question, scope: "dismiss" });
  m.settings.mockRejectedValueOnce(new Error("Kolona nuk ekziston."));
  results.settingsRefused = await run("selling.settings", { primary: "messages" });
  m.settings.mockRejectedValueOnce("x");
  results.settingsFailed = await run("selling.settings", { primary: "messages" });
  m.check = { lines: [{ label: "Ngjashëm me", before: "Orari", after: "Parkimi" }] };
  results.writeChecked = await run("knowledge.save", { title: "Parkimi", body: "Po" });
  m.check = { lines: [] };
  m.configuration.mockResolvedValueOnce({ baseRevision: 7, changes: [], lines: [], summary: "" });
  results.noConfigurationLines = await run("agent.behavior", { voice: true });
  m.configuration.mockRejectedValueOnce(new ConfigurationError("Njohuria ndryshoi.", "stale"));
  results.configurationStale = await run("knowledge.delete", { id: knowledge });
  m.configuration.mockRejectedValueOnce(new ConfigurationError("Pjesë e pavlefshme.", "invalid"));
  results.configurationInvalid = await run("knowledge.delete", { id: knowledge });
  m.configuration.mockRejectedValueOnce(new Error("private database detail"));
  results.configurationFailed = await run("knowledge.delete", { id: knowledge });
  m.removal.mockResolvedValueOnce({ rows: [{ id: product, operation: "delete", updated_at: "2026-01-01T00:00:00Z" }], preview: { title: "x", subject: "x", fields: [] } });
  results.deleteStale = await run("product.delete", { id: product });
  expect(results).toMatchSnapshot();
});

// Each member follows the attention check for themself; a platform admin who is not a member is told why, before
// anything is prepared (configure_attention refuses them too, which used to surface as a generic failure).
it("refuses the attention preference for someone who is not a member of the business", async () => {
  m.tables.business_users = [];
  expect(await run("attention.configure", { enabled: true })).toEqual({ error: "Njoftimet i ndez çdo anëtar i biznesit për vete. Ti nuk je anëtar i këtij biznesi.", code: "check_failed", kind: "OperationError" });
  m.failing = new Set(["business_users"]);
  expect(await run("attention.configure", { enabled: true })).toMatchObject({ error: "Preferenca nuk u lexua." });
});
