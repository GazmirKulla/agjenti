import { beforeEach, describe, expect, it, vi } from "vitest";

/**
 * Generative UI on the planner path (harness from readers.integration.test.ts). Step 1a, the whole planner path: a scripted model output goes through readProposal, the reader's own argument
 * contract, the reader registry, authorization, the read, the evidence the next model call receives, and the final
 * reply with its sources. Only the model, the database rows and the panel services under the readers are stand-ins;
 * readProposal, runSearch, readers.ts and citations.ts are the real code.
 *
 * Authorization stand-ins follow the real contracts proven in readers.authorization.test.ts: ownerAccess and
 * operationActor resolve for any member (owner or staff) of the business the route authorized, and refuse otherwise.
 */
const ME = "11111111-1111-4111-8111-111111111111", BUSINESS = "22222222-2222-4222-8222-222222222222";
const ORDER = "44444444-4444-4444-8444-444444444444", CONVERSATION = "55555555-5555-4555-8555-555555555555", ACTION = "66666666-6666-4666-8666-666666666666";
const m = vi.hoisted(() => ({
  model: vi.fn(),
  /** The signed-in person's role in BUSINESS, or null when the membership was removed. */
  role: "owner" as "owner" | "staff" | null,
  calls: [] as [string, string, unknown[]][],
  writes: [] as string[],
  tables: {} as Record<string, unknown>,
  loadAttention: vi.fn(), loadFindings: vi.fn(), loadLearning: vi.fn(), readShipment: vi.fn(), events: vi.fn(),
}));
vi.mock("openai", () => ({ default: class { responses = { create: m.model }; } }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async (events: unknown) => void m.events(events) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({
  from: (table: string) => {
    const filters: [string, unknown][] = [];
    const chain: Record<string, unknown> = {};
    for (const name of ["select", "neq", "gte", "in", "or", "order", "limit", "range", "returns", "is", "ilike"])
      chain[name] = (...args: unknown[]) => { m.calls.push([table, name, args]); return chain; };
    chain.eq = (key: string, value: unknown) => { m.calls.push([table, "eq", [key, value]]); filters.push([key, value]); return chain; };
    for (const name of ["insert", "update", "upsert", "delete"]) chain[name] = () => { m.writes.push(`${table}.${name}`); throw new Error("wrote"); };
    const rows = () => {
      const data = m.tables[table];
      if (!Array.isArray(data)) return data ?? null;
      return data.filter(row => filters.every(([k, v]) => !(k in (row as object)) || (row as Record<string, unknown>)[k] === v));
    };
    chain.maybeSingle = () => Promise.resolve({ data: Array.isArray(rows()) ? (rows() as unknown[])[0] ?? null : rows(), error: null });
    chain.then = (resolve: (v: unknown) => unknown) => Promise.resolve({ data: rows() ?? [], error: null }).then(resolve);
    return chain;
  },
  // Only the module list is read by RPC on this path; any other function is refused as a possible write.
  rpc: (name: string) => name === "allowed_business_modules" ? Promise.resolve({ data: null, error: null }) : (m.writes.push(`rpc.${name}`), Promise.resolve({ data: null, error: null })),
}) }));
vi.mock("@/lib/actions/operations/access", () => ({
  operationActor: async (businessId: string) => {
    if (businessId !== BUSINESS || !m.role) throw new Error("Nuk ke qasje në këtë biznes.");
    return { userId: ME, business: { id: BUSINESS, name: "Zana", catalog_source: "internal" } };
  },
  configurationActor: async () => { throw new Error("not in this test"); },
}));
vi.mock("./proactive-actions-service", async original => ({
  ...await original<typeof import("./proactive-actions-service")>(),
  ownerAccess: async (slug: string) => {
    if (slug !== "zana" || !m.role) throw Object.assign(new Error("Briefing unavailable"), { status: 403 });
    return { userId: ME, businessId: BUSINESS, name: "Zana" };
  },
  actionsEnabled: async () => true,
}));
vi.mock("./attention", () => ({ loadAttention: m.loadAttention }));
vi.mock("./attention-findings-service", () => ({ loadFindings: m.loadFindings }));
vi.mock("./learning-service", () => ({ loadLearning: m.loadLearning }));
vi.mock("@/lib/couriers/shipments", () => ({ readShipment: m.readShipment }));

import { planRequest } from "./service";
import { blockCaption, SHORT_ANSWER_NOTICE } from "./blocks";
import { signQuery } from "./interaction-descriptor";
import type { Access } from "./ticket";

