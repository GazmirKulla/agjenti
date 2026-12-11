/**
 * The analytics switch, on in memory for the evaluation only: the executor's read of businesses.assistant_analytics
 * answers true with the business's real time zone. Nothing is written; the production column stays as it is (off).
 * Needs the assistant_analytics function in the target database (the Step 1b migration, applied only with approval).
 */
import { vi } from "vitest";

vi.mock("@/lib/supabase/service", async original => {
  const actual = await original<typeof import("@/lib/supabase/service")>();
  return { ...actual, createServiceSupabase: (...args: Parameters<typeof actual.createServiceSupabase>) => {
    const db = actual.createServiceSupabase(...args);
    return new Proxy(db, { get(target, key, receiver) {
      const value = Reflect.get(target, key, receiver);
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
