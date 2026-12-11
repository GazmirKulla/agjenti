/**
 * Step 1b evaluation. assistant_analytics runs in an isolated database (STEP1B_ANALYTICS_CONTAINER: the production schema,
 * the Step 1b migration, a de-identified copy of the business's rows; switch-on.ts), never in production; every other read
 * is production, read-only, with every write refused (Step 1a setup.ts). The switch is on in memory only.
 *
 *   deterministic (default, no model call, no cost): the analytics reader on Zana's real orders, customers and messages
 *     against independent SQL by local calendar date, a cross-tenant product id, the absence of writes.
 *   paid (STEP1B_MODE=paid, STEP1B_BUDGET_USD required): the planner answers QUESTIONS with the real model. Query selection
 *     is graded automatically (any expected query whose listed fields all match one the planner ran); the answers are graded
 *     by reading them (C correct · P partial · R right refusal/clarification · X refusal although data exists · U number or
 *     claim not in the facts · T technical failure), reported apart from calculation accuracy.
 * Results go to STEP1B_OUT (JSON). Run: npx vitest run --config benchmark/assistant-step1b/vitest.config.ts
 */
import { writeFileSync } from "node:fs";
import { expect, it, vi } from "vitest";
import { evalState } from "../assistant-step1a/setup";
import { isolatedSql } from "./switch-on";
import { QUESTIONS, type Question } from "./questions";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { withAiUsage } from "@/lib/ai/usage";
import { planRequest } from "@/lib/business-assistant/service";
import type { Access } from "@/lib/business-assistant/ticket";

const MODE = process.env.STEP1B_MODE === "paid" ? "paid" : "deterministic";
const OUT = process.env.STEP1B_OUT ?? "step1b-eval.json";
type Fixture = { id: string; slug: string; owner: string; timezone: string; access: Access };

async function sql<T>(query: string): Promise<T[]> {
  const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/pg/query`, { method: "POST", headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
    Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json" }, body: JSON.stringify({ query }) });
  if (!response.ok) throw new Error(`sql_${response.status}`);
  return response.json() as Promise<T[]>;
}
async function fixture(name: string): Promise<Fixture> {
  const [row] = await sql<{ id: string; slug: string; owner: string; catalog_source: string; timezone: string }>(`select b.id, b.slug, b.catalog_source, b.timezone, bu.user_id owner from businesses b
    join business_users bu on bu.business_id=b.id and bu.role='owner' where b.name='${name}' and not exists(select 1 from platform_admins p where p.user_id=bu.user_id) order by bu.created_at limit 1`);
  evalState.owners.set(row.id, row.owner);
  const profile = await loadDashboardProfile(row.id);
  return { id: row.id, slug: row.slug, owner: row.owner, timezone: row.timezone, access: { userId: row.owner, businessId: row.id, modules: profile.enabledModules, catalogSource: row.catalog_source,
    session: { slug: row.slug, request: new Request(`https://agjenti.app/api/business-assistant?slug=${row.slug}`) } } };
}
const as = <T>(f: Fixture, work: () => Promise<T>) => { evalState.user = f.owner; return withAiUsage(f.id, work); };

