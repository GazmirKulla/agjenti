import { decryptSecret, encryptSecret } from "@/lib/crypto/tokens";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isOwner } from "@/lib/team/service";
import { readOrdersWebsite } from "@/lib/fulfillment/config";
import { checkElitePostAccount, ElitePostError, type ElitePostAuth } from "./elite-post";
import { checkExpress24Account, Express24Error, type Express24Auth, type Express24KeyEncoding } from "./express24";

/**
 * A business's own courier accounts (Elite Post, Express 24; at most one of each): the credentials stay encrypted on
 * the server and are never shown again; members see only that one is connected, with which account, and, for Elite
 * Post, the address its notices go to.
 */
export const COURIER_PROVIDERS = ["elite_post", "express24"] as const;
export type CourierProvider = typeof COURIER_PROVIDERS[number];
export const COURIER_NAMES: Record<CourierProvider, string> = { elite_post: "Elite Post", express24: "Express 24" };
export const isCourierProvider = (value: unknown): value is CourierProvider => COURIER_PROVIDERS.includes(value as CourierProvider);

/** fragile: Express 24 marks the parcel as breakable (Elite Post has no such field). */
export type CourierSettings = { weight: number; canOpen: boolean; fragile: boolean };
export type CourierAccountView = {
  id: string; provider: CourierProvider; authMode: "credentials" | "token"; username: string | null;
  hasWebhookSecret: boolean; webhookUrl: string | null; settings: CourierSettings;
  /** Express 24 connected with the old API (username, password, token): it needs a v2 Key ID and secret to send. */
  needsNewCredential: boolean;
};
export const defaultCourierSettings: CourierSettings = { weight: 1, canOpen: true, fragile: false };

export function readCourierSettings(raw: unknown): CourierSettings {
  const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const weight = typeof value.weight === "number" && value.weight > 0 && value.weight <= 30 ? Math.round(value.weight * 100) / 100 : defaultCourierSettings.weight;
  return { weight, canOpen: typeof value.canOpen === "boolean" ? value.canOpen : defaultCourierSettings.canOpen, fragile: value.fragile === true };
}

function appOrigin() {
  const origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  return origin && /^https?:\/\//.test(origin) ? origin : null;
}
export const courierWebhookUrl = (accountId: string) => { const origin = appOrigin(); return origin ? `${origin}/api/webhooks/elite-post/${accountId}` : null; };

type Row = { id: string; business_id: string; provider: string; auth_mode: string; username: string | null; secret_ciphertext: string; webhook_secret_ciphertext: string | null; settings: unknown };
const columns = "id,business_id,provider,auth_mode,username,secret_ciphertext,webhook_secret_ciphertext,settings";

/** The account with its credentials, for a call to the courier. */
export type CourierAuth =
  | { accountId: string; provider: "elite_post"; auth: ElitePostAuth; settings: CourierSettings }
  | { accountId: string; provider: "express24"; auth: Express24Auth; settings: CourierSettings };

/**
 * Express 24 (API v2): the Key ID is kept as the account's username (it is not secret) and the HMAC secret, encrypted,
 * with how it is used as the key. An account connected with the old API (auth_mode credentials: password and token)
 * has no v2 secret: its calls refuse until the owner adds one.
 */
function express24Secret(row: Row): { secret: string; keyEncoding: Express24KeyEncoding } {
  if (row.auth_mode !== "token") return { secret: "", keyEncoding: "text" };
  const value = JSON.parse(decryptSecret(row.secret_ciphertext)) as { secret?: unknown; keyEncoding?: unknown };
  return { secret: typeof value.secret === "string" ? value.secret : "", keyEncoding: value.keyEncoding === "base64url" ? "base64url" : "text" };
}

function authOf(row: Row): CourierAuth {
  const settings = readCourierSettings(row.settings);
  if (row.provider === "express24")
    return { accountId: row.id, provider: "express24", settings, auth: { accountId: row.id, keyId: row.auth_mode === "token" ? row.username ?? "" : "", ...express24Secret(row) } };
  const secret = decryptSecret(row.secret_ciphertext);
  return { accountId: row.id, provider: "elite_post", settings, auth: row.auth_mode === "token"
    ? { accountId: row.id, mode: "token", token: secret } : { accountId: row.id, mode: "credentials", username: row.username ?? "", password: secret } };
}

