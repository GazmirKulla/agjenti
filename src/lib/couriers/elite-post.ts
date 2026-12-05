/**
 * Elite Post's client API (rest.elitepost.al), with a business's own account: a static API token, or the account's
 * email and password exchanged for a token (kept in memory per account and renewed after a 401). The paths and fields
 * are the ones Zana Store uses in production.
 */
const BASE_URL = (process.env.ELITE_POST_API_URL?.trim() || "https://rest.elitepost.al").replace(/\/+$/, "");
const LOGIN_PATH = "/api/auth/v1/authorization/using-credentials";
const CREATE_PATH = "/api/client/v3/packages/standard-store";
const TIMEOUT_MS = 20_000;
/** Elite Post statuses a client may set: 1 created, 14 ready for pick-up. */
export const ELITE_POST_STATUS_PICK_UP = 14;
/** Elite Post: 1 = document, 2 = parcel. */
export const ELITE_POST_PARCEL = 2;
/** Elite Post's currency ids. */
export const ELITE_POST_CURRENCIES: Record<string, number> = { ALL: 1, EUR: 2, USD: 3 };

export type ElitePostAuth = { accountId: string; mode: "token"; token: string } | { accountId: string; mode: "credentials"; username: string; password: string };

/** Body of POST /api/client/v3/packages/standard-store. */
export type ElitePostPackage = {
  consignee_full_name: string;
  consignee_cell_phone: string;
  consignee_address: string;
  consignee_zone_name?: string;
  consignee_email?: string;
  package_type_id: number;
  weight: number;
  quantity: number;
  consignee_has_payment: boolean;
  consignee_payment_amount?: number;
  consignee_payment_currency_id?: number;
  invoice_number?: string;
  description?: string;
  r_notes?: string;
  can_be_opened_on_delivery: boolean;
  include_tracking_url: true;
};

export type ElitePostTrackingEntry = { statusId: number | null; label: string | null; notes: string | null; occurredAt: string };

/**
 * A failed call. `uncertain`: no answer that says whether the courier acted (timeout, broken connection, a server
 * error), so a parcel may exist; otherwise the courier clearly refused.
 */
export class ElitePostError extends Error {
  constructor(message: string, readonly httpStatus: number | null, readonly uncertain: boolean) { super(message); this.name = "ElitePostError"; }
}

type Envelope<T> = { code?: number; response?: T; message?: string };
const tokens = new Map<string, string>();

/** The courier's own words for a refusal ({message, response: {field: [..]}}), without anything else. */
function describe(body: Envelope<unknown> | null, fallback: string) {
  const parts: string[] = [];
  if (typeof body?.message === "string" && body.message.trim()) parts.push(body.message.trim());
  const details = body?.response;
  if (details && typeof details === "object" && !Array.isArray(details))
    for (const value of Object.values(details as Record<string, unknown>)) {
      if (Array.isArray(value)) parts.push(...value.filter((v): v is string => typeof v === "string"));
      else if (typeof value === "string") parts.push(value);
    }
  return parts.length ? [...new Set(parts)].join(" · ").slice(0, 400) : fallback;
}

async function call<T>(path: string, init: { method: string; body?: unknown; token?: string }) {
  const headers: Record<string, string> = { Accept: "application/json", "Content-Type": "application/json" };
  if (init.token) headers.Authorization = `Bearer ${init.token}`;
  let res: Response;
  try {
    res = await fetch(`${BASE_URL}${path}`, { method: init.method, headers, cache: "no-store", signal: AbortSignal.timeout(TIMEOUT_MS),
      body: init.body === undefined ? undefined : JSON.stringify(init.body) });
  } catch (error) {
    throw new ElitePostError(error instanceof Error && error.name === "TimeoutError" ? "Elite Post nuk u përgjigj në kohë." : "Nuk u lidh me Elite Post.", null, true);
  }
  const body = await res.json().catch(() => null) as Envelope<T> | null;
  return { status: res.status, body };
}

function pickToken(value: unknown): string | null {
  if (typeof value === "string" && value.trim()) return value.trim();
  if (!value || typeof value !== "object") return null;
  for (const key of ["access_token", "token", "accessToken", "bearer_token"]) {
    const found = (value as Record<string, unknown>)[key];
    if (typeof found === "string" && found.trim()) return found.trim();
  }
  return null;
}

async function login(auth: Extract<ElitePostAuth, { mode: "credentials" }>, remember = true) {
  // Elite Post: the account's email as `username`, and a device name.
  const { status, body } = await call<unknown>(LOGIN_PATH, { method: "POST", body: { username: auth.username, password: auth.password, device_name: "agjenti" } });
  const token = pickToken(body?.response) ?? pickToken(body);
  if (status >= 500) throw new ElitePostError("Elite Post nuk u përgjigj. Provo përsëri.", status, true);
  if (status >= 400 || (body?.code != null && body.code !== 200) || !token) throw new ElitePostError(describe(body, "Hyrja në Elite Post dështoi. Kontrollo email-in dhe fjalëkalimin."), status, false);
  if (remember) tokens.set(auth.accountId, token);
  return token;
}

