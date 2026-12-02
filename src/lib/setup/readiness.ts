import { activationSwitches } from "@/lib/orchestration/automatic-process";
import { createServiceSupabase } from "@/lib/supabase/service";
import { loadSetupStatus } from "./status";
import { setupGateMessage, setupSteps, type SetupStatus } from "./model";
import { loadContinuation } from "@/lib/onboarding/continuation-service";
import { missingFields, profileStatesBasics, readProfile, type BusinessProfile } from "@/lib/business-profile/model";
import { pendingReviewCount } from "@/lib/knowledge/pending-review";

/** Is the agent answering customers, and if not, what is missing.
 * Shown as the onboarding channel step, the "Gati për klientët" card and the
 * live mark in the header; the gate itself stays in launch_business. */
export type ReadinessStep = { key: "sources" | "profile" | "knowledge" | "agent" | "test" | "channel" | "live"; title: string; done: boolean; recommended?: boolean; href?: string; action: string };
/** After going live: what still makes the Agent's answers weaker, each opening where it is done. */
export type ImproveStep = { key: "profile" | "products" | "services" | "review" | "whatsapp"; title: string; detail: string; href: string; action: string; recommended?: boolean };
/** What the card reads besides the setup status; absent where a caller does not need it. */
export type ReadinessDetails = {
  publicProfile: BusinessProfile;
  /** Customers whose last message in the past 24 hours has no reply yet; null when it could not be read. */
  waiting?: number | null;
  /** Active products and services without a description. */
  undescribed?: { products: number; services: number } | null;
  /** Knowledge the sources proposed that waits for the owner. */
  review?: number | null;
};
export type Readiness = {
  live: boolean;
  autoReply: boolean;
  channel: { instagram: string | null; whatsapp: boolean };
  steps: ReadinessStep[];
  /** Why automatic replies cannot be switched on yet; null when they can. */
  blocked: string | null;
  tested: boolean;
  base: string;
  /** The orders and bookings switches next to the automatic replies; null when they could not be read. */
  switches?: import("@/lib/orchestration/automatic-process").ActivationSwitches | null;
  /** The onboarding profile questions are still open (answered in the card). */
  profileQuestions: boolean;
  /** What the public profile does not say yet, by label. */
  profileMissing: string[];
  /** Customers who wrote in the past 24 hours and wait for a reply; null when unknown. */
  waiting: number | null;
  /** After going live: what is left to improve. */
  improve: ImproveStep[];
};

/** profile: the onboarding questions still waiting (null when the business has none). details: the public profile
 * and the counts the card shows; without them the profile step stands for the onboarding questions only. */
export function readinessFrom(status: SetupStatus, autoReply: boolean, channel: Readiness["channel"], base: string, profile: { open: boolean } | null = null,
  details?: ReadinessDetails): Readiness {
  const offer = setupSteps(status).find((step) => step.key === "products");
  const sources = setupSteps(status).find((step) => step.key === "sources");
  const connected = status.connected;
  const live = autoReply && connected && status.agentReady;
  const basics = details ? profileStatesBasics(details.publicProfile) : true;
  const profileMissing = details ? missingFields(details.publicProfile).map((field) => field.label) : [];
  const steps: ReadinessStep[] = [
    // Instagram and website: they help a lot, but a business may have neither.
    { key: "sources", title: "Instagram-i dhe website-i", done: !!sources?.done, recommended: true, href: `${base}/knowledge`, action: "Shto burimet" },
    // The onboarding questions (answered or set aside in the card) and the public profile the Agent tells customers:
    // who the business is and how to reach it. It never blocks going live.
    ...(profile || details ? [{ key: "profile" as const, title: "Profili i biznesit", done: !profile?.open && (!details || basics),
      href: profile?.open ? base : `${base}/agents/business`, action: profile?.open ? "Përgjigju" : "Plotëso profilin" }] : []),
    { key: "knowledge", title: offer?.title ?? "Shto njohuritë ose produktet", done: !!offer?.done, href: `${base}/${offer?.path ?? "knowledge"}`, action: offer?.action ?? "Hap" },
    { key: "agent", title: "Udhëzimet e Agjentit", done: status.agentReady, href: `${base}/agents`, action: "Hap udhëzimet" },
    { key: "test", title: "Provo Agjentin", done: status.tested, recommended: true, href: `${base}/agents/test`, action: "Provo" },
    { key: "channel", title: "Lidh Instagram-in ose WhatsApp-in", done: connected, href: `${base}/integrations`, action: "Lidh kanalin" },
    { key: "live", title: "Aktivizo përgjigjet automatike", done: live, action: "Aktivizo" },
  ];
  return { live, autoReply, channel, steps, blocked: setupGateMessage(status), tested: status.tested, base,
    profileQuestions: Boolean(profile?.open), profileMissing, waiting: details?.waiting ?? null,
    improve: live && details ? improveSteps(details, { basics, profileMissing, whatsapp: channel.whatsapp }, base) : [] };
}