const request = new Request("https://agjenti.app/api/business-assistant?slug=zana");
const access = (over: Partial<Access> = {}): Access => ({ userId: ME, businessId: BUSINESS, modules: ["inbox", "orders", "customers", "knowledge"], catalogSource: "internal",
  session: { slug: "zana", request }, ...over });
const reply = (proposal: Record<string, unknown>) => ({ status: "completed", output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null, message: "", ...proposal }),
  usage: { input_tokens: 10, output_tokens: 5 } });
const search = (kind: string, args: Record<string, string> = {}) => reply({ action: "search", changes: [{ field: "kind", value: kind }, ...Object.entries(args).map(([field, value]) => ({ field, value }))] });
const answer = (message: string) => reply({ action: "clarify", changes: [], message });
const inputOf = (call: number) => JSON.parse(m.model.mock.calls[call][0].input);

const finding = { id: "f1", level: "pattern", statement: "Klientët pyesin për kohën e dorëzimit.", safety: false, hypothesis: null, recommendation: null, records: null,
  evidence: [{ conversationId: CONVERSATION, at: "2026-12-09T10:00:00Z", quote: "Kur vjen porosia?" }],
  support: { customers: 4, of: 30, contradicting: 1, unrelated: 0, allRuns: 2, timesObserved: 2 }, window: { from: "2026-12-01", to: "2026-12-08", coverage: 1 },
  newestSupportAt: "2026-12-09T10:00:00Z", firstSeenAt: "2026-12-02T10:00:00Z", status: "observed", feedback: null };
const learning = { enabled: true, proposals: true, consolidation: null, operations: { "knowledge.save": "Ruaj njohurinë" },
  experience: { version: 1, hash: "h", facts: [{ ref: "x1", subject: "operation:knowledge.save", label: "worked", counts: { executed: 1, improved: 1 }, evidence: [`action:${ACTION}`] }] },
  lastRun: { week: "2026-12-07", status: "completed", failure: null, notes: 1, finishedAt: "2026-12-08T00:00:00Z" },
  notes: [{ id: "n1", kind: "lesson", statement: "Afatet e dorëzimit ulin pyetjet.", evidence: ["x1"], uncertainty: null, change: null, state: "accepted", actionId: null, createdAt: "2026-12-08T00:00:00Z" }] };

beforeEach(() => {
  vi.clearAllMocks();
  m.model.mockReset();
  m.role = "owner"; m.calls = []; m.writes = [];
  process.env.OPENAI_API_KEY = "synthetic-key"; process.env.TOKEN_ENCRYPTION_KEY = "synthetic-test-key";
  m.tables = {
    businesses: { product_fields: [], attention_understanding: true, proactive_actions: true, assistant_surfaces: true },
    orders: [{ business_id: BUSINESS, id: ORDER, order_number: 1060, status: "submitted", total_amount: 2200, currency: "ALL", created_at: "2026-12-10T09:00:00Z", updated_at: null,
      conversation_id: CONVERSATION, external_system: null, external_order_id: null, external_status: null, external_status_label: null, external_status_at: null, external_removed_at: null,
      fulfillment: null, payment: null, order_items: [{ quantity: 1, position: 0, products: { name: "Foto në Puzzle" } }] }],
    order_changes: [],
    business_attention_understandings: [{ id: "u1", source_id: "s1", conversation_id: CONVERSATION, origin: "auto", outcome: "insufficient_evidence", action_id: null, action_label: null,
      action_href: null, reason: "Mungon afati.", evidence: "Kur vjen?", need: null, missing: "Afati i dorëzimit", basis: [], based_on: null, created_at: new Date().toISOString() }],
    business_proposed_actions: [{ business_id: BUSINESS, id: ACTION, source_kind: "finding", operation: "knowledge.save", state: "executed", rationale: "Mungonte afati.",
      created_at: new Date(Date.now() - 864e5 * 10).toISOString(), decided_at: null, executed_at: new Date(Date.now() - 864e5 * 9).toISOString(), expires_at: null }],
    business_action_outcomes: [{ action_id: ACTION, execution: "confirmed", effect: "persisted", situation: "resolved", verdict: "improved", sufficient: true, coverage: null, reasons: [], evaluated_at: "2026-12-09T00:00:00Z" }],
  };
  m.loadAttention.mockResolvedValue({ items: [{ id: "a1", kind: "unanswered_customer", title: "Klient pa përgjigje", detail: "Pret përgjigje.", href: "/b/zana/inbox/x", action: "Hap",
    evidence: { objectId: "x", since: "2026-12-10T08:00:00Z" } }], more: {}, unavailable: [] });
  m.loadFindings.mockResolvedValue({ enabled: true, canRate: true, latestRun: { status: "completed", finishedAt: "2026-12-08T00:00:00Z", window: {}, customers: 30 }, findings: [finding] });
  m.loadLearning.mockResolvedValue(learning);
  m.readShipment.mockResolvedValue(null);
});


