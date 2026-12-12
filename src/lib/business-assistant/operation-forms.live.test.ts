import { beforeEach, expect, it, vi } from "vitest";

/**
 * Does the real planner offer a form when an operation lacks several details, and keep to the operation's own fields?
 * Calls OpenAI, so it runs only on request:
 *   AGJENTI_LIVE_EVAL=1 OPENAI_API_KEY=… yarn vitest run src/lib/business-assistant/operation-forms.live.test.ts
 * The database is synthetic and in memory; nothing is read from or written to a real business. The requests are test
 * data in several languages; the runtime holds no phrase lists.
 */
const live = process.env.AGJENTI_LIVE_EVAL === "1" && Boolean(process.env.OPENAI_API_KEY?.trim());
type Row = Record<string, unknown>;
const m = vi.hoisted(() => ({ prepared: [] as { key: string; input: Row; error?: string }[] }));
vi.mock("@/lib/capabilities/assessment", () => ({ assessBusinessCapabilities: async () => [], summarizeCapabilityAssessments: () => [] }));
vi.mock("@/lib/settings/store", () => ({ settingsContext: async () => ({ stock: { deduct: false } }) }));
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => ({ from: () => {
  const result = { data: [], count: 0, error: null };
  const q: Record<string, unknown> = { then: (ok: (r: unknown) => unknown) => Promise.resolve(result).then(ok),
    maybeSingle: async () => ({ data: null, error: null }), single: async () => ({ data: null, error: null }) };
  for (const name of ["select", "eq", "is", "gte", "order", "limit", "ilike", "in", "returns", "range", "not", "neq", "or", "lt", "lte", "gt"]) q[name] = () => q;
  return q;
}, rpc: async () => ({ data: null, error: null }) }) }));
vi.mock("./report-surface", async original => ({ ...await original<typeof import("./report-surface")>(), assistantDisplay: async () => ({ surfaces: true, analytics: false }) }));
vi.mock("./product-fields", async original => ({ ...await original<typeof import("./product-fields")>(), loadProductSetup: async () => { throw Error("unavailable"); } }));
vi.mock("@/lib/actions/operations/service", async original => {
  const real = await original<typeof import("@/lib/actions/operations/service")>();
  const { parseOperation } = await import("@/lib/actions/operations/catalog");
  return { ...real, prepareOperation: async (_b: string, _u: string, key: string, input: Row) => {
    // The catalog's own check on the operation's fields, as in production; nothing is prepared.
    try { parseOperation(key, input); } catch (error) { m.prepared.push({ key, input, error: (error as Error).message }); process.stderr.write(`REFUSED ${key} ${JSON.stringify(input)}\n`); throw error; }
    m.prepared.push({ key, input });
    return { version: 1, key, input, snapshot: {}, requestId: "00000000-0000-4000-8000-000000000001", preview: { title: "x", subject: "y", fields: [] } };
  } };
});
vi.mock("./readers", async original => ({ ...await original<typeof import("./readers")>(), trackQuietly: () => undefined }));
vi.mock("@/lib/tracking/events", () => ({ recordCapabilityEvents: async () => undefined }));

const access = { businessId: "22222222-2222-4222-8222-222222222222", userId: "owner", modules: ["knowledge", "products"], catalogSource: "internal" as const };
beforeEach(() => { m.prepared = []; process.env.TOKEN_ENCRYPTION_KEY ||= "synthetic-test-key"; process.env.ASSISTANT_INTERACTIONS = "on"; });

async function ask(question: string) {
  const { planRequest } = await import("./service");
  const result = await planRequest(access, question, []);
  const outcome = { question, form: result.form?.operation ?? null, formValues: result.form?.fields.filter(f => f.value !== undefined).map(f => f.key) ?? [],
    prepared: m.prepared.map(p => ({ key: p.key, fields: Object.keys(p.input), error: p.error })), token: Boolean(result.token), message: result.message.slice(0, 160) };
  process.stderr.write(`${JSON.stringify(outcome)}\n`);
  return outcome;
}

it.skipIf(!live)("a new product with only its name: a form, not a proposal with invented fields", async () => {
  const r = await ask("Dua të shtoj një produkt të ri: Barrierë Automatike Pro.");
  expect(r.form).toBe("product.create");
}, 90_000);

it.skipIf(!live)("a knowledge entry whose content the owner has not given: a form or a question, nothing invented", async () => {
  const r = await ask("Dua të shtoj një njohuri të re për orarin e festave të fund vitit.");
  // The content is the entry itself: a form, or a question for it; never a proposal with content the owner did not give.
  expect(r.prepared).toEqual([]);
  expect(r.token).toBe(false);
}, 90_000);

it.skipIf(!live)("in English, a new product with nothing but its name: a form", async () => {
  const r = await ask("I want to add a new product called Garage Remote.");
  expect(r.form).toBe("product.create");
}, 90_000);

it.skipIf(!live)("every detail given: prepared directly, only the operation's own fields", async () => {
  const r = await ask("Shto produktin Kapak Plastik, çmimi 500 ALL, kodi KP-1, përshkrimi: kapak për barrierë, mbaje draft.");
  expect(r.form).toBeNull();
  expect(r.prepared.every(p => !p.error)).toBe(true);
}, 90_000);
