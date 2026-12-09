import { afterEach, describe, expect, it, vi } from "vitest";
import {
  cancelExpress24Package, checkExpress24Account, createExpress24Package, express24Countries, Express24Error, readExpress24Cities, readExpress24Label,
  readExpress24Status, readProblem, signExpress24Request,
} from "./express24";
import { CODE128_PATTERNS, code128Values, express24LabelHtml } from "./express24-label";

// Express 24's Public API v2: signed requests (RFC 9421), Problem JSON refusals; what is not clearly an answer after a write left is uncertain.
const BASE = "https://login.express24.al/Api/v2/index.php/integrations/v2";
const auth = { accountId: "a", keyId: "e24_example_01", secret: "test-secret-0123456789", keyEncoding: "text" as const };
const shipment = { recipient: { name: "Ana", phone: "0691112222", address: "Rr. 1" }, destination: { country_id: 1, city_id: 1 },
  package: { weight: "1", value: { amount: "2700", currency: "L" as const }, can_open: true, fragile: false, express: false as const, exchange: false as const } };
const json = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
const problem = (status: number, code: string, title: string, errors?: Record<string, string>) => json(status, { type: "https://express24.al/problems/x", title, status, code, request_id: "r", ...(errors ? { errors } : {}) });
const page = (data: unknown[], next: string | null = null) => json(200, { data, meta: { request_id: "r", pagination: { page_size: 200, returned_count: data.length, next_cursor: next, has_next: Boolean(next), has_previous: false, total: null } } });
const calls: { url: string; method: string; headers: Record<string, string>; body: string | null }[] = [];
function serve(...responses: (Response | Error)[]) {
  calls.length = 0;
  vi.stubGlobal("fetch", vi.fn(async (url: string, init: RequestInit) => {
    calls.push({ url, method: String(init.method), headers: init.headers as Record<string, string>, body: typeof init.body === "string" ? init.body : null });
    const next = responses.shift();
    if (next instanceof Error) throw next;
    return next ?? json(500, {});
  }));
}
afterEach(() => vi.unstubAllGlobals());

describe("the request signature", () => {
  // Expected values computed independently with openssl over the RFC 9421 signature base.
  const fixed = { method: "POST", url: `${BASE}/shipments/3144-3353202/cancel`, body: '{"reason":"test"}', now: 1786387212, nonce: "nonce-0123456789abcdefghij" };
  it("matches a fixed vector (text secret)", () => {
    expect(signExpress24Request({ ...fixed, auth })).toEqual({
      "Content-Digest": "sha-256=:Ip/4MlEsRPyc8A7J2KCvyNlSCVR1l4jnNAEsYksIrS0=:",
      "X-Express24-Key-Id": "e24_example_01",
      "X-Express24-Timestamp": "2026-08-10T18:40:12Z",
      "X-Express24-Nonce": "nonce-0123456789abcdefghij",
      "Signature-Input": 'sig1=("@method" "@target-uri" "content-digest" "x-express24-timestamp" "x-express24-nonce");created=1786387212;expires=1786387512;keyid="e24_example_01";alg="hmac-sha256"',
      Signature: "sig1=:vZLbxN6uTAL5qFYe1WlowFBAGKN2Tb4I57RfKFCwy4s=:",
    });
  });
  it("matches a fixed vector (base64url secret used as its bytes)", () => {
    const signed = signExpress24Request({ ...fixed, auth: { keyId: "e24_example_01", secret: "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA", keyEncoding: "base64url" } });
    expect(signed.Signature).toBe("sig1=:lpOtVuv78NdO/ULdJWVrN09jg8AiFlbf2bSu6PyFqIQ=:");
  });
  it("signs a GET over the empty body's digest, with a fresh nonce each time", () => {
    const a = signExpress24Request({ method: "get", url: `${BASE}/cities?country=Kosov%C3%AB`, body: "", auth });
    const b = signExpress24Request({ method: "get", url: `${BASE}/cities?country=Kosov%C3%AB`, body: "", auth });
    expect(a["Content-Digest"]).toBe("sha-256=:47DEQpj8HBSa+/TImW+5JCeuQeRkm5NMpJWZG3hSuFU=:");
    expect(a["X-Express24-Nonce"]).not.toBe(b["X-Express24-Nonce"]);
    expect(a["X-Express24-Nonce"].length).toBeGreaterThanOrEqual(20);
  });
});