const schemaOf = (call: number) => JSON.stringify(m.model.mock.calls[call][0].text.format.schema);
const composition = (marker: string) => ({ root: "root", components: [
  { id: "root", type: "stack", direction: "vertical", children: ["p1", "items", "p2", "path"] },
  { id: "p1", type: "prose", text: `Porosia është në rregull [${marker}].` },
  { id: "items", type: "table", data: "order1060_items", fields: ["product", "quantity"], rows: null },
  { id: "p2", type: "prose", text: "Rruga e saj deri tani:" },
  { id: "path", type: "timeline", data: "order1060_timeline" }] });
async function composed(presentation: unknown, who = access(), message = "Porosia është në rregull [c1].") {
  m.model.mockReset();
  // One recorded change, so the order has a path of more than one step.
  m.tables.order_changes = [{ business_id: BUSINESS, order_id: ORDER, source: "owner", status: "applied", changes: { notes: "x" }, created_at: "2026-12-10T11:40:00Z" }];
  m.model.mockResolvedValueOnce(search("order_detail", { order_number: "1060" }))
    .mockResolvedValueOnce({ ...answer(message), output_text: JSON.stringify({ planRelation: null, automation: null, choices: [], id: null,
      action: "clarify", changes: [], message, presentation }) });
  return planRequest(who, "Ku është porosia 1060?", []);
}

it("offers no composition before anything is read, and the order's datasets on the answer call after it", async () => {
  await composed(null);
  expect(schemaOf(0)).not.toContain("presentation");
  expect(inputOf(0).presentation).toBeUndefined();
  expect(schemaOf(1)).toContain("presentation");
  expect(inputOf(1).presentation.datasets.map((d: { id: string }) => d.id)).toEqual(["order1060_items", "order1060_total", "order1060_timeline"]);
  expect(JSON.stringify(inputOf(1).presentation.datasets)).not.toContain("2200");
});

it("stores the model's composition as a narrative surface, prose resolved to the same numbered sources as the message", async () => {
  const result = await composed(composition("c1"));
  const surface = result.blocks!.find(b => b.type === "surface") as { narrative?: boolean; components: { type: string; text?: string }[]; data: Record<string, unknown> };
  expect(surface.narrative).toBe(true);
  expect(surface.components.find(c => c.type === "prose")!.text).toBe("Porosia është në rregull [1].");
  expect(Object.keys(surface.data).sort()).toEqual(["order1060_items", "order1060_timeline"]);
  // The stored text is the surface's text form in reading order, as the panel shows it: each prose component once,
  // between the data it explains, then the sources the cite markers number. Nothing the screen does not say.
  expect(result.message).toBe("Porosia është në rregull [1].\nPorosia #1060 · artikujt\nProdukti: Foto në Puzzle · Sasia: 1\nRruga e saj deri tani:\n"
    + "Porosia #1060 · rruga deri tani: ✓ Ndryshim nga ti · 10 dhjetor 2026 → Krijuar · 10 dhjetor 2026\n\nBurimet\n1. Porosia #1060: Fakt i verifikuar");
  expect(result.blocks).toContainEqual(expect.objectContaining({ type: "metrics", title: "Burimet" }));
  expect(m.writes).toEqual([]);
  // P2-1: the narrative replaced the message, so the event carries both lengths as shown (citations resolved), numbers only.
  const prose = surface.components.filter(c => c.type === "prose").map(c => c.text!).join("\n\n");
  expect(m.events.mock.calls.flat(2).filter((e: { capability?: string }) => e.capability === "assistant.presentation"))
    .toEqual([expect.objectContaining({ point: "composed", reason: `replaced:${"Porosia është në rregull [1].".length}:${prose.length}` })]);
});

