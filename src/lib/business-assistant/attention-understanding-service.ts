import { createHash } from "node:crypto";
import { structured } from "@/lib/ai/model";
import { prompt } from "@/lib/ai/prompts/files";
import { withModelBudget } from "@/lib/ai/budget";
import { readBusinessGrounding } from "@/lib/agents/business-grounding";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { loadConversationContext } from "@/lib/conversations/context";
import { transcript, type TranscriptRow } from "@/lib/conversations/transcript";
import { businessProcessContext } from "@/lib/discovery/business-process";
import { loadBusinessProcess } from "@/lib/discovery/load-process";
import { waitingInConversation } from "@/lib/knowledge/requests";
import { processGroundingContext } from "@/lib/orchestration/grounding-context";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { attentionFingerprint } from "./attention";
import { authorizeAttentionSource } from "./attention-subjects";
import { BriefingError } from "./briefing";
import {
  checkUnderstanding, offeredActions, readingShape, UNDERSTANDING_CONTRACT,
  type Failure, type OfferedAction, type Understanding,
} from "./attention-understanding";

/**
 * "Kupto rastin": run once when the owner asks, for one attention item, only where the business has it switched on
 * (businesses.attention_understanding, off by default). The same reading is reused while the conversation, the item,
 * the contract and the prompt are unchanged; a failure is stored for measurement but never reused, and never changes
 * the attention item itself. The model call runs inside the business's daily budget and is refused when the budget
 * cannot be checked.
 */
export const PROMPT_PATH = "vemendja/kuptimi-i-rastit";
export const BUDGET_SCOPE = "attention.understand";
/** 0.20 USD a day per business by default; a business override lives in ai_budget_overrides. */
export const DEFAULT_DAILY_MICRO_USD = 200_000;
const MAX_OUTPUT_TOKENS = 700;
const TIMEOUT_MS = 30_000;
/** The catalog and process sent are cut to this, so the reserved estimate stays an upper bound. */
const MAX_BUSINESS_CHARS = 30_000;

export type UnderstandingResult = { understanding: Understanding; basedOn: string | null; reused: boolean; createdAt: string };

const KINDS = { lead: "waiting_lead", unanswered: "unanswered_customer", order: "stalled_order" } as const;
const hash = (text: string) => createHash("sha256").update(text).digest("hex");

