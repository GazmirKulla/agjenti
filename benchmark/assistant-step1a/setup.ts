/**
 * Step 1a evaluation host. Runs the owner's Assistant planner (planRequest) and its readers on a business's real data,
 * locally, with three edges swapped:
 * - Writes never reach the database: every insert, update, upsert and delete, and every RPC not known to only read, is
 *   refused and listed (eval.writes). A reader or planner that tries to write shows up in the report.
 * - Authorization is a controlled fixture: the session user is the business's own non-admin owner (no password, no JWT;
 *   no owner session was available for this run). Membership is still read from business_users by the real code; the
 *   module RPC, which needs a JWT, answers for that member only. Authorization itself is tested in readers.test.ts.
 * - Capability events are kept in memory, not stored.
 * Model calls go to OpenAI only in paid mode (STEP1A_MODE=paid), through the app's own client; each request and response
 * is recorded (evalState.calls) so both versions are measured the same way, from the wire.
 * The baseline is the same harness in a checkout of f47f0a8a (the search loop without Step 1a), not a mock of this code.
 */
import { vi } from "vitest";
import path from "node:path";

process.loadEnvFile(path.resolve(__dirname, "../../.env.local"));

export const evalState = {
  /** The person the fixture signs in as, per business id. */
  owners: new Map<string, string>(),
  user: null as string | null,
  writes: [] as string[],
  rpcs: [] as string[],
  events: [] as unknown[],
  /** A transformation of the discovery view for the current question (stale, contradictory or injected evidence). */
  findingsOverlay: null as null | ((view: unknown) => unknown),
  learningOverlay: null as null | ((view: unknown) => unknown),
  /** Synthetic rows per table for the current question (proposed actions and their measured outcomes). */
  tableOverlay: null as null | Record<string, Record<string, unknown>[]>,
  calls: [] as { at: number; request: string; status: number; response: unknown }[],
};

/** RPCs that can only read: the functions Postgres declares STABLE or IMMUTABLE (it refuses data changes in them).
 * A VOLATILE function may write, so it is refused in the evaluation, whatever its name. */
const READ_RPCS = new Set(await (async () => {
  const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/pg/query`, { method: "POST", headers: { apikey: process.env.SUPABASE_SERVICE_ROLE_KEY!,
    Authorization: `Bearer ${process.env.SUPABASE_SERVICE_ROLE_KEY}`, "Content-Type": "application/json" },
    body: JSON.stringify({ query: "select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and p.provolatile in ('s','i')" }) });
  if (!response.ok) throw new Error("read_only_functions_unavailable");
  return ((await response.json()) as { proname: string }[]).map(row => row.proname);
})());
const blocked = { data: null, error: { message: "blocked_in_eval", code: "EVAL_BLOCKED" }, count: null, status: 403, statusText: "blocked" };
function refusedBuilder(label: string): unknown {
  evalState.writes.push(label);
  const builder: Record<string, unknown> = {};
  return new Proxy(builder, { get: (_t, key) => key === "then" ? (resolve: (v: unknown) => unknown) => resolve(blocked) : () => builder });
}
/** Answers every read of a table with the synthetic rows (filters are the fixture's own: its rows are this business's). */
function syntheticBuilder(rows: Record<string, unknown>[]): unknown {
  // Every chained call returns the proxy itself (returning its bare target broke the second call: harness defect found 2026-12-11).
  const proxy: unknown = new Proxy({}, { get: (_t, key) => key === "then" ? (resolve: (v: unknown) => unknown) => resolve({ data: rows, error: null })
    : key === "maybeSingle" || key === "single" ? () => Promise.resolve({ data: rows[0] ?? null, error: null })
    : ["insert", "update", "upsert", "delete"].includes(String(key)) ? () => refusedBuilder(`synthetic.${String(key)}`) : () => proxy });
  return proxy;
}
function guard<T extends object>(client: T): T {
  return new Proxy(client, { get(target, key, receiver) {
    const value = Reflect.get(target, key, receiver);
    if (key === "from") return (table: string) => {
      const synthetic = evalState.tableOverlay?.[table];
      if (synthetic) return syntheticBuilder(synthetic);
      const builder = (value as (t: string) => object).call(target, table);
      return new Proxy(builder, { get(b, k, r) {
        if (["insert", "update", "upsert", "delete"].includes(String(k))) return () => refusedBuilder(`${table}.${String(k)}`);
        const v = Reflect.get(b, k, r);
        return typeof v === "function" ? v.bind(b) : v;
      } });
    };
    if (key === "rpc") return (name: string, args?: Record<string, unknown>) => {
      evalState.rpcs.push(name);
      // Needs the caller's JWT in production; in the fixture it answers for the signed-in member's own business.
      if (name === "current_user_module_allowed" || name === "business_module_allowed")
        return Promise.resolve({ data: evalState.user !== null && evalState.owners.get(String(args?.p_business)) === evalState.user, error: null });
      if (READ_RPCS.has(name)) return (value as (n: string, a?: unknown) => unknown).call(target, name, args);
      return refusedBuilder(`rpc.${name}`);
    };
    return typeof value === "function" ? value.bind(target) : value;
  } });
}

vi.mock("@supabase/supabase-js", async original => {
  const actual = await original<typeof import("@supabase/supabase-js")>();
  return { ...actual, createClient: (...args: Parameters<typeof actual.createClient>) => guard(actual.createClient(...args)) };
});
vi.mock("@/lib/tenant/access", async original => ({
  ...await original<typeof import("@/lib/tenant/access")>(),
  getSessionUser: async () => evalState.user ? { id: evalState.user } : null,
}));
vi.mock("@/lib/auth/read-client", async () => {
  const { createServiceSupabase } = await import("@/lib/supabase/service");
  return { authenticatedReadClient: async () => evalState.user ? { db: createServiceSupabase(), user: { id: evalState.user } } : null };
});
vi.mock("@/lib/tracking/events", async original => ({
  ...await original<typeof import("@/lib/tracking/events")>(),
  recordCapabilityEvents: async (events: unknown[]) => { evalState.events.push(...events); },
}));
vi.mock("@/lib/business-assistant/attention-findings-service", async original => {
  const actual = await original<typeof import("@/lib/business-assistant/attention-findings-service")>();
  return { ...actual, loadFindings: async (...args: Parameters<typeof actual.loadFindings>) => {
    const view = await actual.loadFindings(...args);
    return (evalState.findingsOverlay ? evalState.findingsOverlay(view) : view) as typeof view;
  } };
});
// Synthetic evidence (questions.ts FIXTURES): in memory only, for the question that names it; never stored anywhere.
vi.mock("@/lib/business-assistant/learning-service", async original => {
  const actual = await original<typeof import("@/lib/business-assistant/learning-service")>();
  return { ...actual, loadLearning: async (...args: Parameters<typeof actual.loadLearning>) => {
    const view = await actual.loadLearning(...args);
    return (evalState.learningOverlay ? evalState.learningOverlay(view) : view) as typeof view;
  } };
});

/** Every model request and response, in order: the same record for both versions (the harness reads no version's internals). */
const realFetch = globalThis.fetch;
globalThis.fetch = (async (input: RequestInfo | URL, init?: RequestInit) => {
  const url = String(input instanceof Request ? input.url : input);
  const response = await realFetch(input, init);
  if (!url.includes("api.openai.com")) return response;
  let body: unknown = null;
  try { body = await response.clone().json(); } catch { body = null; }
  evalState.calls.push({ at: Date.now(), request: String(init?.body ?? ""), status: response.status, response: body });
  return response;
}) as typeof fetch;
