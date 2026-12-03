import { z } from "zod";
import { recordSystem, stepFailure } from "./system-events";

/** What `privilege_drift()` reports: names of database objects, never data. */
const driftContract = z.object({
  functionsOpenToAnon: z.array(z.string()),
  functionsOpenToUsers: z.array(z.string()),
  tablesWithoutRls: z.array(z.string()),
  anonPolicies: z.array(z.string()),
  defaultFunctionGrants: z.boolean(),
});
export type PrivilegeDrift = z.infer<typeof driftContract>;

const CAPABILITY = "system.database_privileges";

/**
 * The code recorded for a drift: one part per kind of opening, with its count ("anon_fn_3,no_rls_1").
 * Empty when nothing is open beyond what the app allows.
 */
export function driftCode(drift: PrivilegeDrift): string {
  const parts: [string, number][] = [
    ["anon_fn", drift.functionsOpenToAnon.length],
    ["user_fn", drift.functionsOpenToUsers.length],
    ["no_rls", drift.tablesWithoutRls.length],
    ["anon_policy", drift.anonPolicies.length],
    ["default_grant", drift.defaultFunctionGrants ? 1 : 0],
  ];
  return parts.filter(([, n]) => n > 0).map(([code, n]) => `${code}_${n}`).join(",");
}

type Rpc = { rpc: (fn: "privilege_drift") => PromiseLike<{ data: unknown; error: unknown }> };

/**
 * Daily: reads what in the production database is open beyond what the app allows and records it in
 * Shëndeti i Agjentit (clean, drift with its code, or unreadable). Returns the names for the job's response.
 */
export async function checkDatabasePrivileges(db: Rpc): Promise<{ status: "clean" | "drift" | "unreadable"; drift?: PrivilegeDrift }> {
  const started = Date.now();
  let drift: PrivilegeDrift;
  try {
    const { data, error } = await db.rpc("privilege_drift");
    if (error) throw error;
    drift = driftContract.parse(data);
  } catch (error) {
    await recordSystem(CAPABILITY, "unreadable", { reason: stepFailure(CAPABILITY, "read", error), durationMs: Date.now() - started });
    return { status: "unreadable" };
  }
  const code = driftCode(drift);
  if (code) await recordSystem(CAPABILITY, "drift", { reason: code.slice(0, 80), durationMs: Date.now() - started });
  else await recordSystem(CAPABILITY, "clean", { durationMs: Date.now() - started });
  return { status: code ? "drift" : "clean", drift };
}
