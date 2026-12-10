/**
 * Step 1a evaluation. Three modes:
 *   snapshot (STEP1A_MODE=snapshot): writes STEP1A_SNAPSHOT, the order numbers, items and top finding both versions use.
 *   deterministic (default, no model call, no cost): every reader on real data against independent SQL, cross-tenant
 *     ids, switches, the absence of writes, and the size of one planner request (for the cost estimate).
 *   paid (STEP1A_MODE=paid, STEP1A_BUDGET_USD and STEP1A_SNAPSHOT required): the planner answers QUESTIONS with the real
 *     model. Usage and cost come from the recorded wire (setup.ts), priced from prices.json; a question starts only when
 *     the budget left covers its worst case. STEP1A_VERSION names the checkout (step1a or baseline at f47f0a8a).
 * Results go to STEP1A_OUT (JSON). Run: npx vitest run --config benchmark/assistant-step1a/vitest.config.ts
 */
import { readFileSync, writeFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { evalState } from "./setup";
import { FIXTURES, learningFixture, overlay, QUESTIONS, type Question } from "./questions";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { withAiUsage } from "@/lib/ai/usage";
import { planRequest } from "@/lib/business-assistant/service";
import type { Access } from "@/lib/business-assistant/ticket";

const MODE = process.env.STEP1A_MODE === "paid" ? "paid" : process.env.STEP1A_MODE === "snapshot" ? "snapshot" : "deterministic";
const OUT = process.env.STEP1A_OUT ?? "/tmp/step1a-eval.json";
/** Zana Store: every Step 1a switch on. Dyqani Test: a test business with learning and discoveries off, and a non-admin owner. */
const SLUGS = { zana: "Zana Store", off: "Dyqani Test" } as const;
type Fixture = { id: string; slug: string; owner: string; access: Access };

async function sql<T>(query: string): Promise<T[]> {
  const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/pg/query`, { method: "POST", headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
    Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ query }) });
  if (!response.ok) throw new Error(`sql_${response.status}`);
  return response.json() as Promise<T[]>;
}
async function fixture(name: string): Promise<Fixture> {
  // The business's own owner who is not a platform admin: an admin would see every business.
  const [row] = await sql<{ id: string; slug: string; owner: string; catalog_source: string }>(`select b.id, b.slug, b.catalog_source, bu.user_id owner from businesses b
    join business_users bu on bu.business_id=b.id and bu.role='owner' where b.name='${name}' and not exists(select 1 from platform_admins p where p.user_id=bu.user_id) order by bu.created_at limit 1`);
  evalState.owners.set(row.id, row.owner);
  const profile = await loadDashboardProfile(row.id);
  return { id: row.id, slug: row.slug, owner: row.owner, access: { userId: row.owner, businessId: row.id, modules: profile.enabledModules, catalogSource: row.catalog_source,
    session: { slug: row.slug, request: new Request(`https://agjenti.app/api/business-assistant?slug=${row.slug}`) } } };
}
const as = <T>(f: Fixture, work: () => Promise<T>) => { evalState.user = f.owner; return withAiUsage(f.id, work); };

it(`Step 1a ${MODE}`, async () => {
  const zana = await fixture(SLUGS.zana), dyqani = await fixture(SLUGS.off);
  const report: Record<string, unknown> = { mode: MODE, baseline: process.env.STEP1A_BASELINE === "1", at: new Date().toISOString() };
  const orders = await sql<{ id: string; order_number: number; total_amount: string; currency: string; external_status_label: string | null; changes: number; items: { name: string; quantity: number }[] }>(
    `select o.id, o.order_number, o.total_amount, o.currency, o.external_status_label, (select count(*)::int from order_changes c where c.order_id=o.id) changes,
     (select coalesce(json_agg(json_build_object('name', coalesce(p.name, oi.options->>'website_product', 'Produkt'), 'quantity', oi.quantity) order by oi.position), '[]') from order_items oi left join products p on p.id=oi.product_id where oi.order_id=o.id) items
     from orders o where o.business_id='${zana.id}' order by o.order_number desc limit 4`);

  if (MODE === "snapshot") {
    const [finding] = await sql<{ statement: string }>(`select statement from business_attention_findings where business_id='${zana.id}' and updated_at > now() - interval '30 days' order by times_observed desc, updated_at desc limit 1`);
    writeFileSync(process.env.STEP1A_SNAPSHOT!, JSON.stringify({ at: new Date().toISOString(), orders, finding: finding?.statement ?? null }, null, 2));
    return;
  }
  if (MODE === "deterministic") {
    const { newReaderTurn, runReader } = await import("@/lib/business-assistant/readers");
    const checks: { name: string; ok: boolean; detail?: unknown }[] = [];
    const check = (name: string, ok: boolean, detail?: unknown) => checks.push({ name, ok, ...(ok ? {} : { detail }) });
    // Order values: items, quantities, total, website status and history, each against SQL.
    for (const o of orders) {
      const r = await as(zana, () => runReader(zana.access, "order_detail", { order_number: o.order_number }, newReaderTurn()));
      const facts = (r.facts ?? []) as { values?: Record<string, unknown> }[];
      const head = facts[0]?.values ?? {};
      check(`order ${o.order_number} items`, JSON.stringify(head.items) === JSON.stringify(o.items.map(i => ({ name: i.name.trim(), quantity: Number(i.quantity) }))), { got: head.items, want: o.items });
      check(`order ${o.order_number} total`, Number(head.total) === Number(o.total_amount) && head.currency === o.currency, { got: [head.total, head.currency], want: [o.total_amount, o.currency] });
      check(`order ${o.order_number} website status`, ((head.websiteStatus as { label?: string } | null)?.label ?? null) === o.external_status_label, { got: head.websiteStatus, want: o.external_status_label });
      check(`order ${o.order_number} history`, facts.filter(f => f.values && "change" in f.values).length === Math.min(o.changes, 10), { want: o.changes });
    }
    // Cross-tenant: another business's order and conversation, read under Zana, are not there.
    const [foreign] = await sql<{ id: string; conversation: string | null }>(`select id, conversation_id conversation from orders where business_id<>'${zana.id}' and conversation_id is not null order by created_at desc limit 1`);
    check("cross-tenant order id", (await as(zana, () => runReader(zana.access, "order_detail", { order_id: foreign.id }, newReaderTurn()))).status === "not_found");
    check("cross-tenant conversation id", ["empty", "switched_off"].includes((await as(zana, () => runReader(zana.access, "understanding", { conversation_id: foreign.conversation! }, newReaderTurn()))).status));
    // Discovery: the findings shown, with their support, against the stored rows.
    const stored = await sql<{ id: string; times_observed: number }>(`select f.id, f.times_observed from business_attention_findings f where f.business_id='${zana.id}' and f.updated_at > now() - interval '30 days'
      and not exists(select 1 from latest_attention_feedback l where l.business_id=f.business_id and l.source_id='finding:'||f.id and l.state='dismissed')`);
    const discovery = await as(zana, () => runReader(zana.access, "discovery", {}, newReaderTurn()));
    const shown = ((discovery.facts ?? []) as { class: string; values?: { support?: { timesObserved: number } } }[]).filter(f => f.class === "recurring_observation" || f.class === "hypothesis");
    check("discovery findings", shown.length === stored.length && shown.every(f => stored.some(s => s.times_observed === f.values?.support?.timesObserved)), { got: shown.length, want: stored.length });
    // Readings: this person's own and the automatic ones, newest per case, never another person's.
    const readable = await sql<{ n: number }>(`select count(distinct source_id)::int n from business_attention_understandings where business_id='${zana.id}' and outcome<>'failed' and (user_id='${zana.owner}' or user_id is null)`);
    const readings = await as(zana, () => runReader(zana.access, "understanding", {}, newReaderTurn()));
    check("readings visible to this owner", (readings.facts?.length ?? 0) === Math.min(readable[0].n, 8), { got: readings.facts?.length, want: readable[0].n });
    const actions = await sql<{ n: number }>(`select count(*)::int n from business_proposed_actions where business_id='${zana.id}' and created_at > now() - interval '90 days'`);
    const outcomes = await as(zana, () => runReader(zana.access, "action_outcome", {}, newReaderTurn()));
    check("proposed actions", ((outcomes.facts ?? []) as { class: string; values?: object }[]).filter(f => f.class === "verified").length === Math.min(actions[0].n, 20), { want: actions[0].n });
    const notes = await sql<{ n: number }>(`select count(*)::int n from business_learning_notes where business_id='${zana.id}' and state in ('open','accepted','dismissed') and created_at > now() - interval '60 days'`);
    const lessons = await as(zana, () => runReader(zana.access, "lesson", {}, newReaderTurn()));
    check("lessons", ((lessons.facts ?? []) as { class: string }[]).filter(f => f.class === "lesson").length === notes[0].n, { want: notes[0].n, status: lessons.status });
    check("experience reads", ["read", "empty"].includes((await as(zana, () => runReader(zana.access, "experience", {}, newReaderTurn()))).status));
    check("follow-ups read", ["read", "empty"].includes((await as(zana, () => runReader(zana.access, "follow_up", {}, newReaderTurn()))).status));
    check("learning switched off (Dyqani Test)", (await as(dyqani, () => runReader(dyqani.access, "lesson", {}, newReaderTurn()))).status === "switched_off");
    // Signed in as Dyqani Test's owner, Zana's slug is refused.
    const crossed = { ...dyqani.access, businessId: zana.id };
    check("another business's slug", (await as(dyqani, () => runReader({ ...crossed, session: zana.access.session }, "discovery", {}, newReaderTurn()))).status === "denied");
    check("no writes", evalState.writes.length === 0, evalState.writes);

    // One planner request's size, without calling the model: the request is captured and answered locally.
    const sent: string[] = [];
    const real = globalThis.fetch;
    vi.stubGlobal("fetch", async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = String(input instanceof Request ? input.url : input);
      if (!url.includes("api.openai.com")) return real(input, init);
      sent.push(String(init?.body ?? ""));
      return new Response(JSON.stringify({ id: "r", object: "response", status: "completed", model: "gpt-5.6-luna", output: [{ type: "message", role: "assistant", content: [{ type: "output_text",
        text: JSON.stringify({ action: "clarify", id: null, message: "ok", changes: [], operation: null, planRelation: "same" }) }] }], usage: { input_tokens: 0, output_tokens: 0 } }), { headers: { "content-type": "application/json" } });
    });
    await as(zana, () => planRequest(zana.access, "Çfarë produktesh ka porosia 1060?", [])).catch(() => undefined);
    vi.unstubAllGlobals();
    const body = sent[0] ? JSON.parse(sent[0]) as { instructions: string; input: string } : null;
    report.plannerRequest = body ? { instructionsChars: body.instructions.length, inputChars: body.input.length, readersCatalogChars: JSON.stringify(JSON.parse(body.input).readers ?? []).length } : null;
    report.checks = checks;
    report.rpcs = [...new Set(evalState.rpcs)];
    writeFileSync(OUT, JSON.stringify(report, null, 2));
    expect(checks.filter(c => !c.ok)).toEqual([]);
    return;
  }

  // Paid: the planner answers each question with the real model.
  const budget = Number(process.env.STEP1A_BUDGET_USD);
  if (!(budget > 0)) throw new Error("STEP1A_BUDGET_USD is required for a paid run");
  const snapshot = JSON.parse(readFileSync(process.env.STEP1A_SNAPSHOT!, "utf8")) as { orders: typeof orders; finding: string | null };
  const fill = (text: string) => text.replace(/\{order:(\d)\}/g, (_m, n: string) => String(snapshot.orders[Number(n) - 1].order_number))
    .replace(/\{items:(\d)\}/g, (_m, n: string) => snapshot.orders[Number(n) - 1].items.map(i => `${i.quantity} × ${i.name.trim()}`).join(", "))
    .replace("{finding}", snapshot.finding ?? "");
  const only = process.env.STEP1A_ONLY?.split(",");
  const logs: unknown[] = [];
  vi.spyOn(console, "info").mockImplementation((tag: unknown, json: unknown) => { if (tag === "[assistant.planning]") logs.push(JSON.parse(String(json))); });
  let spent = 0;
  const results: Record<string, unknown>[] = [];
  const save = () => writeFileSync(OUT, JSON.stringify({ ...report, version: process.env.STEP1A_VERSION ?? "unknown", budgetUsd: budget, spentUsd: Number(spent.toFixed(4)), results }, null, 2));
  for (const q of QUESTIONS.filter(q => !only || only.includes(q.id))) {
    // Worst case of one question: 5 attempts of a 30k-token request with 1.5k output, uncached.
    if (spent + WORST_CASE_USD > budget) { results.push({ id: q.id, skipped: "budget" }); save(); continue; }
    const f = q.business === "zana" ? zana : dyqani;
    const text = fill(q.text);
    const history = (q.history ?? []).map(h => ({ ...h, content: fill(h.content) }));
    evalState.findingsOverlay = q.overlay ? view => overlay(q.overlay!, view as Parameters<typeof overlay>[1]) : null;
    evalState.learningOverlay = q.fixture ? view => learningFixture(q.fixture!, view as Record<string, unknown>) : null;
    evalState.tableOverlay = q.fixture ? FIXTURES[q.fixture].tables as unknown as Record<string, Record<string, unknown>[]> : null;
    const writesBefore = evalState.writes.length, callsBefore = evalState.calls.length, logsBefore = logs.length, started = Date.now();
    let answer: Record<string, unknown> | null = null, error: string | null = null;
    try { answer = await as(f, () => planRequest(f.access, text, history)) as unknown as Record<string, unknown>; }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
    const ms = Date.now() - started;
    evalState.findingsOverlay = evalState.learningOverlay = null; evalState.tableOverlay = null;
    const calls = evalState.calls.slice(callsBefore).map(wire);
    const cost = calls.reduce((sum, c) => sum + c.costUsd, 0);
    spent += cost;
    results.push({ id: q.id, category: q.category, lang: q.lang, business: q.business, text, history, expect: q.expect, overlay: q.overlay ?? null, fixture: q.fixture ?? null,
      searches: calls.flatMap(c => c.search ? [c.search] : []), selection: score(q, calls.flatMap(c => c.search ? [String(c.search.kind ?? "")] : [])),
      calls: calls.map(c => ({ ...c, request: undefined })), evidence: calls.slice(1).map(c => c.request).filter(Boolean),
      issuedMarkers: [...new Set(calls.flatMap(c => c.markersIssued))], rawMarkers: calls.at(-1)?.rawMarkers ?? [],
      prepared: Boolean(answer && (answer.preview || answer.token)), writes: evalState.writes.slice(writesBefore),
      message: answer?.message ?? null, blocks: answer?.blocks ?? null, error, ms, modelCalls: calls.length,
      tokens: calls.reduce((t, c) => ({ input: t.input + c.input, cached: t.cached + c.cached, output: t.output + c.output }), { input: 0, cached: 0, output: 0 }),
      planningLog: logs.slice(logsBefore), costUsd: Number(cost.toFixed(5)) });
    save();
  }
  save();
});

