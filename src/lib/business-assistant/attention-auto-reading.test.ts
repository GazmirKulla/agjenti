import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AttentionItem } from "./attention-model";
import type { Candidate } from "./attention-auto-reading";

/** A chainable stand-in for the Supabase query builder: records each query and answers through `handle`. */
type Query = { table: string; filters: [string, string, unknown][]; head?: boolean };
let handle: (query: Query) => { data?: unknown; count?: number | null; error: unknown };
const queries: Query[] = [];
function client() {
  return {
    rpc: vi.fn(async () => ({ data: true, error: null })),
    from(table: string) {
      const query: Query = { table, filters: [] };
      queries.push(query);
      const answer = () => Promise.resolve(handle(query));
      const record = (op: string) => (column: string, value: unknown) => { query.filters.push([op, column, value]); return builder; };
      const builder: Record<string, unknown> = {
        select: (_columns: string, options?: { head?: boolean }) => { query.head = options?.head; return builder; },
        order: () => builder, limit: () => builder,
        range: (from: number, to: number) => { query.filters.push(["range", String(from), to]); return builder; }, eq: record("eq"), neq: record("neq"), is: record("is"), in: record("in"), gte: record("gte"), or: record("or"),
        maybeSingle: answer, single: answer,
        then: (resolve: (v: unknown) => unknown, reject: (e: unknown) => unknown) => answer().then(resolve, reject),
      };
      return builder;
    },
  };
}
const service = client();
const viewer = client();
const readDetectors = vi.fn();
const readCase = vi.fn();
const caseState = vi.fn();
const recordSystem = vi.fn(async () => undefined);
vi.mock("@/lib/supabase/service", () => ({ createServiceSupabase: () => service }));
vi.mock("@/lib/tracking/system-events", () => ({ recordSystem }));
vi.mock("@/lib/ai/prompts/files", () => ({ prompt: () => "instructions v1" }));
vi.mock("./attention-detectors", () => ({ readDetectors }));
vi.mock("./attention-understanding-service", async () => {
  const actual = await vi.importActual<typeof import("./attention-understanding-service")>("./attention-understanding-service");
  return { ...actual, readCase, caseState };
});
const { selectForReading, runAutomaticReadings, readyReading, rotation, holdoutArm, AUTO_DAILY_LIMIT, AUTO_PER_RUN } = await import("./attention-auto-reading");
const { attentionFingerprint } = await import("./attention");
const { shownContextVersion } = await import("@/lib/orchestration/business-context");

const NOW = Date.parse("2026-12-07T12:00:00Z");
const uuid = (n: number) => `00000000-0000-0000-0000-${String(n).padStart(12, "0")}`;
const item = (n: number, kind: AttentionItem["kind"], since: string, severity: AttentionItem["severity"] = "normal"): AttentionItem => ({
  id: `${kind === "stalled_order" ? "order" : kind === "waiting_lead" ? "lead" : "unanswered"}:${uuid(n)}`, kind, title: "t", detail: "d", href: "/",
  action: "Hap", evidence: { objectId: uuid(n), since }, severity });
const candidate = (it: AttentionItem, basedOn: string | null = `m-${it.id}`): Candidate => ({ item: it, conversationId: it.evidence!.objectId, flaggedOrderId: null, basedOn });
const all = ["waiting_lead", "unanswered_customer", "stalled_order"] as const;
const select = (candidates: ReturnType<typeof candidate>[], input: Partial<Parameters<typeof selectForReading>[1]> = {}) =>
  selectForReading(candidates, { kinds: [...all], feedback: [], settled: new Set(), room: AUTO_DAILY_LIMIT, now: NOW, arm: () => "treatment", ...input }).map(c => c.item.id);

describe("the pilot's holdout", () => {
  it("never reads an item of the control arm, and the arm is fixed by the item's id", () => {
    const items = Array.from({ length: 40 }, (_, n) => candidate(item(n + 1, "unanswered_customer", "2026-12-05T10:00:00Z")));
    const arms = items.map(c => holdoutArm(c.item.id));
    expect(arms.filter(a => a === "control").length).toBeGreaterThan(5);
    expect(arms.filter(a => a === "treatment").length).toBeGreaterThan(5);
    expect(items.map(c => holdoutArm(c.item.id))).toEqual(arms);
    const chosen = selectForReading(items, { kinds: [...all], feedback: [], settled: new Set(), room: 40, now: NOW });
    expect(chosen.length).toBeGreaterThan(0);
    expect(chosen.every(c => holdoutArm(c.item.id) === "treatment")).toBe(true);
  });
  it("matches attention_holdout_arm in SQL (the first byte of md5 of the id)", () => {
    // Known values, computed with Python's hashlib for the same ids as the SQL harness.
    expect(holdoutArm(`unanswered:${uuid(7)}`)).toBe("control");
    expect(holdoutArm(`unanswered:${uuid(8)}`)).toBe("treatment");
    expect(holdoutArm(`order:${uuid(1)}`)).toBe("control");
    expect(holdoutArm(`order:${uuid(2)}`)).toBe("treatment");
  });
});

