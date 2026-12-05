import { decryptSecret, encryptSecret } from "@/lib/crypto/tokens";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isOwner } from "@/lib/team/service";
import { readOrdersWebsite } from "@/lib/fulfillment/config";
import { checkElitePostAccount, ElitePostError, type ElitePostAuth } from "./elite-post";

/**
 * A business's own courier account (Elite Post): the credentials stay encrypted on the server and are never shown
 * again; members see only that it is connected, with which account, and the address the courier's notices go to.
 */
export type CourierSettings = { weight: number; canOpen: boolean };
export type CourierAccountView = {
  id: string; provider: "elite_post"; authMode: "credentials" | "token"; username: string | null;
  hasWebhookSecret: boolean; webhookUrl: string | null; settings: CourierSettings;
};
export const defaultCourierSettings: CourierSettings = { weight: 1, canOpen: true };

export function readCourierSettings(raw: unknown): CourierSettings {
  const value = raw && typeof raw === "object" ? raw as Record<string, unknown> : {};
  const weight = typeof value.weight === "number" && value.weight > 0 && value.weight <= 30 ? Math.round(value.weight * 100) / 100 : defaultCourierSettings.weight;
  return { weight, canOpen: typeof value.canOpen === "boolean" ? value.canOpen : defaultCourierSettings.canOpen };
}

function appOrigin() {
  const origin = process.env.NEXT_PUBLIC_APP_URL?.replace(/\/$/, "");
  return origin && /^https?:\/\//.test(origin) ? origin : null;
}
export const courierWebhookUrl = (accountId: string) => { const origin = appOrigin(); return origin ? `${origin}/api/webhooks/elite-post/${accountId}` : null; };

type Row = { id: string; business_id: string; provider: string; auth_mode: string; username: string | null; secret_ciphertext: string; webhook_secret_ciphertext: string | null; settings: unknown };
const columns = "id,business_id,provider,auth_mode,username,secret_ciphertext,webhook_secret_ciphertext,settings";

function authOf(row: Row): ElitePostAuth {
  const secret = decryptSecret(row.secret_ciphertext);
  return row.auth_mode === "token" ? { accountId: row.id, mode: "token", token: secret } : { accountId: row.id, mode: "credentials", username: row.username ?? "", password: secret };
}

/** The business's Elite Post account as its settings show it (no secret), or null. The caller checked access. */
export async function readCourierAccount(businessId: string): Promise<CourierAccountView | null> {
  const { data, error } = await createServiceSupabase().from("courier_accounts").select(columns).eq("business_id", businessId).eq("provider", "elite_post").maybeSingle();
  if (error) throw Error("courier_account_unavailable");
  if (!data) return null;
  const row = data as Row;
  return { id: row.id, provider: "elite_post", authMode: row.auth_mode === "token" ? "token" : "credentials", username: row.username,
    hasWebhookSecret: Boolean(row.webhook_secret_ciphertext), webhookUrl: courierWebhookUrl(row.id), settings: readCourierSettings(row.settings) };
}

/** The account with its credentials, for a call to the courier. Null when the business has none. */
export async function loadCourierAuth(businessId: string) {
  const { data, error } = await createServiceSupabase().from("courier_accounts").select(columns).eq("business_id", businessId).eq("provider", "elite_post").maybeSingle();
  if (error) throw Error("courier_account_unavailable");
  if (!data) return null;
  const row = data as Row;
  return { accountId: row.id, auth: authOf(row), settings: readCourierSettings(row.settings) };
}

/** The account a courier notice is addressed to, with the secret it must be signed with. */
export async function loadWebhookAccount(accountId: string) {
  const { data, error } = await createServiceSupabase().from("courier_accounts").select(columns).eq("id", accountId).maybeSingle();
  if (error) throw Error("courier_account_unavailable");
  if (!data) return null;
  const row = data as Row;
  return { accountId: row.id, businessId: row.business_id, auth: authOf(row), webhookSecret: row.webhook_secret_ciphertext ? decryptSecret(row.webhook_secret_ciphertext) : null };
}

export type CourierAccountInput = {
  mode: "credentials" | "token"; username?: string; secret?: string; webhookSecret?: string; clearWebhookSecret?: boolean; weight?: number; canOpen?: boolean;
};
const text = (value: unknown, max: number) => typeof value === "string" ? value.trim().slice(0, max) : "";