function viewOf(row: Row): CourierAccountView {
  const provider = row.provider === "express24" ? "express24" : "elite_post";
  return { id: row.id, provider, authMode: row.auth_mode === "token" ? "token" : "credentials", username: row.username,
    hasWebhookSecret: Boolean(row.webhook_secret_ciphertext), webhookUrl: provider === "elite_post" ? courierWebhookUrl(row.id) : null, settings: readCourierSettings(row.settings),
    needsNewCredential: provider === "express24" && row.auth_mode !== "token" };
}

/** The business's courier accounts as its settings show them (no secret), Elite Post first. The caller checked access. */
export async function readCourierAccounts(businessId: string): Promise<CourierAccountView[]> {
  const { data, error } = await createServiceSupabase().from("courier_accounts").select(columns).eq("business_id", businessId);
  if (error) throw Error("courier_account_unavailable");
  return ((data ?? []) as Row[]).filter(row => isCourierProvider(row.provider)).map(viewOf)
    .sort((a, b) => COURIER_PROVIDERS.indexOf(a.provider) - COURIER_PROVIDERS.indexOf(b.provider));
}

/**
 * The account to call the courier with: the one of this provider, or, with none named, the business's only one.
 * Null when there is none, or when the business has several and none was named.
 */
export async function loadCourierAuth(businessId: string, provider?: CourierProvider): Promise<CourierAuth | null> {
  let query = createServiceSupabase().from("courier_accounts").select(columns).eq("business_id", businessId);
  if (provider) query = query.eq("provider", provider);
  const { data, error } = await query;
  if (error) throw Error("courier_account_unavailable");
  const rows = ((data ?? []) as Row[]).filter(row => isCourierProvider(row.provider));
  return rows.length === 1 ? authOf(rows[0]) : null;
}

/** The Elite Post account a courier notice is addressed to, with the secret it must be signed with. */
export async function loadWebhookAccount(accountId: string) {
  const { data, error } = await createServiceSupabase().from("courier_accounts").select(columns).eq("id", accountId).eq("provider", "elite_post").maybeSingle();
  if (error) throw Error("courier_account_unavailable");
  if (!data) return null;
  const row = data as Row;
  const account = authOf(row);
  if (account.provider !== "elite_post") return null;
  return { accountId: row.id, businessId: row.business_id, auth: account.auth, webhookSecret: row.webhook_secret_ciphertext ? decryptSecret(row.webhook_secret_ciphertext) : null };
}

export type CourierAccountInput = {
  provider?: CourierProvider;
  mode?: "credentials" | "token"; username?: string; secret?: string; webhookSecret?: string; clearWebhookSecret?: boolean;
  /** Express 24 (API v2): the credential's Key ID and HMAC secret, created by the owner in Express 24's panel. */
  keyId?: string; keySecret?: string;
  weight?: number; canOpen?: boolean; fragile?: boolean;
};
const text = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";
type Saved = { error: string } | { success: string };

/**
 * Owner only: connects or updates one of the business's courier accounts. New credentials are checked with the
 * courier before they are kept (read-only calls); leaving a secret empty keeps the stored one for the same account.
 */
export async function saveCourierAccount(businessId: string, userId: string, input: CourierAccountInput): Promise<Saved> {
  if (!await isOwner(businessId, userId)) return { error: "Vetëm pronari e lidh llogarinë e korrierit." };
  const provider = input.provider ?? "elite_post";
  if (!isCourierProvider(provider)) return { error: "Zgjidh korrierin." };
  // The website that takes the orders also sends them; the courier opens here once the orders stay with the Agent.
  try { const website = await readOrdersWebsite(businessId); if (website) return { error: `Porositë i merr webi i biznesit (${website}), që i dërgon edhe me postë. Korrieri lidhet këtu kur porositë mbeten te Agjenti.` }; }
  catch { return { error: "Lidhja me webin nuk u lexua. Provo përsëri." }; }
  const weight = input.weight === undefined ? defaultCourierSettings.weight : Number(input.weight);
  if (!Number.isFinite(weight) || weight <= 0 || weight > 30) return { error: "Pesha e zakonshme duhet të jetë mbi 0 dhe deri në 30 kg." };
  const db = createServiceSupabase();
  const { data: existing, error } = await db.from("courier_accounts").select(columns).eq("business_id", businessId).eq("provider", provider).maybeSingle();
  if (error) return { error: "Llogaria ekzistuese nuk u lexua." };
  const kept = existing as Row | null;
  const settings = { weight: Math.round(weight * 100) / 100, canOpen: input.canOpen !== false, ...(provider === "express24" ? { fragile: input.fragile === true } : {}) };
  const prepared = provider === "express24" ? await express24Account(input, kept) : await elitePostAccount(input, kept);
  if ("error" in prepared) return prepared;
  const { error: saveError } = await db.from("courier_accounts").upsert({
    business_id: businessId, provider, ...prepared.columns, settings, created_by: kept ? undefined : userId, updated_at: new Date().toISOString(),
  }, { onConflict: "business_id,provider" });
  const name = COURIER_NAMES[provider];
  if (saveError) return { error: `Llogaria e ${name} nuk u ruajt.` };
  return { success: prepared.checked ? `${name} u lidh: llogaria u kontrollua dhe u ruajt.` : `Cilësimet e ${name} u ruajtën.` };
}

