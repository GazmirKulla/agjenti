import { createHash, createHmac, randomBytes } from "node:crypto";

/**
 * Express 24's Public API v2 (OpenAPI: {base}/openapi.json), with a business's own credential: a Key ID and an HMAC
 * secret the owner creates in Express 24's panel. Every request is signed (RFC 9421 HTTP Message Signature, label sig1,
 * hmac-sha256, over the method, the full URI, the body's RFC 9530 Content-Digest, a timestamp and a single-use nonce);
 * every write carries an Idempotency-Key (the same key only for a byte-identical retry). Refusals are Problem JSON
 * {type,title,status,code,request_id,errors?}. What is not clearly an answer after a write left counts as uncertain
 * (the parcel may exist), never as done.
 */
const BASE_URL = (process.env.EXPRESS24_API_V2_URL?.trim() || "https://login.express24.al/Api/v2/index.php/integrations/v2").replace(/\/+$/, "");
const TIMEOUT_MS = 20_000;
const SIGNATURE_WINDOW_S = 300;
const COMPONENTS = ["@method", "@target-uri", "content-digest", "x-express24-timestamp", "x-express24-nonce"] as const;

/** The countries Express 24 delivers to, as its API names them (GET /cities?country=…). */
export const EXPRESS24_COUNTRY_NAMES = ["Shqipëri", "Kosovë", "Maqedoni"] as const;
export type Express24Country = { name: string; id: number };
/**
 * The countries a parcel can be addressed to: each needs Express 24's country_id, which its API does not list. Albania's
 * (1) is in the specification's examples; the others come from EXPRESS24_COUNTRY_IDS ({"Kosovë": n, "Maqedoni": n}),
 * read from GET /shipments/{code} (destination.country_id) of a parcel created there, until then they are not offered.
 */
export function express24Countries(env = process.env.EXPRESS24_COUNTRY_IDS): Express24Country[] {
  const ids: Record<string, number> = { "Shqipëri": 1 };
  try {
    const extra = env?.trim() ? JSON.parse(env) as Record<string, unknown> : {};
    for (const [name, id] of Object.entries(extra)) if ((EXPRESS24_COUNTRY_NAMES as readonly string[]).includes(name) && Number.isSafeInteger(id) && Number(id) > 0) ids[name] = Number(id);
  } catch { /* an unreadable setting offers Albania only */ }
  return EXPRESS24_COUNTRY_NAMES.filter(name => ids[name]).map(name => ({ name, id: ids[name] }));
}
export const EXPRESS24_DEFAULT_COUNTRY = "Shqipëri";
/** The currencies Express 24 collects in, as its API names them. */
export const EXPRESS24_CURRENCIES: Record<string, "L" | "EUR"> = { ALL: "L", EUR: "EUR" };

/**
 * keyEncoding: how the secret becomes the HMAC key: its base64url bytes (the 43-character form Express 24 shows for
 * 32-byte secrets) or its text. The account check finds which one Express 24 accepts and keeps it.
 */
export type Express24KeyEncoding = "base64url" | "text";
export type Express24Auth = { accountId: string; keyId: string; secret: string; keyEncoding: Express24KeyEncoding };

/** Body of POST /shipments without external_id, which is the attempt's and is added when sent. */
export type Express24Shipment = {
  recipient: { name: string; phone: string; address: string };
  destination: { country_id: number; city_id: number };
  package: { weight: string; value: { amount: string; currency: "L" | "EUR" }; can_open: boolean; fragile: boolean; express: false; exchange: false };
  notes?: string;
};
export type Express24TrackingEntry = { statusId: number | null; label: string | null; notes: string | null; occurredAt: string };
export type Express24City = { id: number; name: string };

/** A failed call. `uncertain`: no answer that says whether the courier acted, so a parcel may exist (or be canceled). */
export class Express24Error extends Error {
  constructor(message: string, readonly httpStatus: number | null, readonly uncertain: boolean, readonly code: string | null = null) { super(message); this.name = "Express24Error"; }
}

const digestOf = (body: string) => `sha-256=:${createHash("sha256").update(body, "utf8").digest("base64")}:`;
const utcSeconds = (epoch: number) => new Date(epoch * 1000).toISOString().replace(/\.\d{3}Z$/, "Z");
const hmacKey = (auth: Pick<Express24Auth, "secret" | "keyEncoding">) => auth.keyEncoding === "base64url" ? Buffer.from(auth.secret, "base64url") : Buffer.from(auth.secret, "utf8");

