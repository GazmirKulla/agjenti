import { afterEach, describe, expect, it, vi } from "vitest";
import { createElitePostPackage, ElitePostError, readElitePostTracking, type ElitePostAuth, type ElitePostPackage } from "./elite-post";

// The Elite Post client: a refusal before the courier acted is certain; anything else after the request left is
// uncertain, since a parcel may exist. A login token is renewed once after a 401.
const pkg: ElitePostPackage = { consignee_full_name: "Ana", consignee_cell_phone: "069", consignee_address: "Rr. 1", package_type_id: 2, weight: 1, quantity: 1,
  consignee_has_payment: false, can_be_opened_on_delivery: true, include_tracking_url: true };
const token: ElitePostAuth = { accountId: "a", mode: "token", token: "t" };
const answer = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
afterEach(() => vi.unstubAllGlobals());

describe("creating an Elite Post parcel", () => {
  it("returns the tracking code and the courier's status", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(200, { code: 200, response: { tracking_code: "EP1", tracking_url: "https://t/EP1", status: { id: 1, label: "U krijua" } } })));
    await expect(createElitePostPackage(token, pkg)).resolves.toEqual({ trackingCode: "EP1", trackingUrl: "https://t/EP1", statusId: 1, statusLabel: "U krijua" });
  });
  it("a validation refusal is certain and carries the courier's reasons", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(422, { message: "Invalid", response: { consignee_cell_phone: ["Telefoni është i pavlefshëm"] } })));
    const error = await createElitePostPackage(token, pkg).catch(e => e as ElitePostError);
    expect(error).toMatchObject({ uncertain: false, message: "Invalid · Telefoni është i pavlefshëm" });
  });
  it("no answer, a server error or a 200 without a code is uncertain", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => { throw Object.assign(new Error("t"), { name: "TimeoutError" }); }));
    expect(await createElitePostPackage(token, pkg).catch(e => e.uncertain)).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => answer(502, {})));
    expect(await createElitePostPackage(token, pkg).catch(e => e.uncertain)).toBe(true);
    vi.stubGlobal("fetch", vi.fn(async () => answer(200, { code: 200, response: {} })));
    expect(await createElitePostPackage(token, pkg).catch(e => e.uncertain)).toBe(true);
  });
  it("signs in with the account's email and renews an expired token once", async () => {
    const calls: string[] = [];
    let logins = 0;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
      calls.push(`${init.method} ${new URL(url).pathname}`);
      if (url.includes("using-credentials")) return answer(200, { code: 200, response: { access_token: `tok${++logins}` } });
      return (init.headers as Record<string, string>).Authorization === "Bearer tok1" ? answer(401, { code: 401 }) : answer(200, { code: 200, response: { tracking_code: "EP2" } });
    }));
    const auth: ElitePostAuth = { accountId: "renew", mode: "credentials", username: "a@b.al", password: "p" };
    await expect(createElitePostPackage(auth, pkg)).resolves.toMatchObject({ trackingCode: "EP2" });
    expect(calls.filter(c => c.includes("using-credentials"))).toHaveLength(2);
  });
});

describe("reading Elite Post tracking", () => {
  it("keys the history by lower-cased code and drops entries without a valid time", async () => {
    vi.stubGlobal("fetch", vi.fn(async () => answer(200, { code: 200, response: [{ tracking_code: "EP1", package_tracking: [
      { status: { id: 3, label: "Në transit" }, created_at: "2026-12-04 10:00:00", notes: " " }, { status_id: 9, created_at: "jo" }] }] })));
    const found = await readElitePostTracking(token, ["EP1"]);
    expect(found.get("ep1")).toEqual([{ statusId: 3, label: "Në transit", notes: null, occurredAt: new Date("2026-12-04 10:00:00").toISOString() }]);
  });
});