/** A composition whose prose components are long analytical paragraphs (Albanian, Markdown, a cite marker). */
const longNarrative = (paragraphs: number, length = 1990) => ({ root: "root", components: [
  { id: "root", type: "stack", direction: "vertical", children: ["items", ...Array.from({ length: paragraphs }, (_, i) => `p${i}`), "path"] },
  { id: "items", type: "table", data: "order1060_items", fields: ["product", "quantity"], rows: null },
  ...Array.from({ length: paragraphs }, (_, i) => {
    const head = `**Vëzhgimi ${String.fromCharCode(65 + i)}:** porosia [c1] çon te kjo shpjegim; `;
    return { id: `p${i}`, type: "prose", text: head + "ë".repeat(length - head.length - 4) + " fund" };
  }),
  { id: "path", type: "timeline", data: "order1060_timeline" }] });

it("keeps a long composed narrative whole and once in the stored text, history and copy, within the stored bound", async () => {
  const result = await composed(longNarrative(5));
  const surface = result.blocks!.find(b => b.type === "surface") as { narrative?: boolean; components: { type: string; text?: string }[] };
  expect(surface.narrative).toBe(true);
  const prose = surface.components.filter(c => c.type === "prose").map(c => c.text!);
  expect(prose.join("").length).toBeGreaterThan(9000); // well past the 3,998 at which the joined prose used to be cut
  for (const [i, text] of prose.entries()) {
    const plain = text.replace(/\*\*/g, ""); // stored as plain text, as the summary was
    expect(result.message.split(plain).length - 1).toBe(1);
    expect(plain.startsWith(`Vëzhgimi ${String.fromCharCode(65 + i)}: porosia [1]`)).toBe(true);
  }
  expect(result.message.length).toBeLessThanOrEqual(12000);
  expect(result.message).toContain("Burimet\n1. Porosia #1060");
  expect(m.events.mock.calls.flat(2)).toContainEqual(expect.objectContaining({ capability: "assistant.presentation", point: "composed" }));
});

it("does not show a narrative the stored text cannot hold whole: the reply keeps its message and says so in telemetry", async () => {
  const result = await composed(longNarrative(7));
  expect(result.blocks?.some(b => b.type === "surface") ?? false).toBe(false);
  expect(result.message.startsWith("Porosia është në rregull [1].")).toBe(true);
  expect(result.message).not.toContain("Vëzhgimi");
  const presentation = m.events.mock.calls.flat(2).filter((e: { capability?: string }) => e.capability === "assistant.presentation");
  expect(presentation).toEqual([expect.objectContaining({ point: "rejected", reason: "narrative_too_long" })]);
  // The owner is told the fuller view was dropped; the sources are the message's own.
  expect(result.message).toContain(`Porosia është në rregull [1].\n\n${SHORT_ANSWER_NOTICE}`);
  expect(result.message).toContain("Burimet\n1. Porosia #1060");
  expect(result.message.length).toBeLessThanOrEqual(12000);
});

it("keeps the message as the answer when it references evidence the composed prose leaves out (Case A/B shape)", async () => {
  // Production, Zana Store 2026-12-16: the prose was one sentence, the message cited records it never showed.
  const thin = { root: "root", components: [
    { id: "root", type: "stack", direction: "vertical", children: ["p1", "items"] },
    { id: "p1", type: "prose", text: "Ja artikujt e porosisë." },
    { id: "items", type: "table", data: "order1060_items", fields: ["product", "quantity"], rows: null }] };
  const result = await composed(thin);
  const surface = result.blocks!.find(b => b.type === "surface") as { narrative?: boolean };
  expect(surface).toBeDefined();
  expect(surface.narrative).toBeUndefined(); // shown under the message, not in place of it
  expect(result.message.startsWith("Porosia është në rregull [1].\n\n")).toBe(true);
  expect(result.message).toContain("Ja artikujt e porosisë.");
  expect(result.message).toContain("Burimet\n1. Porosia #1060");
  const caption = blockCaption(result.message, result.blocks!);
  expect(caption).toBe("Porosia është në rregull [1].");
  expect(m.events.mock.calls.flat(2)).toContainEqual(expect.objectContaining({ capability: "assistant.presentation", point: "composed", reason: "message_kept:1" }));
});