/**
 * The signed headers of one request (RFC 9421 with RFC 9530 Content-Digest). `now` (epoch seconds) and `nonce` are
 * given by tests; otherwise the clock and 24 random bytes.
 */
export function signExpress24Request(input: { method: string; url: string; body: string; auth: Pick<Express24Auth, "keyId" | "secret" | "keyEncoding">; now?: number; nonce?: string }) {
  const created = input.now ?? Math.floor(Date.now() / 1000);
  const nonce = input.nonce ?? randomBytes(24).toString("base64url");
  const digest = digestOf(input.body);
  const timestamp = utcSeconds(created);
  const params = `(${COMPONENTS.map(c => `"${c}"`).join(" ")});created=${created};expires=${created + SIGNATURE_WINDOW_S};keyid="${input.auth.keyId}";alg="hmac-sha256"`;
  const values = [input.method.toUpperCase(), input.url, digest, timestamp, nonce];
  const base = [...COMPONENTS.map((c, i) => `"${c}": ${values[i]}`), `"@signature-params": ${params}`].join("\n");
  const signature = createHmac("sha256", hmacKey(input.auth)).update(base, "utf8").digest("base64");
  return {
    "Content-Digest": digest, "X-Express24-Key-Id": input.auth.keyId, "X-Express24-Timestamp": timestamp, "X-Express24-Nonce": nonce,
    "Signature-Input": `sig1=${params}`, Signature: `sig1=:${signature}:`,
  };
}

type Answer = { status: number; text: string; json: unknown };

async function call(auth: Express24Auth, method: "GET" | "POST", path: string, init: { query?: Record<string, string>; body?: unknown; idempotencyKey?: string } = {}): Promise<Answer> {
  if (!auth.keyId || !auth.secret)
    throw new Express24Error("Llogaria e Express 24 është lidhur me API-n e vjetër. Shto Key ID dhe secret-in e API v2 te Porositë → Cilësimet → Dorëzimi dhe pagesa.", null, false, "CREDENTIAL_V2_MISSING");
  const query = init.query ? new URLSearchParams(init.query).toString() : "";
  const url = `${BASE_URL}${path}${query ? `?${query}` : ""}`;
  const body = init.body === undefined ? "" : JSON.stringify(init.body);
  let res: Response;
  try {
    res = await fetch(url, {
      method, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: "application/json, application/problem+json", ...signExpress24Request({ method, url, body, auth }),
        ...(body ? { "Content-Type": "application/json" } : {}), ...(init.idempotencyKey ? { "Idempotency-Key": init.idempotencyKey } : {}) },
      ...(body ? { body } : {}),
    });
  } catch (error) {
    throw new Express24Error(error instanceof Error && error.name === "TimeoutError" ? "Express 24 nuk u përgjigj në kohë." : "Nuk u lidh me Express 24.", null, true);
  }
  const text = await res.text().catch(() => "");
  let json: unknown = null;
  try { json = text.trim() ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, text, json };
}

type Problem = { title: string | null; code: string | null; errors: string[] };
/** The Problem JSON of a refusal, its parts short and without markup. */
export function readProblem(json: unknown): Problem {
  const value = json && typeof json === "object" && !Array.isArray(json) ? json as Record<string, unknown> : {};
  const short = (text: unknown) => typeof text === "string" && text.trim() ? text.replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim().slice(0, 200) : null;
  const errors = value.errors && typeof value.errors === "object" ? Object.entries(value.errors as Record<string, unknown>).flatMap(([field, text]) => short(text) ? [`${field}: ${short(text)}`] : []) : [];
  return { title: short(value.title), code: typeof value.code === "string" ? value.code : null, errors: errors.slice(0, 5) };
}
/** A refusal as an error: certain for 4xx (except a conflict still being processed), uncertain for 5xx or no Problem. */
function refusal(answer: Answer, fallback: string) {
  const problem = readProblem(answer.json);
  const message = [problem.title, ...problem.errors].filter(Boolean).join(" · ") || `${fallback} (HTTP ${answer.status}).`;
  const uncertain = answer.status >= 500 || answer.status === 429 || problem.code === "PUBLIC_API_IDEMPOTENCY_IN_PROGRESS";
  return new Express24Error(message, answer.status, uncertain, problem.code);
}
const dataOf = (answer: Answer) => answer.json && typeof answer.json === "object" && !Array.isArray(answer.json) ? (answer.json as Record<string, unknown>).data : undefined;
const nextCursor = (answer: Answer) => {
  const meta = answer.json && typeof answer.json === "object" ? (answer.json as { meta?: { pagination?: { has_next?: unknown; next_cursor?: unknown } } }).meta : undefined;
  return meta?.pagination?.has_next === true && typeof meta.pagination.next_cursor === "string" ? meta.pagination.next_cursor : null;
};
const MAX_PAGES = 10;

