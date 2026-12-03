import { beforeEach, describe, expect, it, vi } from "vitest";
const recorded = vi.hoisted(() => [] as { point: string; reason?: string }[]);
vi.mock("./system-events", () => ({
  recordSystem: async (_capability: string, point: string, options: { reason?: string } = {}) => { recorded.push({ point, reason: options.reason }); },
  stepFailure: (_capability: string, step: string) => `${step}:error`,
}));
import { checkDatabasePrivileges, driftCode, type PrivilegeDrift } from "./database-privileges";

const clean: PrivilegeDrift = { functionsOpenToAnon: [], functionsOpenToUsers: [], tablesWithoutRls: [], anonPolicies: [], defaultFunctionGrants: false };
const db = (data: unknown, error: unknown = null) => ({ rpc: vi.fn(async () => ({ data, error })) });

describe("daily database privilege check", () => {
  beforeEach(() => { recorded.length = 0; });

  it("records a clean database with no reason", async () => {
    expect(await checkDatabasePrivileges(db(clean))).toEqual({ status: "clean", drift: clean });
    expect(recorded).toEqual([{ point: "clean", reason: undefined }]);
  });

  it("records each kind of opening with its count, never the names", async () => {
    const drift = { ...clean, functionsOpenToAnon: ["apply_billing_payment", "manage_marketing"], tablesWithoutRls: ["orders"], defaultFunctionGrants: true };
    expect(driftCode(drift)).toBe("anon_fn_2,no_rls_1,default_grant_1");
    expect((await checkDatabasePrivileges(db(drift))).status).toBe("drift");
    expect(recorded).toEqual([{ point: "drift", reason: "anon_fn_2,no_rls_1,default_grant_1" }]);
  });

  it("records an unreadable check instead of reporting it clean", async () => {
    expect((await checkDatabasePrivileges(db(null, { message: "permission denied" }))).status).toBe("unreadable");
    expect((await checkDatabasePrivileges(db({ functionsOpenToAnon: "all" }))).status).toBe("unreadable");
    expect(recorded.map(r => r.point)).toEqual(["unreadable", "unreadable"]);
  });
});
