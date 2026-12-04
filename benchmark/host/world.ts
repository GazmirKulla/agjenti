import { AsyncLocalStorage } from "node:async_hooks";

/**
 * The synthetic business a scenario runs against: its database rows and read RPC answers, held in memory.
 * Production code reaches it through the real service client factory (the Supabase SDK is swapped for this client
 * in the benchmark host only), so the isolation guard, the loaders and every query stay the production ones.
 * Reads of tables the scenario did not seed return no rows and are listed, so a scenario's fidelity can be checked.
 */
export type Row = Record<string, unknown>;
export type World = {
  tables: Record<string, Row[]>;
  rpcs: Record<string, (args: Record<string, unknown> | undefined) => unknown>;
  /** Every table and RPC production code read, with the filters it used (for the fidelity report). */
  reads: { kind: "table" | "rpc"; name: string; unsupported?: string }[];
  /** The signed-in user the platform's auth answers with (an owner for the Assistant); none for the customer channel. */
  user?: { id: string };
};

const storage = new AsyncLocalStorage<World>();
export function withWorld<T>(world: World, run: () => Promise<T>): Promise<T> { return storage.run(world, run); }
export function currentWorld(): World {
  const world = storage.getStore();
  if (!world) throw new Error("benchmark_world_missing");
  return world;
}
export function emptyWorld(): World { return { tables: {}, rpcs: {}, reads: [] }; }

type Filter = (row: Row) => boolean;
/** A column, or a column of an embedded row ("products.is_active" reads row.products.is_active). */
const field = (row: Row, column: string): unknown => column.split(".").reduce<unknown>((value, part) => value && typeof value === "object" ? (value as Row)[part] : undefined, row);
const same = (a: unknown, b: unknown) => a === b || (a !== null && a !== undefined && b !== null && b !== undefined && String(a) === String(b));
const listOf = (value: unknown): unknown[] => Array.isArray(value) ? value
  : typeof value === "string" ? value.replace(/^\(|\)$/g, "").split(",").map(part => part.trim().replace(/^"|"$/g, "")) : [value];

/** A PostgREST-like query over the world's rows: the subset of the builder the app uses for reads. */
class Query implements PromiseLike<{ data: unknown; error: null; count: number | null }> {
  private filters: Filter[] = [];
  private ordering: { column: string; ascending: boolean }[] = [];
  private window: { from: number; to: number } | null = null;
  private shape: "many" | "single" | "maybe" = "many";
  private head = false;
  private counted = false;
  private writing: string | null = null;
  constructor(private world: World, private table: string) {}
  private unsupported(what: string) { this.world.reads.push({ kind: "table", name: this.table, unsupported: what }); return this; }
  select(_columns?: string, options?: { count?: string; head?: boolean }) { this.head = Boolean(options?.head); this.counted = Boolean(options?.count); return this; }
  eq(column: string, value: unknown) { this.filters.push(row => same(field(row, column), value)); return this; }
  neq(column: string, value: unknown) { this.filters.push(row => !same(field(row, column), value)); return this; }
  is(column: string, value: unknown) { this.filters.push(row => (field(row, column) ?? null) === value); return this; }
  in(column: string, values: unknown) { const list = listOf(values); this.filters.push(row => list.some(value => same(field(row, column), value))); return this; }
  not(column: string, operator: string, value: unknown) {
    if (operator === "is") this.filters.push(row => (field(row, column) ?? null) !== value);
    else if (operator === "eq") this.filters.push(row => !same(field(row, column), value));
    else if (operator === "in") { const list = listOf(value); this.filters.push(row => !list.some(item => same(field(row, column), item))); }
    else return this.unsupported(`not ${operator}`);
    return this;
  }
  gt(column: string, value: unknown) { this.filters.push(row => String(field(row, column) ?? "") > String(value)); return this; }
  gte(column: string, value: unknown) { this.filters.push(row => String(field(row, column) ?? "") >= String(value)); return this; }
  lt(column: string, value: unknown) { this.filters.push(row => String(field(row, column) ?? "") < String(value)); return this; }
  lte(column: string, value: unknown) { this.filters.push(row => String(field(row, column) ?? "") <= String(value)); return this; }
  contains(column: string, value: unknown) { this.filters.push(row => Array.isArray(field(row, column)) && listOf(value).every(item => (field(row, column) as unknown[]).includes(item))); return this; }
  match(values: Record<string, unknown>) { for (const [column, value] of Object.entries(values)) this.eq(column, value); return this; }
  or(expression: string) { return this.unsupported(`or ${expression.slice(0, 60)}`); }
  filter(column: string, operator: string) { return this.unsupported(`filter ${column} ${operator}`); }
  like(column: string) { return this.unsupported(`like ${column}`); }
  ilike(column: string) { return this.unsupported(`ilike ${column}`); }
  textSearch(column: string) { return this.unsupported(`textSearch ${column}`); }
  order(column: string, options?: { ascending?: boolean }) { this.ordering.push({ column, ascending: options?.ascending !== false }); return this; }
  limit(count: number) { this.window = { from: 0, to: count - 1 }; return this; }
  range(from: number, to: number) { this.window = { from, to }; return this; }
  single() { this.shape = "single"; return this; }
  maybeSingle() { this.shape = "maybe"; return this; }
  abortSignal() { return this; }
  returns() { return this; }
  throwOnError() { return this; }
  // A write reaches here only if the isolation guard let it through, which the guard never does in a benchmark run.
  insert() { this.writing = "insert"; return this; }
  update() { this.writing = "update"; return this; }
  upsert() { this.writing = "upsert"; return this; }
  delete() { this.writing = "delete"; return this; }
  private run() {
    if (this.writing) throw new Error(`benchmark_world_write_refused:${this.table}:${this.writing}`);
    this.world.reads.push({ kind: "table", name: this.table });
    let rows = (this.world.tables[this.table] ?? []).filter(row => this.filters.every(filter => filter(row)));
    for (const { column, ascending } of [...this.ordering].reverse())
      rows = [...rows].sort((a, b) => (String(field(a, column) ?? "") < String(field(b, column) ?? "") ? -1 : String(field(a, column) ?? "") > String(field(b, column) ?? "") ? 1 : 0) * (ascending ? 1 : -1));
    const count = rows.length;
    if (this.window) rows = rows.slice(this.window.from, this.window.to + 1);
    const copy = structuredClone(rows);
    const data = this.head ? null : this.shape === "many" ? copy : copy[0] ?? null;
    return { data, error: null, count: this.counted ? count : null };
  }
  then<A = { data: unknown; error: null; count: number | null }, B = never>(resolve?: ((value: { data: unknown; error: null; count: number | null }) => A | PromiseLike<A>) | null, reject?: ((reason: unknown) => B | PromiseLike<B>) | null): PromiseLike<A | B> {
    return Promise.resolve().then(() => this.run()).then(resolve, reject);
  }
}

/** The client production code gets from createClient in the benchmark host. */
export function worldClient() {
  return {
    from: (table: string) => new Query(currentWorld(), table),
    rpc: (name: string, args?: Record<string, unknown>) => {
      const world = currentWorld();
      world.reads.push({ kind: "rpc", name });
      const handler = world.rpcs[name];
      return Promise.resolve({ data: handler ? structuredClone(handler(args)) : null, error: null });
    },
    auth: { getUser: async () => ({ data: { user: currentWorld().user ?? null }, error: null }) },
    storage: { from: () => ({ createSignedUrl: async () => ({ data: null, error: null }) }) },
    channel: () => ({ on: () => ({ subscribe: () => ({}) }), subscribe: () => ({}) }),
    removeChannel: async () => undefined,
  };
}
