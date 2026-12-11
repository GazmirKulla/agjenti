/**
 * Step 1b evaluation edges, on top of the Step 1a host (writes refused, non-admin owner fixture):
 * - The analytics switch is on in memory only: the executor's read of businesses.assistant_analytics answers true with
 *   the business's real time zone. Nothing is written; the production column does not exist yet.
 * - With STEP1B_ANALYTICS_CONTAINER, assistant_analytics runs in that ISOLATED database (a local container with the production
 *   schema, the Step 1b migration and a de-identified copy of the business's rows), as service_role. Without it, the
 *   function runs in production (read-only; only once the migration is applied there).
 *   Parameters go in as psql variables, never spliced into SQL text. Every other read is the Step 1a host's.
 */
import { vi } from "vitest";
import { execFileSync } from "node:child_process";

export const ANALYTICS_CONTAINER = process.env.STEP1B_ANALYTICS_CONTAINER ?? "";

/** Runs SQL in the isolated container as `role`, with psql variables; returns stdout or throws with the database's message. */
export function isolatedSql(sql: string, vars: Record<string, string> = {}, role = "service_role"): string {
  if (!ANALYTICS_CONTAINER) throw new Error("STEP1B_ANALYTICS_CONTAINER is not set");
  const args = ["exec", "-i", ANALYTICS_CONTAINER, "psql", "-X", "-qAt", "-v", "ON_ERROR_STOP=1", "-U", "supabase_admin", "-d", "postgres",
    ...Object.entries(vars).flatMap(([k, v]) => ["-v", `${k}=${v}`])];
  return execFileSync("docker", args, { input: `set role ${role};\n${sql}`, encoding: "utf8", stdio: ["pipe", "pipe", "pipe"], maxBuffer: 64 << 20 }).trim();
}

function isolatedAnalytics(params: Record<string, unknown>) {
  try {
    const out = isolatedSql("select public.assistant_analytics(:'b'::uuid, :'m', :'f'::timestamptz, :'t'::timestamptz, :'tz', nullif(:'g', ''), :'fl'::jsonb, nullif(:'s', ''), :'l'::int);", {
      b: String(params.p_business), m: String(params.p_metric), f: String(params.p_from), t: String(params.p_to), tz: String(params.p_timezone),
      g: String(params.p_group ?? ""), fl: JSON.stringify(params.p_filters ?? {}), s: String(params.p_sort ?? ""), l: String(params.p_limit) });
    return { data: JSON.parse(out), error: null };
  } catch (e) {
    const stderr = String((e as { stderr?: unknown }).stderr ?? e);
    return { data: null, error: { message: /ERROR:\s+(\S+)/.exec(stderr)?.[1] ?? "isolated_failed" } };
  }
}

vi.mock("@/lib/supabase/service", async original => {
  const actual = await original<typeof import("@/lib/supabase/service")>();
  return { ...actual, createServiceSupabase: (...args: Parameters<typeof actual.createServiceSupabase>) => {
    const db = actual.createServiceSupabase(...args);
    return new Proxy(db, { get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
      if (key === "rpc") return (name: string, params?: Record<string, unknown>) => {
        // Without an isolated container (after the migration is applied), the function runs where every other read does.
        if (name !== "assistant_analytics" || !ANALYTICS_CONTAINER) return (value as (n: string, p?: unknown) => unknown).call(target, name, params);
        const result = Promise.resolve(isolatedAnalytics(params ?? {}));
        return { abortSignal: () => result, then: result.then.bind(result) };
      };
      if (key !== "from") return typeof value === "function" ? value.bind(target) : value;
      return (table: string) => {
        const builder = (value as (t: string) => Record<string, unknown>).call(target, table);
        if (table !== "businesses") return builder;
        return new Proxy(builder, { get(b, k, r) {
          const v = Reflect.get(b, k, r);
          if (k !== "select") return typeof v === "function" ? v.bind(b) : v;
          return (columns: string, ...rest: unknown[]) => {
            if (columns !== "timezone,assistant_analytics") return (v as (...a: unknown[]) => unknown).call(b, columns, ...rest);
            const chain = (v as (...a: unknown[]) => Record<string, unknown>).call(b, "timezone");
            const on = (result: { data: Record<string, unknown> | null; error: unknown }) => ({ ...result, data: result.data ? { ...result.data, assistant_analytics: true } : null });
            return new Proxy(chain, { get(c, ck, cr) {
              const cv = Reflect.get(c, ck, cr);
              if (ck === "maybeSingle") return () => (cv as () => Promise<{ data: Record<string, unknown> | null; error: unknown }>).call(c).then(on);
              return typeof cv === "function" ? (...a: unknown[]) => { const next = (cv as (...x: unknown[]) => unknown).apply(c, a); return next === c ? cr : next; } : cv;
            } });
          };
        } });
      };
    } });
  } };
});
