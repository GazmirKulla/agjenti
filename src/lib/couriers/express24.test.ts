import { afterEach, describe, expect, it, vi } from "vitest";
import { checkExpress24Account, createExpress24Package, Express24Error, readCityNames, readCreatedCode, readExpress24Status } from "./express24";

// Express 24's legacy API documents no fixed answer: what is not clearly a success after the request left is uncertain.
const auth = { accountId: "a", username: "user", password: "pass", token: "tok" };
const pkg = { package_id: "1003", emri: "Ana", adresa: "Rr. 1", telefoni: "069", shteti: "Shqipëri", qyteti: "Tirane", pesha: "1", vp: "0", valuta: "L",
  nderrim: "0" as const, thyeshme: "Jo" as const, hapje: "Po" as const };
const answer = (status: number, body: string) => new Response(body, { status });
const calls: { url: string; body: string | null }[] = [];
function serve(...responses: (Response | Error)[]) {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, body: typeof init.body === "string" ? init.body : null });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next ?? answer(500, "");
  }));
}
afterEach(() => vi.unstubAllGlobals());

describe("reading answers", () => {
  it("finds the tracking code anywhere in the answer, or none", () => {
    expect(readCreatedCode({ text: "", json: { status: "ok", data: { code: "4136-3404045" } } })).toBe("4136-3404045");
    expect(readCreatedCode({ text: "Pakoja u regjistrua me kodin 4136-3404045", json: null })).toBe("4136-3404045");
    expect(readCreatedCode({ text: "", json: { status: "ok" } })).toBeNull();
  });
  it("reads city names from a list of names or of records", () => {
    expect(readCityNames(["Vlorë", "Durrës", "Vlorë"])).toEqual(["Durrës", "Vlorë"]);
    expect(readCityNames({ data: [{ id: "1", emri: "Tirane" }, { id: 2, emri: "Korçë" }] })).toEqual(["Korçë", "Tirane"]);
    expect(readCityNames({ error: "token" })).toEqual([]);
  });
});

describe("creating a parcel", () => {
  it("sends the form with the account's credentials and keeps the code", async () => {
    serve(answer(200, JSON.stringify({ message: "Sukses", code: "4136-3404045" })));
    expect(await createExpress24Package(auth, pkg)).toMatchObject({ trackingCode: "4136-3404045" });
    const sent = new URLSearchParams(calls[0].body!);
    expect(calls[0].url).toBe("https://express24.al/login/Api/data.php");
    expect(Object.fromEntries(sent)).toMatchObject({ v: "Add", package_id: "1003", qyteti: "Tirane", username: "user", password: "pass", token: "tok" });
  });
  it("a refusal is certain; no answer, a server error or a 200 without a code is uncertain", async () => {
    for (const [response, uncertain] of [[answer(422, JSON.stringify({ error: "Telefoni mungon" })), false], [answer(500, ""), true],
      [answer(200, JSON.stringify({ message: "OK" })), true], [new TypeError("fetch failed"), true]] as const) {
      serve(response);
      const error = await createExpress24Package(auth, pkg).catch(e => e);
      expect(error).toBeInstanceOf(Express24Error);
      expect(error.uncertain).toBe(uncertain);
    }
  });
});

describe("checking the account", () => {
  it("proves the token with the city list and the password with a label that does not exist; creates nothing", async () => {
    serve(answer(200, JSON.stringify(["Tirane"])), answer(404, "Not found"));
    await expect(checkExpress24Account(auth)).resolves.toBeUndefined();
    expect(calls.map(c => c.body && new URLSearchParams(c.body).get("v"))).not.toContain("Add");
    serve(answer(200, JSON.stringify(["Tirane"])), answer(401, ""));
    await expect(checkExpress24Account(auth)).rejects.toThrow("përdoruesin ose fjalëkalimin");
    serve(answer(401, ""));
    await expect(checkExpress24Account(auth)).rejects.toThrow("token");
  });
});

describe("tracking", () => {
  it("reads the status now, or null for an unknown code", async () => {
    serve(answer(200, JSON.stringify({ status: "Në dorëzim" })));
    expect(await readExpress24Status(auth, "4136-3404045", new Date("2026-12-06T10:00:00Z"))).toEqual({ statusId: null, label: "Në dorëzim", notes: null, occurredAt: "2026-12-06T10:00:00.000Z" });
    serve(answer(404, ""));
    expect(await readExpress24Status(auth, "x")).toBeNull();
  });
});
