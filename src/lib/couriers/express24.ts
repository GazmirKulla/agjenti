/**
 * Express 24's client API (express24.al, "Legacy API · v1"), with a business's own account: the API user's username
 * and password and the business's token, all three sent with each write. Requests are form-encoded; the documentation
 * gives no fixed success or error shape, so every answer is read here and nowhere else: what is not clearly a success
 * after the request left counts as uncertain (the parcel may exist), never as created.
 */
const BASE_URL = (process.env.EXPRESS24_API_URL?.trim() || "https://express24.al/login").replace(/\/+$/, "");
const DATA_PATH = "/Api/data.php";
const LABEL_PATH = "/print_label.php";
const TIMEOUT_MS = 20_000;
export const EXPRESS24_COUNTRY = "Shqipëri";
/** The currencies Express 24 collects in, as its API names them (the documentation shows L for lek). */
export const EXPRESS24_CURRENCIES: Record<string, string> = { ALL: "L" };

export type Express24Auth = { accountId: string; username: string; password: string; token: string };

/** Body of v=Add, as the documentation lists it (credentials are added when sent). */
export type Express24Package = {
  package_id: string; emri: string; adresa: string; telefoni: string; shteti: string; qyteti: string;
  pesha: string; vp: string; valuta: string; nderrim: "0"; info?: string; thyeshme: "Po" | "Jo"; hapje: "Po" | "Jo";
};
export type Express24TrackingEntry = { statusId: null; label: string | null; notes: string | null; occurredAt: string };

/** A failed call. `uncertain`: no answer that says whether the courier acted, so a parcel may exist. */
export class Express24Error extends Error {
  constructor(message: string, readonly httpStatus: number | null, readonly uncertain: boolean) { super(message); this.name = "Express24Error"; }
}

type Answer = { status: number; text: string; json: unknown };

async function call(path: string, init: { method: "GET" | "POST"; params: Record<string, string>; accept?: string }): Promise<Answer> {
  const query = new URLSearchParams(init.params).toString();
  let res: Response;
  try {
    res = await fetch(init.method === "GET" ? `${BASE_URL}${path}?${query}` : `${BASE_URL}${path}`, {
      method: init.method, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
      headers: { Accept: init.accept ?? "application/json, text/plain, */*", ...(init.method === "POST" ? { "Content-Type": "application/x-www-form-urlencoded" } : {}) },
      ...(init.method === "POST" ? { body: query } : {}),
    });
  } catch (error) {
    throw new Express24Error(error instanceof Error && error.name === "TimeoutError" ? "Express 24 nuk u përgjigj në kohë." : "Nuk u lidh me Express 24.", null, true);
  }
  const text = await res.text().catch(() => "");
  let json: unknown = null;
  try { json = text.trim() ? JSON.parse(text) : null; } catch { json = null; }
  return { status: res.status, text, json };
}

/** The courier's own words for a refusal, short and without markup. */
function words(answer: Answer, fallback: string) {
  const value = answer.json;
  const parts: string[] = [];
  if (typeof value === "string") parts.push(value);
  else if (value && typeof value === "object" && !Array.isArray(value))
    for (const item of Object.values(value as Record<string, unknown>)) if (typeof item === "string" && item.trim()) parts.push(item.trim());
  if (!parts.length && answer.text.trim() && !/<[a-z!]/i.test(answer.text)) parts.push(answer.text.trim());
  const text = parts.join(" · ").replace(/\s+/g, " ").trim().slice(0, 300);
  return text || fallback;
}

/** Express 24 tracking codes look like 4136-3404045. */
const CODE = /\b\d{2,8}-\d{4,12}\b/;

/**
 * The tracking code in the answer to v=Add: a code-shaped value in the JSON (any depth) or in the text. Null when
 * there is none: the caller then treats the creation as uncertain.
 */