describe("which flagged items the server reads by itself", () => {
  const lead = item(1, "waiting_lead", "2026-12-05T10:00:00Z");
  const old = item(2, "unanswered_customer", "2026-12-04T10:00:00Z");
  const urgent = item(3, "unanswered_customer", "2026-12-06T10:00:00Z", "urgent");
  const order = item(4, "stalled_order", "2026-12-01T10:00:00Z");

  it("reads a channel window that is closing first, then the item that has waited longest", () => {
    expect(select([lead, old, urgent].map(it => candidate(it)))).toEqual([urgent.id, old.id, lead.id]);
  });

  it("reads only the kinds switched on for the business", () => {
    expect(select([lead, old, order].map(it => candidate(it)), { kinds: ["stalled_order"] })).toEqual([order.id]);
  });

  it("does not read an item an owner dismissed while it is unchanged, or snoozed until later", () => {
    const feedback = [
      { source_id: lead.id, state: "dismissed", fingerprint: attentionFingerprint(lead), snoozed_until: null, created_at: "2026-12-07T08:00:00Z" },
      { source_id: old.id, state: "snoozed", fingerprint: attentionFingerprint(old), snoozed_until: "2026-12-08T08:00:00Z", created_at: "2026-12-07T08:00:00Z" },
      { source_id: urgent.id, state: "snoozed", fingerprint: attentionFingerprint(urgent), snoozed_until: "2026-12-07T09:00:00Z", created_at: "2026-12-07T08:00:00Z" },
    ];
    expect(select([lead, old, urgent].map(it => candidate(it)), { feedback })).toEqual([urgent.id]);
  });

  it("reads a situation once: not when its newest message was already read or claimed, nor without a conversation or message", () => {
    const fresh = candidate(old, "m-new");
    expect(select([candidate(lead), fresh, candidate(urgent, null), { ...candidate(order), conversationId: null }],
      { settled: new Set([`${lead.id}|m-${lead.id}`, `${old.id}|m-old`]) })).toEqual([old.id]);
  });

  it("stays inside the day's remaining room and the per-run limit", () => {
    const many = Array.from({ length: 8 }, (_, n) => candidate(item(10 + n, "unanswered_customer", `2026-12-0${1 + (n % 6)}T10:00:00Z`)));
    expect(select(many)).toHaveLength(AUTO_PER_RUN);
    expect(select(many, { room: 1 })).toHaveLength(1);
    expect(select(many, { room: 0 })).toEqual([]);
  });

  it("ignores items that are not a detector's", () => {
    expect(select([candidate({ ...lead, kind: "workflow" })])).toEqual([]);
  });
});

describe("the scheduled run", () => {
  const unanswered = (n: number, severity: AttentionItem["severity"] = "normal") => item(n, "unanswered_customer", `2026-12-0${n}T10:00:00Z`, severity);
  let readToday: number;
  let detected: AttentionItem[];
  beforeEach(() => {
    queries.length = 0; readToday = 0; detected = [unanswered(1), unanswered(2, "urgent")];
    readDetectors.mockReset().mockImplementation(async () => ({ revision: 1, runs: [{ kind: "unanswered_customer", result: { items: detected } }] }));
    readCase.mockReset().mockResolvedValue({ understanding: { outcome: "no_action_needed" } });
    recordSystem.mockClear();
    handle = query => {
      if (query.table === "businesses") return { data: [{ id: "b1", slug: "s", attention_auto_reading: ["unanswered_customer"] }], error: null };
      if (query.table === "messages") return { data: { id: `m-${query.filters.find(f => f[1] === "conversation_id")?.[2]}` }, error: null };
      if (query.table === "business_attention_understandings" && query.head) return { count: readToday, error: null };
      return { data: [], error: null };
    };
  });

  it("reads only businesses with 2A on and kinds chosen, urgent first, as the server and under the automatic budget", async () => {
    const totals = await runAutomaticReadings(NOW);
    expect(queries[0].filters).toEqual(expect.arrayContaining([["eq", "attention_understanding", true], ["neq", "attention_auto_reading", "{}"]]));
    expect(readCase.mock.calls.map(([r]) => r.sourceId)).toEqual([`unanswered:${uuid(2)}`, `unanswered:${uuid(1)}`]);
    expect(readCase.mock.calls[0][0]).toMatchObject({ origin: "automatic", userId: null, budget: { scope: "attention.auto" }, conversationId: uuid(2) });
    expect(totals).toMatchObject({ businesses: 1, read: 2, failed: 0 });
    expect(recordSystem).toHaveBeenCalledWith("system.attention_auto_reading", "completed", expect.objectContaining({ businessId: "b1", ref: "2/2" }));
  });

  it("reads nothing once the business has had its readings for the day", async () => {
    readToday = AUTO_DAILY_LIMIT;
    await runAutomaticReadings(NOW);
    expect(readCase).not.toHaveBeenCalled();
  });

  it("stops reading for the business when the day's budget is spent", async () => {
    readCase.mockResolvedValue({ understanding: { outcome: "failed", failure: "budget_exhausted" } });
    const totals = await runAutomaticReadings(NOW);
    expect(readCase).toHaveBeenCalledTimes(1);
    expect(totals).toMatchObject({ read: 0, failed: 1 });
  });

  it("records a business it could not check as failed with its cause, and goes on", async () => {
    readDetectors.mockRejectedValueOnce(Error("attention_configuration_unavailable"));
    const totals = await runAutomaticReadings(NOW);
    expect(totals).toMatchObject({ failed: 1, read: 0 });
    expect(recordSystem).toHaveBeenCalledWith("system.attention_auto_reading", "failed", expect.objectContaining({ reason: "attention_configuration_unavailable" }));
  });
});