export async function understandAttentionItem(slug: string, sourceId: string, request?: Request): Promise<UnderstandingResult> {
  const { db, userId, businessId, conversationId } = await authorizeAttentionSource(slug, sourceId, request);
  // authorizeAttentionSource accepted the id, so its prefix is one of the three detectors.
  const kind = KINDS[sourceId.split(":")[0].toLowerCase() as keyof typeof KINDS];
  const service = createServiceSupabase();
  const switched = await service.from("businesses").select("attention_understanding").eq("id", businessId).maybeSingle();
  if (switched.error) throw new BriefingError(503);
  if (switched.data?.attention_understanding !== true) throw new BriefingError(403);

  const started = Date.now();
  const instructions = prompt(PROMPT_PATH);
  const promptHash = hash(instructions);
  const fingerprint = attentionFingerprint({ kind: kind, id: sourceId, title: "", detail: "" });
  const record = (point: string, reason?: string) => recordCapabilityEvents([{ businessId, capability: "assistant.attention_understanding",
    point, ...(reason ? { reason } : {}), mode: "live", ...(conversationId ? { conversationId } : {}), durationMs: Date.now() - started }]);
  const finish = async (understanding: Understanding, basedOn: string | null): Promise<UnderstandingResult> => {
    const stored = await service.from("business_attention_understandings").insert(row(understanding, basedOn)).select("created_at").single();
    if (stored.error?.code === "23505") {
      // A concurrent request stored the same reading first: answer with that one.
      const first = await reused(service, { businessId, sourceId, fingerprint, basedOn, promptHash }, null);
      if (first) return first;
    }
    if (stored.error) throw new BriefingError(503);
    await record(understanding.outcome, understanding.outcome === "failed" ? understanding.failure : understanding.outcome === "action_recommended" ? understanding.action.id.split(":")[0] : undefined);
    return { understanding, basedOn, reused: false, createdAt: stored.data.created_at };
  };
  const row = (u: Understanding, basedOn: string | null) => ({
    business_id: businessId, user_id: userId, source_id: sourceId, fingerprint, conversation_id: conversationId, based_on: basedOn,
    contract: UNDERSTANDING_CONTRACT, prompt_hash: promptHash, outcome: u.outcome,
    action_id: u.outcome === "action_recommended" ? u.action.id : null,
    action_label: u.outcome === "action_recommended" ? u.action.label : null,
    action_href: u.outcome === "action_recommended" ? u.action.href : null,
    reason: u.outcome === "failed" ? null : u.reason,
    evidence: u.outcome === "failed" ? null : u.evidence,
    need: u.outcome === "unsupported_action" ? u.need : null,
    missing: u.outcome === "insufficient_evidence" ? u.missing : null,
    failure: u.outcome === "failed" ? u.failure : null,
  });
  const failed = (failure: Failure, basedOn: string | null = null) => finish({ outcome: "failed", failure }, basedOn);

  if (!conversationId) return failed("no_conversation");
  const messages = await db.from("messages").select("id,source,body,customer_deleted_at,created_at")
    .eq("business_id", businessId).eq("conversation_id", conversationId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(50);
  if (messages.error) throw new BriefingError(503);
  const chat = transcript(((messages.data ?? []) as TranscriptRow[]).reverse());
  if (!chat.customerMessages.length) return failed("no_customer_message", chat.basedOn);

  const [context, waiting] = await Promise.all([
    loadConversationContext(db, businessId, conversationId),
    waitingInConversation(businessId, conversationId).catch(() => null),
  ]);
  if (!context || !waiting) return failed("unavailable", chat.basedOn);
  const offered = await allowedActions(db, businessId, offeredActions({ slug, conversationId, context, openQuestions: waiting }));
  const key = { businessId, sourceId, fingerprint, basedOn: chat.basedOn, promptHash };
  // A stored reading holds while its step is still one this owner can open from the conversation as it is now.
  const previous = await reused(service, key, offered);
  if (previous) {
    await record("reused");
    return previous;
  }
  const item = { kind: kind };

  const conversationText = chat.lines.join("\n");
  const answer = await withModelBudget({
    businessId, scope: BUDGET_SCOPE, role: "assistant", maxOutputTokens: MAX_OUTPUT_TOKENS, defaultDailyMicroUsd: DEFAULT_DAILY_MICRO_USD,
    inputChars: instructions.length + conversationText.length + MAX_BUSINESS_CHARS + 4_000,
  }, async () => {
    const deadline = Date.now() + TIMEOUT_MS;
    // Inside the budget: choosing the catalog by meaning may itself ask a model.
    const [grounding, journey] = await Promise.all([
      readBusinessGrounding(db, businessId, await runtimeModules(businessId)),
      loadBusinessProcess(businessId).catch(() => ({ process: null })),
    ]);
    const sources = await processGroundingContext(grounding, chat.customerMessages.slice(-3).join("\n"), deadline - 20_000);
    const business = JSON.stringify({ products: sources.products, services: sources.services, businessProcess: businessProcessContext(journey.process) }).slice(0, MAX_BUSINESS_CHARS);
    return structured({
      role: "assistant", name: "attention_understanding", schema: readingShape, businessId, instructions,
      timeoutMs: Math.max(5_000, deadline - Date.now()), maxOutputTokens: MAX_OUTPUT_TOKENS,
      input: JSON.stringify({
        item, conversation: conversationText, business,
        thisConversation: {
          savedCustomer: context.customer.linked,
          collected: context.processes.map(p => ({ name: p.name, status: p.status, fields: p.fields, missing: p.missing })),
          orders: context.orders.map(o => ({ number: o.orderNumber, status: o.statusLabel, items: o.items, createdAt: o.createdAt })),
          bookings: context.bookings.map(b => ({ service: b.service, startsAt: b.startsAt, status: b.statusLabel })),
          openQuestions: waiting.map(q => q.question),
        },
        offeredActions: offered.map(a => ({ id: a.id, label: a.label })),
      }),
    });
  });
  if (!answer.ok) return failed(answer.reason, chat.basedOn);
  return finish(checkUnderstanding(answer.value, offered, chat.customerMessages), chat.basedOn);
}

/** Only the steps this owner may open: a module the role cannot use is not offered. */
async function allowedActions(db: Awaited<ReturnType<typeof authorizeAttentionSource>>["db"], businessId: string, actions: OfferedAction[]) {
  const modules = [...new Set(actions.map(a => a.module))];
  const allowed = new Set<string>();
  for (const name of modules) {
    const check = await db.rpc("current_user_module_allowed", { p_business: businessId, p_module: name });
    if (check.error) throw new BriefingError(503);
    if (check.data === true) allowed.add(name);
  }
  return actions.filter(a => allowed.has(a.module));
}

type StoredRow = { outcome: Understanding["outcome"]; action_id: string | null; action_label: string | null; action_href: string | null;
  reason: string | null; evidence: string | null; need: string | null; missing: string | null; based_on: string | null; created_at: string };

/** The stored reading for the same item, conversation state, contract and prompt; never a failure. */
async function reused(service: ReturnType<typeof createServiceSupabase>, key: { businessId: string; sourceId: string; fingerprint: string; basedOn: string | null; promptHash: string },
  offered: OfferedAction[] | null): Promise<UnderstandingResult | null> {
  let query = service.from("business_attention_understandings")
    .select("outcome,action_id,action_label,action_href,reason,evidence,need,missing,based_on,created_at")
    .eq("business_id", key.businessId).eq("source_id", key.sourceId).eq("fingerprint", key.fingerprint)
    .eq("contract", UNDERSTANDING_CONTRACT).eq("prompt_hash", key.promptHash).neq("outcome", "failed");
  query = key.basedOn ? query.eq("based_on", key.basedOn) : query.is("based_on", null);
  const found = await query.order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (found.error) throw new BriefingError(503);
  const stored = found.data as StoredRow | null;
  if (!stored) return null;
  const understanding = fromRow(stored);
  if (understanding?.outcome === "action_recommended" && offered) {
    const still = offered.find(a => a.id === understanding.action.id);
    if (!still) return null;
    understanding.action = still;
  }
  return understanding ? { understanding, basedOn: stored.based_on, reused: true, createdAt: stored.created_at } : null;
}

export function fromRow(row: StoredRow): Understanding | null {
  const reason = row.reason ?? "";
  switch (row.outcome) {
    case "action_recommended":
      return row.action_id && row.action_label && row.action_href && row.evidence
        ? { outcome: "action_recommended", action: { id: row.action_id, label: row.action_label, href: row.action_href, module: "" }, reason, evidence: row.evidence } : null;
    case "no_action_needed": return row.evidence ? { outcome: "no_action_needed", reason, evidence: row.evidence } : null;
    case "insufficient_evidence": return row.missing ? { outcome: "insufficient_evidence", reason, missing: row.missing, evidence: row.evidence } : null;
    case "unsupported_action": return row.need && row.evidence ? { outcome: "unsupported_action", reason, need: row.need, evidence: row.evidence } : null;
    default: return null;
  }
}