it(`Step 1b ${MODE}`, async () => {
  const isolated = Boolean(process.env.STEP1B_ANALYTICS_CONTAINER);
  /** Independent reference SQL where the analytics function reads: the isolated copy, or production. */
  const ref = async <T>(query: string): Promise<T[]> => isolated
    ? JSON.parse(isolatedSql(`select coalesce(json_agg(r), '[]') from (${query}) r;`, {}, "postgres")) as T[] : sql<T>(query);
  const [{ exists }] = isolated ? [{ exists: isolatedSql("select exists(select 1 from pg_proc where proname='assistant_analytics');") === "t" }]
    : await sql<{ exists: boolean }>("select exists(select 1 from pg_proc where proname='assistant_analytics') as exists");
  if (!exists) throw new Error("assistant_analytics is not in the target database");
  const zana = await fixture("Zana Store");
  const report: Record<string, unknown> = { mode: MODE, at: new Date().toISOString() };
  const { newReaderTurn, runReader } = await import("@/lib/business-assistant/readers");
  const read = (args: Record<string, unknown>) => as(zana, () => runReader(zana.access, "analytics", args, newReaderTurn()));
  const values = (r: Awaited<ReturnType<typeof read>>) => ((r.facts ?? []) as { values?: Record<string, unknown> }[])[0]?.values ?? {};

  if (MODE === "deterministic") {
    const checks: { name: string; ok: boolean; detail?: unknown }[] = [];
    const check = (name: string, ok: boolean, detail?: unknown) => checks.push({ name, ok, ...(ok ? {} : { detail }) });
    const tz = zana.timezone.replace(/'/g, "");
    // Independent reference: counted orders by local calendar date (not the half-open instants the reader sends).
    const local = (first: string, last: string) => `business_id='${zana.id}' and status in ('confirmed','submitted') and (created_at at time zone '${tz}')::date between ${first} and ${last} and created_at < now()`;
    const month = `date_trunc('month', now() at time zone '${tz}')::date`, lastMonth = `(date_trunc('month', now() at time zone '${tz}') - interval '1 month')::date`;
    const [counts] = await ref<{ this_month: number; last_month: number }>(`select (select count(*)::int from orders where ${local(month, `(${month} + interval '1 month' - interval '1 day')::date`)}) this_month,
      (select count(*)::int from orders where ${local(lastMonth, `(${month} - interval '1 day')::date`)}) last_month`);
    check("orders.count this_month", values(await read({ metric: "orders.count", period: "this_month" })).total === counts.this_month, { want: counts.this_month });
    const compared = values(await read({ metric: "orders.count", period: "last_month", compare: "previous_period" }));
    check("orders.count last_month", compared.total === counts.last_month, { got: compared.total, want: counts.last_month });
    const value = await ref<{ currency: string; value: string; n: number }>(`select currency, sum(total_amount)::text value, count(*)::int n from orders where ${local(lastMonth, `(${month} - interval '1 day')::date`)} and total_amount is not null group by 1 order by 1`);
    const got = values(await read({ metric: "orders.value", period: "last_month" })).total as { currency: string; value: number }[];
    check("orders.value last_month per currency", JSON.stringify(got.map(g => [g.currency, g.value])) === JSON.stringify(value.map(v => [v.currency, Number(v.value)])), { got, want: value });
    const units = await ref<{ id: string | null; q: string }>(`select i.product_id id, sum(i.quantity)::text q from order_items i join orders o on o.id=i.order_id where o.${local(lastMonth, `(${month} - interval '1 day')::date`)} group by 1 order by 2 desc`);
    const ranked = (values(await read({ metric: "items.units", period: "last_month", group_by: "product", sort: "value_desc", limit: 20 })).groups as { lines: { rows: { value: number }[] }[] } | undefined)?.lines[0]?.rows ?? [];
    check("items.units ranking values", JSON.stringify(ranked.map(r => r.value)) === JSON.stringify(units.slice(0, 20).map(u => Number(u.q)).sort((a, b) => b - a)), { got: ranked, want: units });
    const [inbound] = await ref<{ n: number }>(`select count(*)::int n from messages where business_id='${zana.id}' and direction='inbound' and source='customer' and (created_at at time zone '${tz}')::date between ${lastMonth} and (${month} - interval '1 day')::date`);
    check("messages.inbound last_month", values(await read({ metric: "messages.inbound", period: "last_month" })).total === inbound.n, { want: inbound.n });
    const [{ foreign }] = await sql<{ foreign: string }>(`select id foreign from products where business_id<>'${zana.id}' limit 1`);
    check("cross-tenant product id", (await read({ metric: "items.units", period: "last_month", product_id: foreign })).status === "not_found");
    check("payment not recorded", (await read({ metric: "payments.collected", period: "this_month" })).status === "not_recorded");
    check("no writes", evalState.writes.filter(w => w !== "rpc.record_ai_usage").length === 0, evalState.writes);
    report.checks = checks;
    writeFileSync(OUT, JSON.stringify(report, null, 2));
    expect(checks.filter(c => !c.ok)).toEqual([]);
    return;
  }

  const budget = Number(process.env.STEP1B_BUDGET_USD);
  if (!(budget > 0)) throw new Error("STEP1B_BUDGET_USD is required for a paid run");
  const only = process.env.STEP1B_ONLY?.split(",");
  const logs: unknown[] = [];
  vi.spyOn(console, "info").mockImplementation((tag: unknown, json: unknown) => { if (tag === "[assistant.planning]") logs.push(JSON.parse(String(json))); });
  // What earlier answers in a history said: the true values from the same copy (counted orders, local calendar).
  const tz = zana.timezone.replace(/'/g, "");
  const placed = (from: string, to: string) => `select count(*)::int n from orders where business_id='${zana.id}' and status in ('confirmed','submitted') and created_at >= ${from} and created_at < ${to} and created_at < now()`;
  const start = (unit: string, shift = 0) => `((date_trunc('${unit}', now() at time zone '${tz}') + interval '${shift} ${unit}') at time zone '${tz}')`;
  const truth: Record<string, number> = { orders_this_month: (await ref<{ n: number }>(placed(start("month"), start("month", 1))))[0].n,
    orders_last_week: (await ref<{ n: number }>(placed(start("week", -1), start("week"))))[0].n, orders_this_week: (await ref<{ n: number }>(placed(start("week"), start("week", 1))))[0].n };
  report.truth = truth;
  let spent = Number(process.env.STEP1B_SPENT_USD ?? 0);
  const results: Record<string, unknown>[] = [];
  const save = () => writeFileSync(OUT, JSON.stringify({ ...report, budgetUsd: budget, spentUsd: Number(spent.toFixed(4)), results }, null, 2));
  for (const q of QUESTIONS.filter(q => !only || only.includes(q.id))) {
    if (spent + WORST_CASE_USD > budget) { results.push({ id: q.id, skipped: "budget" }); save(); continue; }
    const history = (q.history ?? []).map(h => ({ ...h, content: h.content.replace(/\{(\w+)\}/g, (_m, k: string) => String(truth[k] ?? "")) }));
    const writesBefore = evalState.writes.length, callsBefore = evalState.calls.length, logsBefore = logs.length, eventsBefore = evalState.events.length, started = Date.now();
    let answer: Record<string, unknown> | null = null, error: string | null = null;
    try { answer = await as(zana, () => planRequest(zana.access, q.text, history)) as unknown as Record<string, unknown>; }
    catch (e) { error = e instanceof Error ? e.message : String(e); }
    const calls = evalState.calls.slice(callsBefore).map(wire);
    const cost = calls.reduce((s, c) => s + c.costUsd, 0);
    spent += cost;
    const searches = calls.flatMap(c => c.search ? [c.search] : []);
    results.push({ id: q.id, lang: q.lang, category: q.category, text: q.text, expect: q.expect, searches, selection: score(q, searches),
      analyticsEvents: evalState.events.slice(eventsBefore).filter(e => (e as { capability?: string }).capability === "assistant.analytics"),
      message: answer?.message ?? null, blocks: answer?.blocks ?? null, error, raw: calls.map(c => c.raw), writes: evalState.writes.slice(writesBefore), ms: Date.now() - started, modelCalls: calls.length,
      models: [...new Set(calls.map(c => c.model))], tokens: calls.reduce((t, c) => ({ input: t.input + c.input, cached: t.cached + c.cached, output: t.output + c.output }), { input: 0, cached: 0, output: 0 }),
      evidence: calls.slice(1).map(c => c.request), planningLog: logs.slice(logsBefore), costUsd: Number(cost.toFixed(5)) });
    save();
  }
  save();
});

/** Priced per million tokens (gpt-5.6-luna, as in Step 1a); uncached input at the input rate. */
const PRICE = { input: 0.2, cached: 0.02, output: 1.2 };
const WORST_CASE_USD = 5 * (32_000 * PRICE.input + 1_500 * PRICE.output) / 1e6;
function wire(call: { request: string; status: number; response: unknown }) {
  const response = call.response as { usage?: { input_tokens?: number; output_tokens?: number; input_tokens_details?: { cached_tokens?: number } };
    output?: { type: string; content?: { type: string; text?: string }[] }[] } | null;
  const input = response?.usage?.input_tokens ?? 0, cached = response?.usage?.input_tokens_details?.cached_tokens ?? 0, output = response?.usage?.output_tokens ?? 0;
  const text = response?.output?.flatMap(o => o.content ?? []).find(c => c.type === "output_text")?.text ?? null;
  let proposal: { action?: string; changes?: { field: string; value: string }[] } | null = null;
  try { proposal = text ? JSON.parse(text) : null; } catch { proposal = null; }
  let data: Record<string, unknown> | null = null;
  try { data = (JSON.parse(JSON.parse(call.request).input) as { data?: Record<string, unknown> }).data ?? null; } catch { data = null; }
  return { model: (call.response as { model?: string } | null)?.model ?? null, status: call.status, input, cached, output, costUsd: ((input - cached) * PRICE.input + cached * PRICE.cached + output * PRICE.output) / 1e6,
    // The proposal as the model wrote it (action, message, choices, changes): for diagnosing a refused proposal.
    raw: proposal ? { action: proposal.action, choices: (proposal as { choices?: unknown }).choices, message: (proposal as { message?: unknown }).message } : text,
    search: proposal?.action === "search" ? Object.fromEntries((proposal.changes ?? []).map(c => [c.field, c.value])) : null,
    request: data ? { searchResult: data.searchResult ?? null, earlierSearchResults: data.earlierSearchResults ?? null } : null };
}
/** A hit when one analytics search matches every field one expected query lists; with no expected query, a hit is no analytics search. */
function score(q: Question, searches: Record<string, string>[]): "hit" | "miss" {
  const analytics = searches.filter(s => s.kind === "analytics");
  if (!q.expect.query.length) return analytics.length ? "miss" : "hit";
  return q.expect.query.some(e => analytics.some(s => Object.entries(e).every(([k, v]) => String(s[k] ?? "") === v))) ? "hit" : "miss";
}