/** A secret that is the base64url form of at least 32 bytes (what Express 24 shows for its HMAC secrets). */
const looksBase64url = (secret: string) => /^[A-Za-z0-9_-]{43,}$/.test(secret) && Buffer.from(secret, "base64url").length >= 32;

/**
 * Checks the credential without creating anything, by reading Albania's cities, and returns how its secret is used as
 * the HMAC key: its base64url bytes when it has that form and Express 24 accepts them, otherwise its text.
 */
export async function checkExpress24Account(credential: { accountId: string; keyId: string; secret: string }): Promise<Express24KeyEncoding> {
  const encodings: Express24KeyEncoding[] = looksBase64url(credential.secret) ? ["base64url", "text"] : ["text"];
  for (const keyEncoding of encodings) {
    const answer = await call({ ...credential, keyEncoding }, "GET", "/cities", { query: { country: EXPRESS24_DEFAULT_COUNTRY, page_size: "50" } });
    if (answer.status < 300) return keyEncoding;
    const problem = readProblem(answer.json);
    if (answer.status === 401 && problem.code !== "PUBLIC_API_REPLAY_DETECTED") continue;
    if (answer.status === 403) throw new Express24Error("Kredenciali i Express 24 nuk ka lejen të lexojë qytetet. Jepi lejet cities:read, shipments:create, shipments:read, shipments:cancel dhe labels:read.", 403, false, problem.code);
    throw refusal(answer, "Express 24 nuk e kontrolloi kredencialin");
  }
  throw new Express24Error("Express 24 nuk e pranoi Key ID ose secret-in e API v2.", 401, false, "PUBLIC_API_AUTHENTICATION_FAILED");
}

/** The cities Express 24 delivers to in this country, with the ids a parcel is addressed with, by name. */
export async function readExpress24Cities(auth: Express24Auth, country = EXPRESS24_DEFAULT_COUNTRY): Promise<Express24City[]> {
  const found = new Map<number, string>();
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer = await call(auth, "GET", "/cities", { query: { country, page_size: "200", ...(cursor ? { cursor } : {}) } });
    if (answer.status >= 400) throw refusal(answer, "Qytetet e Express 24 nuk u lexuan");
    for (const city of readCities(dataOf(answer))) found.set(city.id, city.name);
    cursor = nextCursor(answer);
    if (!cursor) break;
  }
  return [...found].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name, "sq"));
}
export function readCities(data: unknown): Express24City[] {
  return (Array.isArray(data) ? data : []).flatMap(item => {
    const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
    return Number.isSafeInteger(row.id) && Number(row.id) > 0 && typeof row.name === "string" && row.name.trim() ? [{ id: Number(row.id), name: row.name.trim() }] : [];
  });
}

/**
 * Creates the parcel. `externalId` names the attempt at Express 24 (the same id with the same parcel answers with the
 * parcel already created); `idempotencyKey` makes a retry of these same bytes safe. A refusal (4xx) is certain;
 * no answer, a server error or a success without a tracking code is uncertain: the parcel may exist.
 */
