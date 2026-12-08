import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * An in-memory stand-in for the Supabase query builder that applies the filters a service sends (eq, neq, in, gt,
 * gte, lte) and orders, so state changes in tests are the real ones. Inserts may be refused by a unique rule (23505); missing
 * tables can be simulated (42P01). rpc answers come from the handlers given. Limits are ignored.
 */
export type Row = Record<string, unknown>;
export type MemoryDb = { db: SupabaseClient; store: Record<string, Row[]>; reset(): void };
export function memoryDb(options: {
  unique?: Record<string, (existing: Row, inserted: Row) => boolean>;
  defaults?: Record<string, (rows: Row[]) => Row>;
  rpc?: Record<string, (args: Record<string, unknown>, store: Record<string, Row[]>) => { data: unknown; error?: { code?: string; message?: string } | null }>;
  missing?: Set<string>;
} = {}): MemoryDb {
  const store: Record<string, Row[]> = {};
  const query = (table: string) => {
    const filters: ((row: Row) => boolean)[] = [];
    let op: "select" | "insert" | "update" = "select", values: Row = {}, mode: "many" | "single" | "maybe" = "many";
    const orders: [string, boolean][] = [];
    const run = () => {
      if (options.missing?.has(table)) return { data: null, error: { code: "42P01" } };
      const rows = (store[table] ??= []);
      if (op === "insert") {
        const rule = options.unique?.[table];
        if (rule && rows.some(r => rule(r, values))) return { data: null, error: { code: "23505" } };
        const row = { ...(options.defaults?.[table]?.(rows) ?? {}), ...values };
        rows.push(row);
        return { data: { ...row }, error: null };
      }
      const hit = rows.filter(r => filters.every(f => f(r)));
      for (const [column, ascending] of [...orders].reverse())
        hit.sort((a, b) => (String(a[column]) < String(b[column]) ? -1 : String(a[column]) > String(b[column]) ? 1 : 0) * (ascending ? 1 : -1));
      if (op === "update") for (const r of hit) Object.assign(r, values);
      if (mode === "many") return { data: hit.map(r => ({ ...r })), error: null };
      if (mode === "single" && hit.length !== 1) return { data: null, error: { code: "PGRST116" } };
      return { data: hit[0] ? { ...hit[0] } : null, error: null };
    };
    const chain: Record<string, unknown> = {
      select: () => chain, limit: () => chain,
      order: (column: string, options?: { ascending?: boolean }) => { orders.push([column, options?.ascending !== false]); return chain; },
      insert: (v: Row) => { op = "insert"; values = v; return chain; },
      update: (v: Row) => { op = "update"; values = v; return chain; },
      eq: (c: string, v: unknown) => { filters.push(r => r[c] === v); return chain; },
      neq: (c: string, v: unknown) => { filters.push(r => r[c] !== v); return chain; },
      in: (c: string, v: unknown[]) => { filters.push(r => v.includes(r[c])); return chain; },
      gt: (c: string, v: string) => { filters.push(r => String(r[c]) > v); return chain; },
      gte: (c: string, v: string) => { filters.push(r => String(r[c]) >= v); return chain; },
      lte: (c: string, v: string) => { filters.push(r => String(r[c]) <= v); return chain; },
      single: () => { mode = "single"; return chain; }, maybeSingle: () => { mode = "maybe"; return chain; },
      then: (resolve: (v: unknown) => void, reject?: (e: unknown) => void) => { try { resolve(run()); } catch (e) { reject?.(e); } },
    };
    return chain;
  };
  const db = { from: query, rpc: async (name: string, args: Record<string, unknown>) => {
    if (options.missing?.has(name)) return { data: null, error: { code: "42883" } };
    const handler = options.rpc?.[name];
    return handler ? { error: null, ...handler(args, store) } : { data: true, error: null };
  } } as unknown as SupabaseClient;
  return { db, store, reset: () => { for (const key of Object.keys(store)) delete store[key]; } };
}