/**
 * Owner only: connects or updates the business's Elite Post account. New credentials are checked with Elite Post
 * before they are kept; leaving the password or token empty keeps the stored one (for the same sign-in mode).
 */
export async function saveCourierAccount(businessId: string, userId: string, input: CourierAccountInput): Promise<{ error: string } | { success: string }> {
  if (!await isOwner(businessId, userId)) return { error: "Vetëm pronari e lidh llogarinë e korrierit." };
  // The website that takes the orders also sends them; the courier opens here once the orders stay with the Agent.
  try { const website = await readOrdersWebsite(businessId); if (website) return { error: `Porositë i merr webi i biznesit (${website}), që i dërgon edhe me postë. Korrieri lidhet këtu kur porositë mbeten te Agjenti.` }; }
  catch { return { error: "Lidhja me webin nuk u lexua. Provo përsëri." }; }
  if (input.mode !== "credentials" && input.mode !== "token") return { error: "Zgjidh si hyn Agjenti në Elite Post." };
  const username = text(input.username, 200);
  if (input.mode === "credentials" && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(username)) return { error: "Shkruaj email-in e llogarisë Elite Post." };
  const weight = input.weight === undefined ? defaultCourierSettings.weight : Number(input.weight);
  if (!Number.isFinite(weight) || weight <= 0 || weight > 30) return { error: "Pesha e zakonshme duhet të jetë mbi 0 dhe deri në 30 kg." };
  const db = createServiceSupabase();
  const { data: existing, error } = await db.from("courier_accounts").select(columns).eq("business_id", businessId).eq("provider", "elite_post").maybeSingle();
  if (error) return { error: "Llogaria ekzistuese nuk u lexua." };
  const kept = existing as Row | null;
  const given = text(input.secret, 2000);
  const sameMode = kept?.auth_mode === input.mode && (input.mode === "token" || kept?.username === username);
  if (!given && !sameMode) return { error: input.mode === "token" ? "Vendos API token-in e Elite Post." : "Vendos fjalëkalimin e llogarisë Elite Post." };
  const secretCiphertext = given ? encryptSecret(given) : kept!.secret_ciphertext;
  if (given) {
    const auth: ElitePostAuth = input.mode === "token" ? { accountId: kept?.id ?? "new", mode: "token", token: given } : { accountId: kept?.id ?? "new", mode: "credentials", username, password: given };
    try { await checkElitePostAccount(auth); }
    catch (cause) { return { error: cause instanceof ElitePostError ? cause.message : "Elite Post nuk u kontrollua. Provo përsëri." }; }
  }
  const webhook = text(input.webhookSecret, 500);
  const webhookCiphertext = input.clearWebhookSecret ? null : webhook ? encryptSecret(webhook) : kept?.webhook_secret_ciphertext ?? null;
  const { error: saveError } = await db.from("courier_accounts").upsert({
    business_id: businessId, provider: "elite_post", auth_mode: input.mode, username: input.mode === "credentials" ? username : null,
    secret_ciphertext: secretCiphertext, webhook_secret_ciphertext: webhookCiphertext,
    settings: { weight: Math.round(weight * 100) / 100, canOpen: input.canOpen !== false }, created_by: kept ? undefined : userId, updated_at: new Date().toISOString(),
  }, { onConflict: "business_id,provider" });
  if (saveError) return { error: "Llogaria e Elite Post nuk u ruajt." };
  return { success: given ? "Elite Post u lidh: llogaria u kontrollua dhe u ruajt." : "Cilësimet e Elite Post u ruajtën." };
}

/** Owner only: removes the account. Parcels already created keep their tracking codes. */
export async function disconnectCourierAccount(businessId: string, userId: string): Promise<{ error: string } | { success: string }> {
  if (!await isOwner(businessId, userId)) return { error: "Vetëm pronari e shkëput llogarinë e korrierit." };
  const { error } = await createServiceSupabase().from("courier_accounts").delete().eq("business_id", businessId).eq("provider", "elite_post");
  if (error) return { error: "Llogaria nuk u shkëput." };
  return { success: "Elite Post u shkëput. Dërgesat ekzistuese mbajnë kodet e gjurmimit." };
}