type Prepared = { error: string } | { checked: boolean; columns: Record<string, unknown> };

async function elitePostAccount(input: CourierAccountInput, kept: Row | null): Promise<Prepared> {
  if (input.mode !== "credentials" && input.mode !== "token") return { error: "Zgjidh si hyn Agjenti në Elite Post." };
  const username = text(input.username, 200);
  if (input.mode === "credentials" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(username)) return { error: "Shkruaj email-in e llogarisë Elite Post." };
  const given = text(input.secret, 2000);
  const sameMode = kept?.auth_mode === input.mode && (input.mode === "token" || kept?.username === username);
  if (!given && !sameMode) return { error: input.mode === "token" ? "Vendos API token-in e Elite Post." : "Vendos fjalëkalimin e llogarisë Elite Post." };
  if (given) {
    const auth: ElitePostAuth = input.mode === "token" ? { accountId: kept?.id ?? "new", mode: "token", token: given } : { accountId: kept?.id ?? "new", mode: "credentials", username, password: given };
    try { await checkElitePostAccount(auth); }
    catch (cause) { return { error: cause instanceof ElitePostError ? cause.message : "Elite Post nuk u kontrollua. Provo përsëri." }; }
  }
  const webhook = text(input.webhookSecret, 500);
  return { checked: Boolean(given), columns: {
    auth_mode: input.mode, username: input.mode === "credentials" ? username : null,
    secret_ciphertext: given ? encryptSecret(given) : kept!.secret_ciphertext,
    webhook_secret_ciphertext: input.clearWebhookSecret ? null : webhook ? encryptSecret(webhook) : kept?.webhook_secret_ciphertext ?? null,
  } };
}

/**
 * Express 24 (API v2): the Key ID and HMAC secret the owner created in Express 24's panel. A new or changed credential
 * is checked with a read-only call before it is kept, and with it how the secret is used as the key. Leaving the
 * secret empty keeps the stored one for the same Key ID; an account still on the old API must give both.
 */
async function express24Account(input: CourierAccountInput, kept: Row | null): Promise<Prepared> {
  const keyId = text(input.keyId ?? input.username, 64);
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{11,63}$/.test(keyId)) return { error: "Shkruaj Key ID e kredencialit të Express 24 (API v2), siç e tregon paneli i Express 24." };
  const stored = kept?.auth_mode === "token" && kept.username === keyId ? (() => { try { return express24Secret(kept); } catch { return null; } })() : null;
  const given = text(input.keySecret, 500);
  if (!given && !stored?.secret) return { error: "Vendos secret-in HMAC të kredencialit të Express 24." };
  let keyEncoding = stored?.keyEncoding ?? "text";
  if (given) {
    try { keyEncoding = await checkExpress24Account({ accountId: kept?.id ?? "new", keyId, secret: given }); }
    catch (cause) { return { error: cause instanceof Express24Error ? cause.message : "Express 24 nuk u kontrollua. Provo përsëri." }; }
  }
  return { checked: Boolean(given), columns: {
    auth_mode: "token", username: keyId, secret_ciphertext: given ? encryptSecret(JSON.stringify({ secret: given, keyEncoding })) : kept!.secret_ciphertext,
    webhook_secret_ciphertext: null,
  } };
}

/** Owner only: removes one courier account. Parcels already created keep their tracking codes. */
export async function disconnectCourierAccount(businessId: string, userId: string, provider: CourierProvider = "elite_post"): Promise<Saved> {
  if (!await isOwner(businessId, userId)) return { error: "Vetëm pronari e shkëput llogarinë e korrierit." };
  if (!isCourierProvider(provider)) return { error: "Zgjidh korrierin." };
  const { error } = await createServiceSupabase().from("courier_accounts").delete().eq("business_id", businessId).eq("provider", provider);
  if (error) return { error: "Llogaria nuk u shkëput." };
  return { success: `${COURIER_NAMES[provider]} u shkëput. Dërgesat ekzistuese mbajnë kodet e gjurmimit.` };
}
