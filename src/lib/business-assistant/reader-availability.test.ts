import { beforeEach, expect, it, vi } from "vitest";
/**
 * P0.2 (docs/research/business-assistant-information-coverage-audit.md §17): the reader catalog the planner chooses from
 * says which sources this business can read now. A source behind a per-business switch that is off is advertised as
 * switched off (never as readable); a switch that could not be read is unverified (the reader still enforces it); the
 * module gate stays. The switches come from the one businesses row the turn already reads (assistantDisplay): no other
 * query, no model call. The readers keep their own server-side checks. Model answers here are test data only.
 */
const m = vi.hoisted(() => ({ model: vi.fn(), business: null as Record<string, unknown> | null, businessError: null as unknown, businessSelects: [] as string[] }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/actions/operations/access", () => ({ operationActor: async (businessId: string, userId: string) => ({ userId, business: { id: businessId } }) }));
vi.mock("@/lib/settings/store", () => ({ settingsContext: async () => ({ status: "unavailable" }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: (table: string) => {
  const chain: Record<string, unknown> = { then: (resolve: (v: unknown) => unknown) => Promise.resolve({ data: [], count: 0, error: null }).then(resolve) };
  for (const name of ["eq", "in", "ilike", "order", "limit", "range", "returns", "gte"]) chain[name] = () => chain;
  chain.select = (columns: string) => { if (table === "businesses") m.businessSelects.push(String(columns)); return chain; };
  chain.maybeSingle = async () => table === "businesses" ? { data: m.business, error: m.businessError } : { data: null, error: null };
  return chain;
} }) }));
import { readerCatalog, READER_KINDS } from "./readers";
import { planRequest } from "./service";

type Entry = ReturnType<typeof readerCatalog>[number] & { off?: string; state?: string; metrics?: unknown; limited?: string };
const all = ["inbox", "orders", "customers", "products", "agents", "knowledge", "bookings"];
const on = { assistant_analytics: true, attention_findings: true, attention_understanding: true, proactive_actions: true, learning_reflection: true };
const off = { assistant_analytics: false, attention_findings: false, attention_understanding: false, proactive_actions: false, learning_reflection: false };
const entry = (catalog: Entry[], kind: string) => catalog.find(r => r.kind === kind)!;
const GATED = { analytics: "assistant_analytics", discovery: "attention_findings", understanding: "attention_understanding", action_outcome: "proactive_actions",
  experience: "learning_reflection", lesson: "learning_reflection" } as const;

beforeEach(() => { vi.clearAllMocks(); m.business = null; m.businessError = null; m.businessSelects = []; process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key"; });

it("advertises a source behind a switch that is off as switched off, and analytics without its metric list", () => {
  const catalog = readerCatalog({ modules: all }, off) as Entry[];
  for (const [kind, sw] of Object.entries(GATED)) expect(entry(catalog, kind), kind).toMatchObject({ off: "switched_off", switch: sw });
  expect(entry(catalog, "analytics").metrics).toBeUndefined();
  // Sources without a switch stay readable.
  for (const kind of ["follow_up", "order_detail", "product_detail", "customer_detail", "workflow", "readiness", "calculation"]) expect(entry(catalog, kind).off, kind).toBeUndefined();
});

it("advertises them as readable when their switch is on, with the analytics metrics", () => {
  const catalog = readerCatalog({ modules: all }, on) as Entry[];
  for (const kind of Object.keys(GATED)) expect(entry(catalog, kind).off, kind).toBeUndefined();
  expect(entry(catalog, "analytics").metrics).toBeDefined();
});

it("turns each source off with its own switch: weekly discoveries, lessons and action outcomes independently", () => {
  const catalog = readerCatalog({ modules: all }, { ...on, attention_findings: false }) as Entry[];
  expect(entry(catalog, "discovery").off).toBe("switched_off");
  expect(entry(catalog, "lesson").off).toBeUndefined();
  expect(entry(catalog, "action_outcome").off).toBeUndefined();
  const noLearning = readerCatalog({ modules: all }, { ...on, learning_reflection: false }) as Entry[];
  expect([entry(noLearning, "lesson").off, entry(noLearning, "experience").off, entry(noLearning, "action_outcome").off]).toEqual(["switched_off", "switched_off", undefined]);
});

it("keeps the module gate before the switch", () => {
  const catalog = readerCatalog({ modules: ["orders"] }, on) as Entry[];
  expect(entry(catalog, "discovery").off).toBe("module_off");
});

it("says a switch that could not be read is unverified, not off and not readable for sure", () => {
  const catalog = readerCatalog({ modules: all }, null) as Entry[];
  for (const kind of Object.keys(GATED)) expect(entry(catalog, kind), kind).toMatchObject({ state: "unverified" });
  for (const kind of Object.keys(GATED)) expect(entry(catalog, kind).off, kind).toBeUndefined();
});

it("says what a readable source leaves out when analytics is off (a customer's orders, a target's month)", () => {
  const catalog = readerCatalog({ modules: all }, off) as Entry[];
  expect(entry(catalog, "customer_detail").limited).toMatch(/orders/);
  expect(entry(catalog, "calculation").limited).toMatch(/target/);
  expect(entry(readerCatalog({ modules: all }, on) as Entry[], "customer_detail").limited).toBeUndefined();
});

it("marks the metrics whose records start after the business did, so a period before them is unknown", () => {
  const metrics = entry(readerCatalog({ modules: all }, on) as Entry[], "analytics").metrics as Record<string, { history?: string }>;
  for (const key of ["questions.asked", "questions.customers", "products.presented", "products.referenced", "products.requested"]) expect(metrics[key].history, key).toBe("starts_after_business");
  for (const key of ["orders.count", "orders.value", "customers.new", "messages.inbound"]) expect(metrics[key].history, key).toBeUndefined();
});

it("lists every reader, as before", () => {
  expect((readerCatalog({ modules: all }, off) as Entry[]).map(r => r.kind)).toEqual(READER_KINDS);
});

const reply = (proposal: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", ...proposal }) });
const access = { businessId: "business", userId: "owner", modules: all, catalogSource: "internal" as const };
const readersOf = (call: number) => JSON.parse(m.model.mock.calls[call][0].input).readers as Entry[];

it("planner: an analytics-disabled business is told analytics is switched off, from the row the turn already reads", async () => {
  m.business = { timezone: "Europe/Tirane", ...off, assistant_surfaces: false };
  m.model.mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "ok" }));
  await planRequest(access, "sa porosi kam këtë muaj?", [], undefined);
  expect(entry(readersOf(0), "analytics")).toMatchObject({ off: "switched_off" });
  expect(entry(readersOf(0), "lesson")).toMatchObject({ off: "switched_off" });
  // The switches come with the display row the turn already read: one select names them, none reads them apart.
  const switchReads = m.businessSelects.filter(columns => /attention_findings|learning_reflection|proactive_actions|attention_understanding|assistant_analytics/.test(columns));
  expect(switchReads).toHaveLength(1);
  expect(switchReads[0]).toMatch(/assistant_surfaces/);
});

it("planner: an analytics-enabled business is offered the analytics metrics", async () => {
  m.business = { timezone: "Europe/Tirane", ...on, assistant_surfaces: true };
  m.model.mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "ok" }));
  await planRequest(access, "sa porosi kam këtë muaj?", [], undefined);
  expect(entry(readersOf(0), "analytics").off).toBeUndefined();
  expect(entry(readersOf(0), "analytics").metrics).toBeDefined();
});

it("planner: a failed read of the business row leaves the switched sources unverified, never readable for sure", async () => {
  m.businessError = { message: "down" };
  m.model.mockResolvedValueOnce(reply({ action: "clarify", changes: [], message: "ok" }));
  await planRequest(access, "sa porosi kam këtë muaj?", [], undefined);
  expect(entry(readersOf(0), "analytics")).toMatchObject({ state: "unverified" });
});