describe("a narrative never shows less than the message it would replace", () => {
  const presentationEvents = () => m.events.mock.calls.flat(2).filter((e: { capability?: string }) => e.capability === "assistant.presentation");
  // Production, Zana Store 2026-12-16 19:01 (replaced:3998:351): a seven-day plan asked for, a 3,998-character message
  // citing nothing, and a 351-character narrative (a baseline sentence, a product view, a measurement sentence).
  const plan = (() => {
    const day = (d: number) => `Dita ${d}: veprimi ${d}, me prioritet ${d < 3 ? "të lartë" : "mesatar"}; evidenca: zbulimi nga bisedat; matja: porositë e javës krahasuar me javën e kaluar.`;
    let text = "Plani për shtatë ditët e ardhshme:\n\n" + [1, 2, 3, 4, 5, 6, 7].map(day).join("\n");
    while (text.length < 3998) text += " Shënim.".slice(0, 3998 - text.length);
    return text;
  })();
  const thin = (intro: string, closing: string) => ({ root: "root", components: [
    { id: "root", type: "stack", direction: "vertical", children: ["intro", "items", "measure"] },
    { id: "intro", type: "prose", text: intro },
    { id: "items", type: "table", data: "order1060_items", fields: ["product", "quantity"], rows: null },
    { id: "measure", type: "section", heading: "Si do ta vlerësosh javën", children: ["closing"] },
    { id: "closing", type: "prose", text: closing }] });
  const intro = "Baza e periudhës: artikujt e porosisë më poshtë. Kjo është bazë krahasimi, jo provë e shkakësisë, dhe nuk tregon ende se cili veprim do të funksionojë më mirë gjatë javës. Matja bëhet në fund të javës, po.";
  const closing = "Krahaso porositë dhe njësitë sipas produktit në fund të javës. Pyetjet e klientëve maten veçmas dhe nuk provojnë lidhje ose shkakësi me shitjet.";

  it("keeps a 3,998-character message whole when a 351-character narrative would replace it (replaced:3998:351)", async () => {
    expect(plan.length).toBe(3998);
    expect(`${intro}\n\n${closing}`.length).toBe(351);
    const result = await composed(thin(intro, closing), access(), plan);
    const surface = result.blocks!.find(b => b.type === "surface") as { narrative?: boolean };
    expect(surface).toBeDefined(); // the data view is still shown, under the message
    expect(surface.narrative).toBeUndefined();
    // The answer is the model's message, whole: history, copy, recovery and the next turn's context read this text.
    expect(result.message.startsWith(plan)).toBe(true);
    expect(result.message.length).toBeLessThanOrEqual(12000);
    expect(blockCaption(result.message, result.blocks!)).toBe(plan);
    for (const d of [1, 7]) expect(result.message).toContain(`Dita ${d}: veprimi ${d}`);
    const [event] = presentationEvents();
    expect(event).toMatchObject({ point: "composed", reason: "message_longer:3998:351" });
    expect(event.reason).not.toContain("replaced");
  });

  it("still lets a concise narrative replace a shorter message (legitimate presentation)", async () => {
    const result = await composed(thin(intro, closing), access(), "Porosia është në rregull dhe artikujt janë më poshtë.");
    expect((result.blocks!.find(b => b.type === "surface") as { narrative?: boolean }).narrative).toBe(true);
    expect(result.message).toContain(intro);
    expect(result.message).not.toContain("Porosia është në rregull dhe artikujt");
    expect(presentationEvents()).toEqual([expect.objectContaining({ point: "composed", reason: expect.stringMatching(/^replaced:\d+:351$/) })]);
  });

  it("does not count data lines as replacing text: a message longer than the prose stays, however large the table", async () => {
    const message = "x".repeat(360); // longer than the 351 characters of prose; the table's lines do not make up the difference
    const result = await composed(thin(intro, closing), access(), message);
    expect((result.blocks!.find(b => b.type === "surface") as { narrative?: boolean }).narrative).toBeUndefined();
    expect(result.message.startsWith(message)).toBe(true);
    expect(presentationEvents()).toEqual([expect.objectContaining({ reason: "message_longer:360:351" })]);
  });

  it("keeps a 1,900-character plan whole when a 48-character narrative over a large table would replace it (replaced:1900:48)", async () => {
    // Reproduced in review: before this rule the table's lines (≈2,000 characters) outweighed the plan.
    const plan1900 = plan.slice(0, 1900);
    const lead = "Baza e periudhës: artikujt e porosisë më poshtë.";
    expect(lead.length).toBe(48);
    (m.tables.orders as Record<string, unknown>[])[0].order_items = Array.from({ length: 60 }, (_, i) => ({ quantity: i + 1, position: i,
      products: { name: `Produkti me emër mesatarisht të gjatë numër ${i + 1} (variant i kuq, madhësia L)` } }));
    const table = { root: "root", components: [
      { id: "root", type: "stack", direction: "vertical", children: ["intro", "items"] },
      { id: "intro", type: "prose", text: lead },
      { id: "items", type: "table", data: "order1060_items", fields: ["product", "quantity"], rows: null }] };
    const result = await composed(table, access(), plan1900);
    const surface = result.blocks!.find(b => b.type === "surface") as { narrative?: boolean };
    expect(surface).toBeDefined(); // the table is still shown, under the plan
    expect(surface.narrative).toBeUndefined();
    expect(blockCaption(result.message, result.blocks!)).toBe(plan1900);
    expect(presentationEvents()).toEqual([expect.objectContaining({ point: "composed", reason: "message_longer:1900:48" })]);
  });

  it("keeps the citation guard first: a cited message the prose leaves out is kept as before", async () => {
    const result = await composed(thin(intro, closing), access(), `${plan.slice(0, 3000)} [c1].`);
    expect(presentationEvents()).toEqual([expect.objectContaining({ reason: "message_kept:1" })]);
    expect(result.message.startsWith(plan.slice(0, 3000))).toBe(true);
  });
});