/** record_action_outcome as the migration writes it: refuses an unknown action, records only a changed signature. */
export function recordActionOutcome(args: Record<string, unknown>, store: Record<string, Row[]>) {
  const action = (store.business_proposed_actions ?? []).find(a => a.id === args.p_action && a.business_id === args.p_business && ["executed", "uncertain"].includes(String(a.state)));
  if (!action) return { data: null, error: { message: "unknown_action" } };
  const rows = (store.business_action_outcomes ??= []);
  const outcome = args.p_outcome as Row;
  const latest = rows.filter(r => r.action_id === args.p_action).at(-1);
  if (latest?.signature === outcome.signature) return { data: false };
  rows.push({ business_id: args.p_business, action_id: args.p_action, ...outcome, evaluated_at: new Date(Date.now() + rows.length).toISOString() });
  return { data: true };
}

const live = (r: Row) => ["waiting", "ready", "resuming"].includes(String(r.state));
/** ask_owner_for_action as the migration writes it: one live continuation per source; an open offered question is reused.
 * The row carries knowledge_requests { question } as the service's embedded select would return it. */
export function askOwnerForAction(a: Record<string, unknown>, store: Record<string, Row[]>) {
  const existing = (store.knowledge_request_continuations ??= []).find(c => c.source_id === a.p_source_id && live(c));
  if (existing) return { data: { continuationId: existing.id, requestId: existing.request_id, created: false } };
  let requestId = a.p_request as string | null;
  if (!requestId || !(store.knowledge_requests ?? []).some(r => r.id === requestId && r.status === "open")) {
    requestId = `00000000-0000-4000-8000-0000000d${String((store.knowledge_requests ??= []).length + 1).padStart(4, "0")}`;
    store.knowledge_requests.push({ id: requestId, business_id: a.p_business, question: a.p_question, status: "open" });
  }
  const question = store.knowledge_requests.find(r => r.id === requestId)!.question;
  const id = `00000000-0000-4000-8000-0000000c${String(store.knowledge_request_continuations.length + 1).padStart(4, "0")}`;
  store.knowledge_request_continuations.push({ id, business_id: a.p_business, request_id: requestId, source_kind: a.p_source_kind, source_id: a.p_source_id,
    state: "waiting", attempts: 0, result_code: null, result_action_id: null, updated_at: new Date().toISOString(), knowledge_requests: { question } });
  return { data: { continuationId: id, requestId, created: true } };
}

/** claim_action_continuations, without leases or time: ready rows of the business, attempt + 1. */
export function claimActionContinuations(a: Record<string, unknown>, store: Record<string, Row[]>) {
  const due = (store.knowledge_request_continuations ?? []).filter(c => c.business_id === a.p_business && c.state === "ready").slice(0, Number(a.p_limit));
  for (const c of due) Object.assign(c, { state: "resuming", attempts: Number(c.attempts) + 1 });
  return { data: due.map(c => ({ ...c })) };
}

/** finish_action_continuation: fenced by the attempt; "resumed" needs the stored proposal; retries fail past p_max. */
export function finishActionContinuation(a: Record<string, unknown>, store: Record<string, Row[]>) {
  const c = (store.knowledge_request_continuations ?? []).find(r => r.id === a.p_id)!;
  if (c.state !== "resuming" || c.attempts !== a.p_attempt) return { data: c.attempts === a.p_attempt ? c.state : "stale" };
  const result = a.p_result as { status: string; actionId?: string; code?: string };
  if (result.status === "resumed") {
    if (!(store.business_proposed_actions ?? []).some(p => p.id === result.actionId && p.continuation_id === c.id)) return { data: null, error: { message: "result_not_stored" } };
    Object.assign(c, { state: "resumed", result_action_id: result.actionId, result_code: "proposed" });
  } else if (result.status === "concluded") Object.assign(c, { state: "concluded", result_code: result.code });
  else Object.assign(c, Number(c.attempts) >= Number(a.p_max) ? { state: "failed", result_code: result.code } : { state: "ready", result_code: result.code });
  return { data: c.state };
}
