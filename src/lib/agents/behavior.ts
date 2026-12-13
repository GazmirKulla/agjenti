import { createServiceSupabase } from "@/lib/supabase/service";
import { isPlatformAdmin } from "@/lib/tenant/access";
import { ConfigurationError, saveConfiguration } from "@/lib/agent-configuration/service";

/** What the customer agent does by itself, set by the business (businesses.agent_behavior). */
export type Escalation = "handoff" | "notify" | "off";
/** When the business's sources do not hold what the customer asked: wait silently for the owner; tell the customer we
 * get back to them later, ask the owner, and hand over only what the business's people must decide (the default);
 * or hand the conversation to staff. */
export type MissingKnowledge = "wait" | "acknowledge" | "handoff";
export const missingKnowledgeModes: readonly MissingKnowledge[] = ["wait", "acknowledge", "handoff"];
/** orders: whether the agent takes orders for the products (on by default; each product can still be left out).
 * nameFromChannel: an order with no name yet starts with the chat account's name (on by default). */
/** derivedAnswers: whether the agent may give an answer it works out from the sources, said as an estimate (on by default).
 * priceNegotiation: what the agent says when asked for a discount: the prices are fixed, or the owner answers; null: not
 * set (the question is treated like any other the sources may or may not answer, as before). */
export type PriceNegotiation = "fixed" | "ask_owner";
export type AgentBehavior = { voice: boolean; escalation: Escalation; missingKnowledge: MissingKnowledge; orders: boolean; nameFromChannel: boolean;
  derivedAnswers: boolean; priceNegotiation: PriceNegotiation | null };
export const defaultAgentBehavior: AgentBehavior = { voice: true, escalation: "handoff", missingKnowledge: "acknowledge", orders: true, nameFromChannel: true, derivedAnswers: true, priceNegotiation: null };

export function readAgentBehavior(raw: unknown): AgentBehavior {
  const value = raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {};
  return {
    voice: typeof value.voice === "boolean" ? value.voice : defaultAgentBehavior.voice,
    escalation: value.escalation === "notify" || value.escalation === "off" || value.escalation === "handoff" ? value.escalation : defaultAgentBehavior.escalation,
    missingKnowledge: missingKnowledgeModes.includes(value.missingKnowledge as MissingKnowledge) ? value.missingKnowledge as MissingKnowledge : defaultAgentBehavior.missingKnowledge,
    orders: typeof value.orders === "boolean" ? value.orders : defaultAgentBehavior.orders,
    nameFromChannel: typeof value.nameFromChannel === "boolean" ? value.nameFromChannel : defaultAgentBehavior.nameFromChannel,
    derivedAnswers: typeof value.derivedAnswers === "boolean" ? value.derivedAnswers : defaultAgentBehavior.derivedAnswers,
    priceNegotiation: value.priceNegotiation === "fixed" || value.priceNegotiation === "ask_owner" ? value.priceNegotiation : defaultAgentBehavior.priceNegotiation,
  };
}

/** Whether the business has chosen what happens to a question its sources do not answer, or the platform's default applies. */
export async function missingKnowledgeChosen(businessId: string): Promise<boolean | null> {
  const { data, error } = await createServiceSupabase().from("businesses").select("agent_behavior").eq("id", businessId).maybeSingle();
  if (error) return null;
  const raw = data?.agent_behavior as Record<string, unknown> | null | undefined;
  return missingKnowledgeModes.includes(raw?.missingKnowledge as MissingKnowledge);
}

/** The stored settings; the defaults when they cannot be read (reading voice and handing off never block a reply). */
export async function loadAgentBehavior(businessId: string): Promise<AgentBehavior> {
  const { data, error } = await createServiceSupabase().from("businesses").select("agent_behavior").eq("id", businessId).maybeSingle();
  return error ? defaultAgentBehavior : readAgentBehavior(data?.agent_behavior);
}

/** Owner or platform administrator; only these settings, each with its allowed values. */
export async function storeAgentBehavior(businessId: string, userId: string, patch: Partial<Record<keyof AgentBehavior, unknown>>) {
  const db = createServiceSupabase();
  const { data: member } = await db.from("business_users").select("role").eq("business_id", businessId).eq("user_id", userId).maybeSingle();
  if (member?.role !== "owner" && !(await isPlatformAdmin(userId))) return { error: "Vetëm pronari mund ta ndryshojë këtë." };
  if (patch.voice !== undefined && typeof patch.voice !== "boolean") return { error: "Zgjedhja për mesazhet zanore nuk është e vlefshme." };
  if (patch.escalation !== undefined && !["handoff", "notify", "off"].includes(String(patch.escalation))) return { error: "Zgjedhja për klientin e pakënaqur nuk është e vlefshme." };
  if (patch.missingKnowledge !== undefined && !missingKnowledgeModes.includes(patch.missingKnowledge as MissingKnowledge)) return { error: "Zgjedhja për pyetjet pa përgjigje nuk është e vlefshme." };
  if (patch.orders !== undefined && typeof patch.orders !== "boolean") return { error: "Zgjedhja për porositë nuk është e vlefshme." };
  if (patch.nameFromChannel !== undefined && typeof patch.nameFromChannel !== "boolean") return { error: "Zgjedhja për emrin e klientit nuk është e vlefshme." };
  if (patch.derivedAnswers !== undefined && typeof patch.derivedAnswers !== "boolean") return { error: "Zgjedhja për përgjigjet e llogaritura nuk është e vlefshme." };
  if (patch.priceNegotiation !== undefined && patch.priceNegotiation !== "fixed" && patch.priceNegotiation !== "ask_owner") return { error: "Zgjedhja për uljet e çmimit nuk është e vlefshme." };
  const current = await loadAgentBehavior(businessId);
  const next: AgentBehavior = { ...current, ...(patch.voice !== undefined ? { voice: patch.voice as boolean } : {}), ...(patch.escalation !== undefined ? { escalation: patch.escalation as Escalation } : {}),
    ...(patch.missingKnowledge !== undefined ? { missingKnowledge: patch.missingKnowledge as MissingKnowledge } : {}), ...(patch.orders !== undefined ? { orders: patch.orders as boolean } : {}),
    ...(patch.nameFromChannel !== undefined ? { nameFromChannel: patch.nameFromChannel as boolean } : {}),
    ...(patch.derivedAnswers !== undefined ? { derivedAnswers: patch.derivedAnswers as boolean } : {}),
    ...(patch.priceNegotiation !== undefined ? { priceNegotiation: patch.priceNegotiation as PriceNegotiation } : {}) };
  // Through the agent configuration change, so it is versioned with the rest.
  try { await saveConfiguration(businessId, userId, [{ type: "behavior.set", ...(patch.voice !== undefined ? { voice: next.voice } : {}), ...(patch.escalation !== undefined ? { escalation: next.escalation } : {}),
    ...(patch.missingKnowledge !== undefined ? { missingKnowledge: next.missingKnowledge } : {}), ...(patch.orders !== undefined ? { orders: next.orders } : {}),
    ...(patch.nameFromChannel !== undefined ? { nameFromChannel: next.nameFromChannel } : {}),
    ...(patch.derivedAnswers !== undefined ? { derivedAnswers: next.derivedAnswers } : {}),
    ...(patch.priceNegotiation !== undefined && next.priceNegotiation ? { priceNegotiation: next.priceNegotiation } : {}) }], "owner"); }
  catch (error) { return { error: error instanceof ConfigurationError ? error.message : "Cilësimi nuk u ruajt. Provo përsëri." }; }
  return { behavior: next };
}