it("keeps the reply as text when the model declines, binds an offer it was not given, or the business has surfaces off", async () => {
  expect((await composed(null)).blocks?.some(b => b.type === "surface") ?? false).toBe(false);
  const forged = { root: "root", components: [{ id: "root", type: "metric", data: "revenue_secret", delta: true }] };
  const refused = await composed(forged);
  expect(refused.blocks?.some(b => b.type === "surface") ?? false).toBe(false);
  expect(refused.message).toContain("Porosia është në rregull [1].");
  (m.tables.businesses as Record<string, unknown>).assistant_surfaces = false;
  const off = await composed(composition("c1"));
  expect(schemaOf(1)).not.toContain("presentation");
  expect(off.blocks?.some(b => b.type === "surface") ?? false).toBe(false);
});

it("tells the model how many searches are left, not counting a refused repeat", async () => {
  m.model.mockReset();
  m.model.mockResolvedValueOnce(search("order_detail", { order_number: "1060" })).mockResolvedValueOnce(search("order_detail", { order_number: "1060" }))
    .mockResolvedValueOnce(answer("ok"));
  await planRequest(access(), "pyetje", []);
  expect([inputOf(0).searchesLeft, inputOf(1).searchesLeft, inputOf(2).searchesLeft]).toEqual([3, 2, 2]);
});

it("gives the planner the verified changed view next to the request, not inside data, and never its signature", async () => {
  // Live at Zana Store (2026-12-12) the view inside data lost to the earlier answer in history; next to the request it is read.
  vi.stubEnv("ASSISTANT_INTERACTIONS", "on");
  try {
    m.model.mockReset();
    m.model.mockResolvedValueOnce(answer("ok"));
    const query = signQuery(BUSINESS, "an_1234abcd", { metric: "orders.count", period: "this_month", group_by: "day" })!;
    await planRequest(access(), "Cila ditë pati më shumë porosi?", [], { page: "home", entryPoint: "home", activeView: { dataset: "an_1234abcd", query, change: { period: "last_month" } } } as never);
    const input = inputOf(0);
    expect(input.activeView).toMatchObject({ reader: "analytics", args: { metric: "orders.count", period: "last_month", group_by: "day" } });
    expect(input.data.activeView).toBeUndefined();
    expect(input.uiContext.activeView).toBeUndefined();
    expect(JSON.stringify(input)).not.toContain(query.signature);
    const keys = Object.keys(input);
    expect(keys.indexOf("activeView")).toBe(keys.indexOf("request") - 1);
    // And as the last event of the conversation: one fixed server line with the checked arguments, after the history.
    expect(input.history.at(-1)).toEqual({ role: "assistant", content: expect.stringContaining('"period":"last_month"') });
    expect(input.history.at(-1).content).not.toContain(query.signature);
    // Without a view nothing is added.
    m.model.mockReset();
    m.model.mockResolvedValueOnce(answer("ok"));
    await planRequest(access(), "Cila ditë pati më shumë porosi?", [], { page: "home", entryPoint: "home" } as never);
    expect(inputOf(0).activeView).toBeUndefined();
    expect(inputOf(0).history).toEqual([]);
  } finally { vi.unstubAllEnvs(); }
});