const count = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** After going live: the gaps in what the Agent can tell customers. The card shows while any of the required ones is left. */
function improveSteps(details: ReadinessDetails, state: { basics: boolean; profileMissing: string[]; whatsapp: boolean }, base: string): ImproveStep[] {
  const steps: ImproveStep[] = [];
  if (!state.basics) steps.push({ key: "profile", title: "Plotëso profilin publik", detail: `Agjenti nuk di ende: ${state.profileMissing.join(", ").toLocaleLowerCase("sq")}.`,
    href: `${base}/agents/business`, action: "Plotëso profilin" });
  const undescribed = details.undescribed;
  if (undescribed?.products) steps.push({ key: "products", title: "Shto përshkrimet e produkteve", detail: `${count(undescribed.products, "produkt", "produkte")} pa përshkrim: Agjenti ${undescribed.products === 1 ? "e" : "i"} gjen vetëm kur klienti thotë emrin.`,
    href: `${base}/products`, action: "Hap produktet" });
  if (undescribed?.services) steps.push({ key: "services", title: "Shto përshkrimet e shërbimeve", detail: `${count(undescribed.services, "shërbim", "shërbime")} pa përshkrim: Agjenti nuk ka çfarë të shpjegojë përtej emrit dhe çmimit.`,
    href: `${base}/services`, action: "Hap shërbimet" });
  if (details.review) steps.push({ key: "review", title: "Shqyrto çfarë gjeti Agjenti", detail: `${count(details.review, "njohuri pret", "njohuri presin")} konfirmimin tënd para se Agjenti t'i përdorë.`,
    href: `${base}/agents/learn?tab=shqyrtim`, action: "Shqyrto" });
  if (!state.whatsapp) steps.push({ key: "whatsapp", title: "Lidh edhe WhatsApp-in", detail: "Agjenti u përgjigjet edhe klientëve që shkruajnë në WhatsApp.",
    href: `${base}/integrations`, action: "Lidh WhatsApp", recommended: true });
  return steps.some((step) => !step.recommended) ? steps : [];
}

/** Customers whose last message in the past 24 hours is still the last one in the chat (no reply since). */
async function waitingCustomers(db: ReturnType<typeof createServiceSupabase>, businessId: string): Promise<number | null> {
  const { data, error } = await db.from("conversations").select("last_inbound_at,last_message_at").eq("business_id", businessId)
    .in("channel", ["instagram", "whatsapp"]).gte("last_inbound_at", new Date(Date.now() - 24 * 3600_000).toISOString()).limit(1000);
  if (error) return null;
  return (data ?? []).filter((row) => row.last_inbound_at && (!row.last_message_at || Date.parse(row.last_message_at) <= Date.parse(row.last_inbound_at))).length;
}

/** Active products and services that have no description. */
async function undescribedOffer(db: ReturnType<typeof createServiceSupabase>, businessId: string) {
  const empty = "description.is.null,description.eq.";
  const [products, services] = await Promise.all([
    db.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true).is("archived_at", null).eq("item_kind", "product").or(empty),
    db.from("booking_services").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true).or(empty),
  ]);
  if (products.error || services.error) return null;
  return { products: products.count ?? 0, services: services.count ?? 0 };
}

export async function loadReadiness(business: { id: string; slug: string; auto_reply?: boolean | null }): Promise<Readiness | null> {
  try {
    const db = createServiceSupabase();
    const [status, ig, wa, row, profile, switches] = await Promise.all([
      loadSetupStatus(business.id),
      db.from("instagram_connections").select("username").eq("business_id", business.id).eq("status", "connected").maybeSingle(),
      db.from("whatsapp_connections").select("status").eq("business_id", business.id).maybeSingle(),
      db.from("businesses").select("auto_reply,public_profile").eq("id", business.id).maybeSingle(),
      loadContinuation(business.id).catch(() => null),
      activationSwitches(business.id),
    ]);
    if (!status.available) return null;
    const channel = { instagram: ig.data ? ig.data.username ?? "" : null, whatsapp: wa.data?.status === "connected" };
    const autoReply = business.auto_reply === undefined ? Boolean(row.data?.auto_reply) : Boolean(business.auto_reply);
    const live = autoReply && status.connected && status.agentReady;
    // Before going live: who is waiting for a reply; after: what the Agent cannot tell yet. Each count is optional.
    const [waiting, undescribed, review] = await Promise.all([
      live ? null : waitingCustomers(db, business.id).catch(() => null),
      live ? undescribedOffer(db, business.id).catch(() => null) : null,
      live ? pendingReviewCount(db, business.id).catch(() => null) : null,
    ]);
    const details: ReadinessDetails = { publicProfile: readProfile(row.data?.public_profile), waiting, undescribed, review };
    return { ...readinessFrom(status, autoReply, channel, `/b/${business.slug}`, profile ? { open: profile.items.some((item) => item.step === "profile" && item.status === "open") } : null, details), switches };
  } catch {
    return null;
  }
}

/** A small summary for the mobile app's Home card. */
export function readinessSummary(readiness: Readiness | null) {
  if (!readiness) return null;
  const required = readiness.steps.filter((step) => !step.recommended);
  const next = readiness.steps.find((step) => !step.done && !step.recommended) ?? null;
  return {
    live: readiness.live,
    done: required.filter((step) => step.done).length,
    total: required.length,
    tested: readiness.tested,
    blocked: readiness.blocked,
    steps: readiness.steps.map((step) => ({ key: step.key, title: step.title, done: step.done, recommended: !!step.recommended, path: step.href ?? null })),
    // Switching the replies on happens on Kanalet, where the switch lives.
    next: next ? { key: next.key, title: next.title, path: next.href ?? `${readiness.base}/integrations` } : null,
  };
}