export async function createExpress24Package(auth: Express24Auth, shipment: Express24Shipment, attempt: { externalId: string; idempotencyKey: string }) {
  const answer = await call(auth, "POST", "/shipments", { body: { external_id: attempt.externalId, ...shipment }, idempotencyKey: attempt.idempotencyKey });
  if (answer.status >= 400) throw refusal(answer, "Express 24 e refuzoi pakon");
  const data = dataOf(answer) as { tracking_code?: unknown; status?: { id?: unknown; label?: unknown } } | undefined;
  const code = typeof data?.tracking_code === "string" && data.tracking_code.trim() ? data.tracking_code.trim() : null;
  if (answer.status >= 300 || !code) throw new Express24Error("Express 24 nuk dha një kod gjurmimi të qartë.", answer.status, true);
  return { trackingCode: code, trackingUrl: null, statusId: Number.isSafeInteger(data?.status?.id) ? Number(data!.status!.id) : null,
    statusLabel: typeof data?.status?.label === "string" ? data.status.label.slice(0, 120) : null };
}

/** A 404 about the parcel (not about the address, which would be a wrong base URL). */
const unknownCode = (answer: Answer) => answer.status === 404 && readProblem(answer.json).code !== "ROUTE_NOT_FOUND";
const codePath = (trackingCode: string) => `/shipments/${encodeURIComponent(trackingCode)}`;

/**
 * Cancels a parcel, when its current status allows it. True only when Express 24 answers that it is canceled (now or
 * before); a refusal names its reason; no answer is uncertain. The key is the parcel's, so a retry is the same command.
 */
export async function cancelExpress24Package(auth: Express24Auth, trackingCode: string, reason: string) {
  const answer = await call(auth, "POST", `${codePath(trackingCode)}/cancel`, { body: { reason }, idempotencyKey: `cancel-${createHash("sha256").update(`${trackingCode}\n${reason}`).digest("hex").slice(0, 40)}` });
  if (answer.status >= 400) throw refusal(answer, "Pakoja nuk u anulua");
  const meta = answer.json && typeof answer.json === "object" ? (answer.json as { meta?: { cancelled?: unknown } }).meta : undefined;
  if (answer.status >= 300 || meta?.cancelled !== true) throw new Express24Error("Express 24 nuk e konfirmoi anulimin.", answer.status, true);
  return true;
}

/** The parcel's events from GET …/events (times carry their zone); entries without a time or status are left out. */
export function readEvents(data: unknown): Express24TrackingEntry[] {
  return (Array.isArray(data) ? data : []).flatMap(item => {
    const row = item && typeof item === "object" ? item as Record<string, unknown> : {};
    const status = row.status && typeof row.status === "object" ? row.status as Record<string, unknown> : {};
    const at = typeof row.occurred_at === "string" && !Number.isNaN(Date.parse(row.occurred_at)) ? new Date(row.occurred_at).toISOString() : null;
    const label = typeof status.label === "string" && status.label.trim() ? status.label.trim().slice(0, 120) : null;
    if (!at || (!label && !Number.isSafeInteger(status.id))) return [];
    return [{ statusId: Number.isSafeInteger(status.id) ? Number(status.id) : null, label,
      notes: typeof row.comment === "string" && row.comment.trim() ? row.comment.trim().slice(0, 500) : null, occurredAt: at }];
  });
}

/** The parcel's tracking history, oldest first, or null when Express 24 does not know the code for this business. */
export async function readExpress24Status(auth: Express24Auth, trackingCode: string): Promise<Express24TrackingEntry[] | null> {
  const entries: Express24TrackingEntry[] = [];
  let cursor: string | null = null;
  for (let page = 0; page < MAX_PAGES; page++) {
    const answer = await call(auth, "GET", `${codePath(trackingCode)}/events`, { query: { page_size: "100", ...(cursor ? { cursor } : {}) } });
    if (unknownCode(answer)) return null;
    if (answer.status >= 400) throw refusal(answer, "Gjurmimi nuk u lexua");
    entries.push(...readEvents(dataOf(answer)));
    cursor = nextCursor(answer);
    if (!cursor) break;
  }
  return entries.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt));
}

/** The parcel's label model (GET …/label, 100 mm wide), or null when Express 24 does not know the code. */
export async function readExpress24Label(auth: Express24Auth, trackingCode: string): Promise<unknown | null> {
  const answer = await call(auth, "GET", `${codePath(trackingCode)}/label`);
  if (unknownCode(answer)) return null;
  if (answer.status >= 400) throw refusal(answer, "Etiketa nuk u lexua");
  const data = dataOf(answer);
  if (!data || typeof data !== "object") throw new Express24Error("Express 24 nuk dha etiketën.", answer.status, true);
  return data;
}