describe("creating a parcel", () => {
  it("posts the parcel as JSON with its external id, the idempotency key and the signed headers, and keeps the code", async () => {
    serve(json(201, { data: { tracking_code: "3144-3353202", status: { id: 0, label: "U krijua", color: "#ff8e0d" } }, meta: { request_id: "r", already_applied: false } }));
    expect(await createExpress24Package(auth, shipment, { externalId: "1003-abcdef12", idempotencyKey: "0b7c4e0e-1d2f-4a8b-9c3d-2e1f0a9b8c7d" }))
      .toEqual({ trackingCode: "3144-3353202", trackingUrl: null, statusId: 0, statusLabel: "U krijua" });
    const sent = calls[0];
    expect(sent.url).toBe(`${BASE}/shipments`);
    expect(JSON.parse(sent.body!)).toEqual({ external_id: "1003-abcdef12", ...shipment });
    expect(sent.headers).toMatchObject({ "Content-Type": "application/json", "Idempotency-Key": "0b7c4e0e-1d2f-4a8b-9c3d-2e1f0a9b8c7d", "X-Express24-Key-Id": "e24_example_01" });
    expect(sent.headers.Signature).toMatch(/^sig1=:[A-Za-z0-9+/=]+:$/);
  });
  it("a refusal is certain and says why; no answer, a server error or a success without a code is uncertain", async () => {
    serve(problem(422, "VALIDATION_FAILED", "Të dhënat nuk janë të vlefshme.", { "recipient.phone": "Telefoni duhet të ketë të paktën 10 shifra." }));
    const refused = await createExpress24Package(auth, shipment, { externalId: "x", idempotencyKey: "k".repeat(16) }).catch(e => e);
    expect(refused).toMatchObject({ uncertain: false, httpStatus: 422, code: "VALIDATION_FAILED" });
    expect(refused.message).toContain("recipient.phone: Telefoni duhet");
    for (const response of [json(502, {}), json(201, { data: {} }), new TypeError("fetch failed"), problem(409, "PUBLIC_API_IDEMPOTENCY_IN_PROGRESS", "Në proces")]) {
      serve(response);
      const error = await createExpress24Package(auth, shipment, { externalId: "x", idempotencyKey: "k".repeat(16) }).catch(e => e);
      expect(error).toBeInstanceOf(Express24Error);
      expect(error.uncertain).toBe(true);
    }
  });
  it("an account still on the old API refuses before anything is sent", async () => {
    serve();
    await expect(createExpress24Package({ ...auth, keyId: "", secret: "" }, shipment, { externalId: "x", idempotencyKey: "k".repeat(16) })).rejects.toMatchObject({ uncertain: false, code: "CREDENTIAL_V2_MISSING" });
    expect(calls).toEqual([]);
  });
});

describe("checking the credential", () => {
  it("reads Albania's cities, creates nothing, and keeps the key encoding Express 24 accepts", async () => {
    serve(page([{ id: 1, name: "Tiranë", country: "Shqipëri", number: 1 }]));
    await expect(checkExpress24Account(auth)).resolves.toBe("text");
    expect(calls.map(c => c.method)).toEqual(["GET"]);
    expect(calls[0].url).toBe(`${BASE}/cities?country=Shqip%C3%ABri&page_size=50`);
    const b64 = { accountId: "a", keyId: "e24_example_01", secret: "AQIDBAUGBwgJCgsMDQ4PEBESExQVFhcYGRobHB0eHyA" };
    serve(problem(401, "PUBLIC_API_AUTHENTICATION_FAILED", "Nënshkrimi nuk u pranua."), page([]));
    await expect(checkExpress24Account(b64)).resolves.toBe("text");
    expect(calls[0].headers.Signature).not.toBe(calls[1].headers.Signature);
    serve(problem(401, "PUBLIC_API_AUTHENTICATION_FAILED", "x"), problem(401, "PUBLIC_API_AUTHENTICATION_FAILED", "x"));
    await expect(checkExpress24Account(b64)).rejects.toThrow("nuk e pranoi Key ID ose secret-in");
    serve(problem(403, "PUBLIC_API_SCOPE_DENIED", "Kredenciali nuk ka lejen."));
    await expect(checkExpress24Account(auth)).rejects.toThrow("cities:read");
  });
});

describe("cities", () => {
  it("reads every page of a country's cities, with their ids", async () => {
    serve(page([{ id: 2, name: "Prizren", country: "Kosovë", number: 20 }], "c1"), page([{ id: 1, name: "Prishtinë", country: "Kosovë", number: null }, { id: "x", name: "?" }]));
    expect(await readExpress24Cities(auth, "Kosovë")).toEqual([{ id: 1, name: "Prishtinë" }, { id: 2, name: "Prizren" }]);
    expect(calls[1].url).toBe(`${BASE}/cities?country=Kosov%C3%AB&page_size=200&cursor=c1`);
  });
  it("offers Albania, and other countries once their ids are set", () => {
    expect(express24Countries(undefined)).toEqual([{ name: "Shqipëri", id: 1 }]);
    expect(express24Countries('{"Kosovë": 4, "Greqi": 9, "Maqedoni": "x"}')).toEqual([{ name: "Shqipëri", id: 1 }, { name: "Kosovë", id: 4 }]);
    expect(express24Countries("{not json")).toEqual([{ name: "Shqipëri", id: 1 }]);
  });
});