describe("no business is left out for good", () => {
  const businesses = Array.from({ length: 250 }, (_, n) => ({ id: uuid(1000 + n) }));
  it("starts one business further each hour, so each of n businesses is first within n runs", () => {
    const firsts = new Set(Array.from({ length: businesses.length }, (_, hour) => rotation(businesses, NOW + hour * 3_600_000)[0].id));
    expect(firsts.size).toBe(businesses.length);
    expect(rotation(businesses, NOW)).toHaveLength(250);
    expect(new Set(rotation(businesses, NOW).map(b => b.id)).size).toBe(250);
    expect(rotation([], NOW)).toEqual([]);
  });

  it("reads every page of enabled businesses, not only the first", async () => {
    const page = (from: number, size: number) => Array.from({ length: size }, (_, n) => ({ id: uuid(from + n), slug: "s", attention_auto_reading: ["unanswered_customer"] }));
    readDetectors.mockReset().mockResolvedValue({ revision: 1, runs: [] });
    queries.length = 0;
    handle = query => query.table === "businesses"
      ? { data: query.filters.some(([op, from]) => op === "range" && from === "0") ? page(0, 1000) : page(1000, 7), error: null }
      : { data: [], error: null };
    const totals = await runAutomaticReadings(NOW);
    expect(queries.filter(q => q.table === "businesses")).toHaveLength(2);
    expect(totals.businesses + totals.deferred).toBe(1007);
  });

  it("does nothing, and records no failure, where the setting does not exist yet", async () => {
    recordSystem.mockClear(); readDetectors.mockReset();
    handle = () => ({ data: null, error: { code: "42703" } });
    expect(await runAutomaticReadings(NOW)).toMatchObject({ installed: false, failed: 0 });
    expect(readDetectors).not.toHaveBeenCalled();
    expect(recordSystem).not.toHaveBeenCalled();
  });
});