async function token(auth: ElitePostAuth, fresh = false) {
  if (auth.mode === "token") return auth.token;
  const kept = tokens.get(auth.accountId);
  return kept && !fresh ? kept : login(auth);
}

const unauthorized = (status: number, body: Envelope<unknown> | null) => status === 401 || body?.code === 401;

/** One call with the account's token; a login token that expired is renewed once. */
async function authorized<T>(auth: ElitePostAuth, path: string, init: { method: string; body?: unknown }) {
  let result = await call<T>(path, { ...init, token: await token(auth) });
  if (unauthorized(result.status, result.body) && auth.mode === "credentials") result = await call<T>(path, { ...init, token: await token(auth, true) });
  if (unauthorized(result.status, result.body)) throw new ElitePostError("Elite Post nuk e pranoi llogarinë. Kontrollo kredencialet te Porositë → Cilësimet → Dorëzimi dhe pagesa.", 401, false);
  return result;
}

/**
 * Checks the account: signs in (credentials), or asks for an unknown parcel's tracking with the token, where only a
 * refused token (401) or no answer counts; an empty or "not found" answer means the token was accepted.
 */
export async function checkElitePostAccount(auth: ElitePostAuth) {
  // A check never keeps the token: the account may not be saved.
  if (auth.mode === "credentials") { await login(auth, false); return; }
  const { status } = await call<unknown>("/api/client/v2/packages/get-package-tracking-by-tracking-code/0", { method: "GET", token: auth.token });
  if (unauthorized(status, null) || status === 403) throw new ElitePostError("Elite Post nuk e pranoi token-in.", status, false);
  if (status >= 500) throw new ElitePostError("Elite Post nuk u përgjigj. Provo përsëri.", status, true);
}

/**
 * Creates the parcel. A refusal before the courier acted (4xx with its reasons) is certain; anything else after the
 * request left (no answer, 5xx, a 200 without a tracking code) is uncertain: the parcel may exist.
 */
export async function createElitePostPackage(auth: ElitePostAuth, pkg: ElitePostPackage) {
  const { status, body } = await authorized<{ tracking_code?: string; tracking_url?: string | null; status?: { id?: number; label?: string } | null }>(auth, CREATE_PATH, { method: "POST", body: pkg });
  const tracking = typeof body?.response?.tracking_code === "string" ? body.response.tracking_code.trim() : "";
  if (status >= 400 && status < 500) throw new ElitePostError(describe(body, `Elite Post e refuzoi pakon (HTTP ${status}).`), status, false);
  if (status >= 300 || body?.code !== 200 || !tracking) throw new ElitePostError(describe(body, "Elite Post nuk dha një përgjigje të qartë."), status, true);
  const url = typeof body.response?.tracking_url === "string" ? body.response.tracking_url.trim() : "";
  return { trackingCode: tracking, trackingUrl: url || null, statusId: body.response?.status?.id ?? null, statusLabel: body.response?.status?.label?.trim() || null };
}

/** Moves a parcel to another client status (here: ready for pick-up). */
export async function setElitePostStatus(auth: ElitePostAuth, trackingCode: string, statusId: number, note: string) {
  const { status, body } = await authorized<unknown>(auth, `/api/client/v1/packages/update-status-by-tracking-code/${encodeURIComponent(trackingCode)}`,
    { method: "PATCH", body: { status_id: statusId, status_note: note } });
  if (status >= 400 || body?.code !== 200) throw new ElitePostError(describe(body, `Statusi i pakos nuk u ndryshua (HTTP ${status}).`), status, status >= 500);
}

type RawTracking = { tracking_code?: string; package_tracking?: { status_id?: number; notes?: string | null; created_at?: string; status?: { id?: number; label?: string } | null }[] };

/** The tracking history of parcels, by lower-cased tracking code. A code the courier does not know is absent. */
export async function readElitePostTracking(auth: ElitePostAuth, codes: string[]) {
  const unique = [...new Set(codes.map(c => c.trim()).filter(Boolean))];
  const found = new Map<string, ElitePostTrackingEntry[]>();
  if (!unique.length) return found;
  const { status, body } = await authorized<RawTracking[]>(auth, `/api/client/v2/packages/get-package-tracking-by-tracking-code/${unique.map(encodeURIComponent).join(",")}`, { method: "GET" });
  if (status >= 400 || body?.code !== 200) throw new ElitePostError(describe(body, `Gjurmimi nuk u lexua (HTTP ${status}).`), status, status >= 500);
  for (const pkg of Array.isArray(body.response) ? body.response : []) {
    const code = typeof pkg.tracking_code === "string" ? pkg.tracking_code.trim().toLowerCase() : "";
    if (!code) continue;
    found.set(code, (pkg.package_tracking ?? []).filter(e => typeof e.created_at === "string" && Number.isFinite(Date.parse(e.created_at))).map(e => ({
      statusId: e.status?.id ?? e.status_id ?? null,
      label: e.status?.label?.trim().slice(0, 120) || null,
      notes: typeof e.notes === "string" && e.notes.trim() ? e.notes.trim().slice(0, 500) : null,
      occurredAt: new Date(e.created_at as string).toISOString(),
    })));
  }
  return found;
}