describe("tracking", () => {
  it("reads the events oldest first with their status ids, or null for an unknown code", async () => {
    serve(page([{ id: 2, type: "status_comment", status: { id: 4, label: "Dorëzuar", color: "#37BC9B" }, comment: "Pakoja doli për shpërndarje.", occurred_at: "2026-08-10T19:05:00+02:00" },
      { id: 1, type: "status", status: { id: 0, label: "U krijua", color: "#ff8e0d" }, comment: null, occurred_at: "2026-08-10T18:40:12+02:00" }]));
    expect(await readExpress24Status(auth, "3144-3353202")).toEqual([
      { statusId: 0, label: "U krijua", notes: null, occurredAt: "2026-08-10T16:40:12.000Z" },
      { statusId: 4, label: "Dorëzuar", notes: "Pakoja doli për shpërndarje.", occurredAt: "2026-08-10T17:05:00.000Z" },
    ]);
    expect(calls[0].url).toBe(`${BASE}/shipments/3144-3353202/events?page_size=100`);
    serve(problem(404, "PACKAGE_NOT_FOUND", "Pakoja nuk u gjet."));
    expect(await readExpress24Status(auth, "1-2")).toBeNull();
    serve(problem(404, "ROUTE_NOT_FOUND", "Adresa nuk u gjet."));
    await expect(readExpress24Status(auth, "1-2")).rejects.toThrow("Adresa nuk u gjet");
  });
});

describe("canceling", () => {
  it("is done only on Express 24's answer that the parcel is canceled; the same command keeps its key", async () => {
    serve(json(200, { data: {}, meta: { request_id: "r", already_applied: false, cancelled: true } }), json(200, { data: {}, meta: { request_id: "r", already_applied: true, cancelled: true } }));
    await expect(cancelExpress24Package(auth, "3144-3353202", "Anuluar nga biznesi")).resolves.toBe(true);
    await expect(cancelExpress24Package(auth, "3144-3353202", "Anuluar nga biznesi")).resolves.toBe(true);
    expect(calls[0].url).toBe(`${BASE}/shipments/3144-3353202/cancel`);
    expect(JSON.parse(calls[0].body!)).toEqual({ reason: "Anuluar nga biznesi" });
    expect(calls[0].headers["Idempotency-Key"]).toBe(calls[1].headers["Idempotency-Key"]);
    serve(problem(409, "PUBLIC_SHIPMENT_CANNOT_CANCEL", "Statusi aktual nuk lejon anulimin."));
    await expect(cancelExpress24Package(auth, "3144-3353202", "x")).rejects.toMatchObject({ uncertain: false, message: "Statusi aktual nuk lejon anulimin." });
    serve(json(200, { data: {} }));
    await expect(cancelExpress24Package(auth, "3144-3353202", "x")).rejects.toMatchObject({ uncertain: true });
  });
});

describe("the label", () => {
  const model = { shipment: { id: 3353202, tracking_code: "3144-3353202", external_id: "1003-abcdef12" }, variant: "v1",
    sender: { name: "Dyqani <b>", phone: "069", address: null, city: "Tiranë", country: "Shqipëri" },
    recipient: { name: "Ana", phone: "0691112222", address: "Rr. 1", city: "Durrës", country: "Shqipëri" }, routing: { city_number: 2 },
    package: { weight: "1", value: { amount: "2700", currency: "L" }, postal_fee: "250", notes: null, can_open: true, fragile: true, express: false, exchange: false },
    codes: { barcode: { symbology: "code128", payload: "3144-3353202", print_only: true }, qr: { payload: "x", data_url: "data:image/png;base64,iVBORw0KGgo=", available: true } } };
  it("draws the model as a 100 mm page with the barcode, the QR and the parcel's facts, escaped", async () => {
    serve(json(200, { data: model, meta: { request_id: "r" } }));
    const html = express24LabelHtml(await readExpress24Label(auth, "3144-3353202"))!;
    expect(html).toContain("size:100mm 100mm");
    expect(html).toContain('<img class="qr" src="data:image/png;base64,iVBORw0KGgo="');
    expect(html).toContain("<svg");
    expect(html).toContain("2700 L");
    expect(html).toContain("Dyqani &lt;b&gt;");
    expect(html).not.toContain("Dyqani <b>");
    expect(express24LabelHtml({ ...model, codes: { ...model.codes, qr: { payload: "x", data_url: "javascript:alert(1)", available: true } } })).not.toContain("javascript:");
    serve(problem(404, "PACKAGE_NOT_FOUND", "x"));
    expect(await readExpress24Label(auth, "1-2")).toBeNull();
  });
  it("encodes Code 128 set B with its check symbol", () => {
    for (const pattern of CODE128_PATTERNS.slice(0, 106)) expect([...pattern].reduce((s, w) => s + Number(w), 0)).toBe(11);
    expect(new Set(CODE128_PATTERNS).size).toBe(107);
    // "1-2": start B 104, then 17, 13, 18; check (104 + 17 + 26 + 54) % 103 = 98; stop 106.
    expect(code128Values("1-2")).toEqual([104, 17, 13, 18, 98, 106]);
    expect(code128Values("ë")).toBeNull();
  });
});

describe("problems", () => {
  it("reads a Problem's title, code and field errors without markup", () => {
    expect(readProblem({ title: "<b>Gabim</b>", code: "X", errors: { phone: "Shumë i shkurtër" } })).toEqual({ title: "Gabim", code: "X", errors: ["phone: Shumë i shkurtër"] });
    expect(readProblem("text")).toEqual({ title: null, code: null, errors: [] });
  });
});