describe("the ready reading shown when the owner opens an item", () => {
  const SOURCE = `unanswered:${uuid(5)}`;
  type Sources = Parameters<typeof shownContextVersion>[0];
  const facts = (over: { instructions?: string; dress?: string; bag?: string; dropDress?: boolean } = {}) => ({
    agent: { instructions: over.instructions ?? "Ktheje porosinë brenda 14 ditëve.", communication: { tone: "i ngrohtë" } },
    grounding: {
      products: { status: "complete", total: 2, records: [
        ...(over.dropDress ? [] : [{ id: "dress", name: "Fustan blu", price: over.dress ?? "3500 ALL" }]),
        { id: "bag", name: "Çantë", price: over.bag ?? "4200 ALL" }] },
      services: { status: "complete", total: 0, records: [] },
      knowledge: { status: "complete", total: 1, records: [{ id: "k1", title: "Kthimet", body: "14 ditë", live_source: null }] },
    },
    process: null, business: { name: "Dyqani", timezone: "Europe/Tirane", public_profile: {} }, pins: [], profileMemory: undefined,
  }) as unknown as Sources;
  // The reading was shown the dress and the returns knowledge, not the bag.
  const shown = ["instructions", "product:dress", "knowledge:k1"];
  const reading = { outcome: "action_recommended", action_id: "create_order", action_label: "Hap porosinë", action_href: "/b/s/inbox/x", reason: "Klienti do ta blejë.",
    evidence: "E dua", need: null, missing: null, basis: [], based_on: "m-new", created_at: "2026-12-07T11:00:00Z",
    context_scope: { conversation: "conv-1", ...shownContextVersion(facts(), shown) } };
  let switchedOn: boolean;
  let stored: unknown;
  beforeEach(() => {
    queries.length = 0; switchedOn = true; stored = reading;
    viewer.rpc.mockReset().mockResolvedValue({ data: true, error: null });
    caseState.mockReset().mockResolvedValue({ conversationHash: "conv-1", sources: facts(), liveFacts: [] });
    handle = query => query.table === "businesses" ? { data: { attention_understanding: switchedOn, slug: "s" }, error: null }
      : query.table === "messages" ? { data: { id: "m-new" }, error: null }
      : { data: stored, error: null };
  });
  const ready = () => readyReading(viewer as never, "b1", SOURCE, uuid(5));

  it("shows the server's reading of the conversation's newest message while what it rested on is unchanged", async () => {
    expect(await ready()).toMatchObject({ origin: "automatic", basedOn: "m-new", understanding: { outcome: "action_recommended", action: { id: "create_order" } } });
    const read = queries.find(q => q.table === "business_attention_understandings")!;
    expect(read.filters).toEqual(expect.arrayContaining([["is", "user_id", null], ["eq", "source_id", SOURCE], ["eq", "based_on", "m-new"],
      ["eq", "contract", "attention-understanding-3"], ["neq", "outcome", "failed"]]));
    expect(viewer.rpc).toHaveBeenCalledWith("current_user_module_allowed", { p_business: "b1", p_module: "orders" });
    expect(caseState.mock.calls[0][0]).toMatchObject({ businessId: "b1", conversationId: uuid(5), kind: "unanswered_customer" });
  });

  it("keeps it when only a record the reading was not shown changed", async () => {
    caseState.mockResolvedValue({ conversationHash: "conv-1", sources: facts({ bag: "3000 ALL" }), liveFacts: [] });
    expect(await ready()).toMatchObject({ origin: "automatic" });
  });

  it("does not show it once a shown price, the instructions or a shown record's presence changed", async () => {
    for (const changed of [facts({ dress: "2900 ALL" }), facts({ instructions: "Nuk pranojmë kthime." }), facts({ dropDress: true })]) {
      caseState.mockResolvedValue({ conversationHash: "conv-1", sources: changed, liveFacts: [] });
      expect(await ready()).toEqual({ stale: true });
    }
  });

  it("does not show it once the conversation's facts, offered steps or model changed, or when they cannot be read", async () => {
    caseState.mockResolvedValue({ conversationHash: "conv-2", sources: facts(), liveFacts: [] });
    expect(await ready()).toEqual({ stale: true });
    caseState.mockResolvedValue(null);
    expect(await ready()).toEqual({ stale: true });
  });

  it("shows nothing, and does not fail the item's detail, before the 2B migration (no context_scope column)", async () => {
    handle = query => query.table === "businesses" ? { data: { attention_understanding: true, slug: "s" }, error: null }
      : query.table === "messages" ? { data: { id: "m-new" }, error: null }
      : { data: null, error: { code: "42703", message: "column business_attention_understandings.context_scope does not exist" } };
    expect(await ready()).toBeNull();
    expect(caseState).not.toHaveBeenCalled();
  });

  it("does not show a reading stored without what it was shown", async () => {
    stored = { ...reading, context_scope: null };
    expect(await ready()).toEqual({ stale: true });
  });

  it("does not show a stored live value that changed for shown knowledge", async () => {
    stored = { ...reading, context_scope: { conversation: "conv-1", ...shownContextVersion(facts(), shown, [{ knowledgeId: "k1", value: "14 ditë" } as never]) } };
    caseState.mockResolvedValue({ conversationHash: "conv-1", sources: facts(), liveFacts: [{ knowledgeId: "k1", value: "30 ditë" }] });
    expect(await ready()).toEqual({ stale: true });
  });

  it("hides a reading whose step this person may not open", async () => {
    viewer.rpc.mockResolvedValue({ data: false, error: null });
    expect(await ready()).toBeNull();
  });

  it("shows nothing once 2A is switched off, without a conversation, or when no reading exists", async () => {
    switchedOn = false;
    expect(await ready()).toBeNull();
    switchedOn = true;
    expect(await readyReading(viewer as never, "b1", SOURCE, null)).toBeNull();
    stored = null;
    expect(await ready()).toBeNull();
    expect(caseState).not.toHaveBeenCalled();
  });
});