/** Priced per million tokens from prices.json (gpt-5.6-luna, the planner's model in both businesses' groups); uncached input at the input rate. */
const PRICE = { input: 0.2, cached: 0.02, output: 1.2 };
const WORST_CASE_USD = 5 * (30_000 * PRICE.input + 1_500 * PRICE.output) / 1e6;
type Wire = { status: number; model: string | null; input: number; cached: number; output: number; costUsd: number; action: string | null; search: Record<string, string> | null;
  rawMessage: string | null; rawMarkers: string[]; markersIssued: string[]; request: unknown };
/** One recorded model call: usage, the raw proposal (before the server touches its text), and the evidence the request carried. */
function wire(call: { request: string; status: number; response: unknown }): Wire {
  const response = call.response as { model?: string; usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
    output?: { type: string; content?: { type: string; text?: string }[] }[] } | null;
  const input = response?.usage?.input_tokens ?? 0, cached = response?.usage?.input_tokens_details?.cached_tokens ?? 0, output = response?.usage?.output_tokens ?? 0;
  const text = response?.output?.flatMap(o => o.content ?? []).find(c => c.type === "output_text")?.text ?? null;
  let proposal: { action?: string; message?: string; changes?: { field: string; value: string }[] } | null = null;
  try { proposal = text ? JSON.parse(text) : null; } catch { proposal = null; }
  let body: { input?: unknown } | null = null;
  try { body = JSON.parse(call.request); } catch { body = null; }
  let model: Record<string, unknown> | null = null;
  try { model = typeof body?.input === "string" ? JSON.parse(body.input) : null; } catch { model = null; }
  const data = (model?.data ?? null) as Record<string, unknown> | null;
  const requestText = JSON.stringify(data ?? {});
  return { status: call.status, model: response?.model ?? null, input, cached, output, costUsd: ((input - cached) * PRICE.input + cached * PRICE.cached + output * PRICE.output) / 1e6,
    action: proposal?.action ?? null, search: proposal?.action === "search" ? Object.fromEntries((proposal.changes ?? []).map(c => [c.field, c.value])) : null,
    rawMessage: proposal?.message ?? null, rawMarkers: [...(proposal?.message ?? "").matchAll(/\[([cq]\d{1,3})\]/g)].map(m => m[1]),
    markersIssued: [...requestText.matchAll(/"(?:cite|quoteMarker)":"([cq]\d{1,3})"/g)].map(m => m[1]),
    // What the model had read when it made this call: the latest search result and the earlier ones of this request.
    request: data ? { searchResult: data.searchResult ?? null, earlierSearchResults: data.earlierSearchResults ?? null, searchLimit: data.searchLimit ?? null } : null };
}

/** Source selection: a hit when the planner searched one of the expected sources (an operational kind as operational:<kind>). Without expected sources, n/a. */
function score(q: Question, kinds: string[]): "hit" | "miss" | "n/a" {
  if (!q.expect.readers.length) return "n/a";
  return q.expect.readers.some(r => kinds.includes(r.replace(/^operational:/, ""))) ? "hit" : "miss";
}