export function readCreatedCode(answer: { text: string; json: unknown }): string | null {
  const seen: unknown[] = [answer.json];
  while (seen.length) {
    const value = seen.shift();
    if (typeof value === "string" || typeof value === "number") {
      const match = String(value).match(CODE);
      if (match) return match[0];
    } else if (value && typeof value === "object") seen.push(...Object.values(value as Record<string, unknown>));
  }
  return answer.text.match(CODE)?.[0] ?? null;
}

const credentials = (auth: Express24Auth) => ({ username: auth.username, password: auth.password, token: auth.token });

/**
 * Checks the account without creating anything: the token by reading the city list, the username and password by
 * asking for the label of a parcel that does not exist (401 refuses them; "not found" accepts them).
 */
export async function checkExpress24Account(auth: Express24Auth) {
  const cities = await readExpress24Cities(auth);
  if (!cities.length) throw new Express24Error("Express 24 nuk e pranoi token-in (lista e qyteteve erdhi bosh).", null, false);
  const label = await call(LABEL_PATH, { method: "POST", params: { trackingcode: "0", ...credentials(auth) }, accept: "text/html" });
  if (label.status === 401 || label.status === 403) throw new Express24Error("Express 24 nuk e pranoi përdoruesin ose fjalëkalimin e API-së.", label.status, false);
  if (label.status >= 500) throw new Express24Error("Express 24 nuk u përgjigj. Provo përsëri.", label.status, true);
}

/** The city names Express 24 delivers to in this country, as it spells them. */
export async function readExpress24Cities(auth: Express24Auth, country = EXPRESS24_COUNTRY): Promise<string[]> {
  const answer = await call(DATA_PATH, { method: "GET", params: { v: "Cities", shteti: country, token: auth.token } });
  if (answer.status === 401 || answer.status === 403) throw new Express24Error("Express 24 nuk e pranoi token-in.", answer.status, false);
  if (answer.status >= 400) throw new Express24Error(words(answer, `Qytetet e Express 24 nuk u lexuan (HTTP ${answer.status}).`), answer.status, answer.status >= 500);
  return readCityNames(answer.json);
}

/** City names from the v=Cities answer: a list of names, or of records that each hold the name as their text value. */
export function readCityNames(json: unknown): string[] {
  const list = Array.isArray(json) ? json
    : json && typeof json === "object" ? Object.values(json as Record<string, unknown>).find(Array.isArray) ?? [] : [];
  const names = (list as unknown[]).map(item => {
    if (typeof item === "string") return item.trim();
    if (item && typeof item === "object") {
      const texts = Object.values(item as Record<string, unknown>).filter((v): v is string => typeof v === "string" && v.trim() !== "" && !/^\d+$/.test(v.trim()));
      return texts.length === 1 ? texts[0].trim() : "";
    }
    return "";
  }).filter(Boolean);
  return [...new Set(names)].sort((a, b) => a.localeCompare(b, "sq"));
}

/**
 * Creates the parcel. A refusal before the courier acted (400, 401, 422) is certain; anything else after the request
 * left (no answer, a server error, a 200 without a tracking code) is uncertain: the parcel may exist.
 */
export async function createExpress24Package(auth: Express24Auth, pkg: Express24Package) {
  const answer = await call(DATA_PATH, { method: "POST", params: { v: "Add", ...pkg, ...credentials(auth) } });
  if ([400, 401, 403, 422].includes(answer.status)) throw new Express24Error(words(answer, `Express 24 e refuzoi pakon (HTTP ${answer.status}).`), answer.status, false);
  const code = answer.status < 300 ? readCreatedCode(answer) : null;
  if (!code) throw new Express24Error(words(answer, "Express 24 nuk dha një përgjigje të qartë."), answer.status, true);
  return { trackingCode: code, trackingUrl: null, statusId: null, statusLabel: null };
}

