import { decryptSecret, encryptSecret } from "@/lib/crypto/tokens";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isOwner } from "@/lib/team/service";
import { readOrdersWebsite } from "@/lib/fulfillment/config";
import { checkElitePostAccount, ElitePostError, type ElitePostAuth } from "./elite-post";
import { checkExpress24Account, Express24Error, type Express24Auth } from "./express24";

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

/** Express 24 keeps the API password and the business's token together, as one encrypted secret. */
function express24Secret(ciphertext: string) {
  const value = JSON.parse(decryptSecret(ciphertext)) as { password?: unknown; token?: unknown };
  return { password: typeof value.password === "string" ? value.password : "", token: typeof value.token === "string" ? value.token : "" };
}

function authOf(row: Row): CourierAuth {
  const settings = readCourierSettings(row.settings);
  if (row.provider === "express24")
    return { accountId: row.id, provider: "express24", settings, auth: { accountId: row.id, username: row.username ?? "", ...express24Secret(row.secret_ciphertext) } };
  const secret = decryptSecret(row.secret_ciphertext);
  return { accountId: row.id, provider: "elite_post", settings, auth: row.auth_mode === "token"
    ? { accountId: row.id, mode: "token", token: secret } : { accountId: row.id, mode: "credentials", username: row.username ?? "", password: secret } };
}

function viewOf(row: Row): CourierAccountView {
  const provider = row.provider === "express24" ? "express24" : "elite_post";
  return { id: row.id, provider, authMode: row.auth_mode === "token" ? "token" : "credentials", username: row.username,
    hasWebhookSecret: Boolean(row.webhook_secret_ciphertext), webhookUrl: provider === "elite_post" ? courierWebhookUrl(row.id) : null, settings: readCourierSettings(row.settings) };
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
  /** Express 24: the API user's password and the business's token (the username goes in `username`). */
  password?: string; token?: string;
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

/** Express 24: the API user's username and password with the business's token; a new one is checked before it is kept. */
async function express24Account(input: CourierAccountInput, kept: Row | null): Promise<Prepared> {
  const username = text(input.username, 200);
  if (username.length < 2) return { error: "Shkruaj përdoruesin e API-së së Express 24." };
  const stored = kept ? (() => { try { return express24Secret(kept.secret_ciphertext); } catch { return null; } })() : null;
  const password = text(input.password, 500) || (stored && kept?.username === username ? stored.password : "");
  const token = text(input.token, 500) || stored?.token || "";
  if (!password) return { error: "Vendos fjalëkalimin e API-së së Express 24." };
  if (!token) return { error: "Vendos token-in e Express 24 (te Express 24 → Token)." };
  const changed = !stored || stored.password !== password || stored.token !== token || kept?.username !== username;
  if (changed) {
    try { await checkExpress24Account({ accountId: kept?.id ?? "new", username, password, token }); }
    catch (cause) { return { error: cause instanceof Express24Error ? cause.message : "Express 24 nuk u kontrollua. Provo përsëri." }; }
  }
  return { checked: changed, columns: {
    auth_mode: "credentials", username, secret_ciphertext: changed ? encryptSecret(JSON.stringify({ password, token })) : kept!.secret_ciphertext,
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
