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