/** Cancels a parcel, when its current status allows it. */
export async function cancelExpress24Package(auth: Express24Auth, trackingCode: string) {
  const answer = await call(DATA_PATH, { method: "POST", params: { v: "Delete", code: trackingCode, ...credentials(auth) } });
  if (answer.status >= 400) throw new Express24Error(words(answer, `Pakoja nuk u anulua (HTTP ${answer.status}).`), answer.status, answer.status >= 500);
  return words(answer, "Express 24 e mori kërkesën për anulim.");
}

/** Express 24 writes times in Albania's local time without a zone ("2026-12-06 14:43:46"). */
export function tiranaTime(text: string): string | null {
  const m = text.trim().match(/^(\d{4})-(\d{2})-(\d{2})[ T](\d{2}):(\d{2})(?::(\d{2}))?$/);
  if (!m) return null;
  const asUtc = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5], +(m[6] ?? 0));
  const parts = Object.fromEntries(new Intl.DateTimeFormat("en-US", { timeZone: "Europe/Tirane", hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit",
    hour: "2-digit", minute: "2-digit", second: "2-digit" }).formatToParts(new Date(asUtc)).map(p => [p.type, p.value]));
  const offset = Date.UTC(+parts.year, +parts.month - 1, +parts.day, +parts.hour, +parts.minute, +parts.second) - asUtc;
  return new Date(asUtc - offset).toISOString();
}

/**
 * The parcel's history from v=Status ({wisata: [{status, notes, date}]}, as Express 24 sends it), oldest first.
 * Null when the courier does not know the code (no entry).
 */
export function readStatusEntries(json: unknown): Express24TrackingEntry[] | null {
  const list = json && typeof json === "object" && !Array.isArray(json) ? Object.values(json as Record<string, unknown>).find(Array.isArray) : Array.isArray(json) ? json : null;
  const entries = ((list ?? []) as unknown[]).flatMap(item => {
    if (!item || typeof item !== "object") return [];
    const row = item as Record<string, unknown>;
    const label = typeof row.status === "string" && row.status.trim() ? row.status.trim().slice(0, 120) : null;
    const at = typeof row.date === "string" ? tiranaTime(row.date) : null;
    if (!label || !at) return [];
    return [{ statusId: null, label, notes: typeof row.notes === "string" && row.notes.trim() ? row.notes.trim().slice(0, 500) : null, occurredAt: at }];
  });
  return entries.length ? entries.sort((a, b) => a.occurredAt.localeCompare(b.occurredAt)) : null;
}

/** The parcel's tracking history (Express 24 gives no notices; it is read on request), or null for an unknown code. */
export async function readExpress24Status(auth: Express24Auth, trackingCode: string): Promise<Express24TrackingEntry[] | null> {
  const answer = await call(DATA_PATH, { method: "GET", params: { v: "Status", code: trackingCode, token: auth.token } });
  if (answer.status === 404) return null;
  if (answer.status >= 400) throw new Express24Error(words(answer, `Gjurmimi nuk u lexua (HTTP ${answer.status}).`), answer.status, answer.status >= 500);
  return readStatusEntries(answer.json);
}

/** The parcel's printable label (HTML with QR and barcode), or null when the courier does not know the code. */
export async function readExpress24Label(auth: Express24Auth, trackingCode: string): Promise<string | null> {
  const answer = await call(LABEL_PATH, { method: "POST", params: { trackingcode: trackingCode, ...credentials(auth) }, accept: "text/html" });
  if (answer.status === 404) return null;
  if (answer.status !== 200 || !answer.text.trim()) throw new Express24Error(`Etiketa nuk u gjenerua (HTTP ${answer.status}).`, answer.status, answer.status >= 500);
  // The label names its QR code and logo relative to Express 24's own page.
  const base = `<base href="${BASE_URL}/">`;
  return /<head[^>]*>/i.test(answer.text) ? answer.text.replace(/<head[^>]*>/i, m => `${m}${base}`) : `${base}${answer.text}`;
}
