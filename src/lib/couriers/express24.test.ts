import { afterEach, describe, expect, it, vi } from "vitest";
import { checkExpress24Account, createExpress24Package, Express24Error, readCityNames, readCreatedCode, readExpress24Label, readExpress24Status } from "./express24";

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
    expect(readCreatedCode({ text: "", json: { wisata: [{ code: "4474-4002273" }] } })).toBe("4474-4002273");
    expect(readCreatedCode({ text: "Pakoja u regjistrua me kodin 4136-3404045", json: null })).toBe("4136-3404045");
    expect(readCreatedCode({ text: "", json: { status: "ok" } })).toBeNull();
  });
  it("reads city names from a list of names or of records", () => {
    expect(readCityNames(["Vlorë", "Durrës", "Vlorë"])).toEqual(["Durrës", "Vlorë"]);
    expect(readCityNames({ wisata: [{ id: "1", name: "Tirane" }, { id: "40", name: "Korçë" }] })).toEqual(["Korçë", "Tirane"]);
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
  // The shape Express 24 sent for a real parcel on 6 December (times in Albania's local time).
  it("reads the history, oldest first, or null for an unknown code", async () => {
    serve(answer(200, '{"wisata": [{"id":"2","status":"Në dorëzim","notes":"","date":"2026-07-01 09:05:00"},{"id":"1","status":"U krijua","notes":"U krijua nga klienti","date":"2026-12-06 14:43:46"}]}'));
    expect(await readExpress24Status(auth, "4474-4002273")).toEqual([
      { statusId: null, label: "Në dorëzim", notes: null, occurredAt: "2026-07-01T07:05:00.000Z" },
      { statusId: null, label: "U krijua", notes: "U krijua nga klienti", occurredAt: "2026-12-06T13:43:46.000Z" },
    ]);
    serve(answer(200, '{"wisata": []}'));
    expect(await readExpress24Status(auth, "x")).toBeNull();
    serve(answer(404, ""));
    expect(await readExpress24Status(auth, "x")).toBeNull();
  });
});

describe("the label", () => {
  it("loads its QR code and logo from Express 24, where the label names them", async () => {
    serve(answer(200, '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body><img src="QrCodeImages/1-2.png"></body></html>'));
    expect(await readExpress24Label(auth, "1-2")).toContain('<head><base href="https://express24.al/login/"><meta');
    serve(answer(404, ""));
    expect(await readExpress24Label(auth, "x")).toBeNull();
  });
});
