import type { SupabaseClient } from "@supabase/supabase-js";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordSystem } from "@/lib/tracking/system-events";
import { attentionFingerprint } from "./attention";
import { readDetectors } from "./attention-detectors";
import { applyOwnerFeedback, isDetector, type AttentionItem, type Detector, type FeedbackRow } from "./attention-model";
import { actionModule, understandingPrompt, UNDERSTANDING_CONTRACT } from "./attention-understanding";
import {
  businessAllowedActions, caseState, fromRow, readCase, readingFeedbackAvailable, READING_TTL_HOURS, sourceFingerprint, sourceKind,
  type ClaimKey, type ContextScope, type UnderstandingResult,
} from "./attention-understanding-service";
import { createHash } from "node:crypto";
import { sameShownContext } from "@/lib/orchestration/business-context";

/**
 * Phase 2B: the 2A reading made by the server before the owner opens a flagged item, for the detector kinds a platform
 * admin switched on for the business (businesses.attention_auto_reading, only where 2A itself is on). It reuses the 2A
 * reader end to end (context, contract, validation, storage); what is new is only which situations are read, when, and
 * how often. Every choice is code over the detectors' structured output, never over the words of a conversation:
 * - a situation is one item at one newest message: it is read at most once (a claim per key, two attempts at most);
 * - one already read, by the owner or the server, for the same newest message is not read again;
 * - an item the owner dismissed or snoozed is not read, nor an item in the holdout's control arm (holdoutArm);
 * - urgent items first (the detector's own severity: a channel window closing), then the longest waiting;
 * - at most AUTO_DAILY_LIMIT readings per business a day, AUTO_PER_RUN per run, inside the business's own daily budget
 *   for this scope, checked before every model request.
 * Nothing is sent to anyone and nothing is executed: the reading waits on the item until the owner opens it.
 */
export const AUTO_BUDGET_SCOPE = "attention.auto";
/** 0.05 USD a day per business by default, a ceiling well above AUTO_DAILY_LIMIT readings (a 2A reading measured about 0.0005 USD in
 * the 7 Dec benchmark, on a smaller context than production); an override lives in ai_budget_overrides. */
export const AUTO_DEFAULT_DAILY_MICRO_USD = 50_000;
/** Readings per business per day (docs/audits/proactive-intelligence-phase-2-3-architecture.md §11). */
export const AUTO_DAILY_LIMIT = 5;
export const AUTO_PER_RUN = 3;
const RUN_MS = 45_000;

/**
 * The randomized holdout for the 2B pilot: half of the items, fixed by their id (the first byte of md5(id), the same as
 * attention_holdout_arm in SQL), are never read automatically, so their time to action is the comparison the measured
 * value rests on (attention_reading_value.holdout). The owner can still ask for a reading of any item ("Kupto rastin").
 */
export const holdoutArm = (sourceId: string): "control" | "treatment" =>
  createHash("md5").update(sourceId).digest()[0] < 128 ? "control" : "treatment";
const READING_MS = 35_000;

/** One flagged item that could be read: its conversation and newest message (null when it has none). */
export type Candidate = { item: AttentionItem; conversationId: string | null; flaggedOrderId: string | null; basedOn: string | null };

/**
 * Which candidates to read now, in order. `settled` holds "sourceId|basedOn" of situations already read (by anyone)
 * or claimed; `room` is what the day still allows. Pure, so the choice can be tested and benchmarked as it runs.
 */
export function selectForReading(candidates: readonly Candidate[], input: {
  kinds: readonly Detector[]; feedback: readonly FeedbackRow[]; settled: ReadonlySet<string>; room: number; now: number;
  /** The holdout's arm of an item; holdoutArm unless a test fixes it. */
  arm?: (sourceId: string) => "control" | "treatment";
}): Candidate[] {
  const arm = input.arm ?? holdoutArm;
  if (input.room <= 0) return [];
  const visible = new Set(applyOwnerFeedback(candidates.map(c => c.item), [...input.feedback], attentionFingerprint, input.now).map(item => item.id));
  return candidates
    .filter(c => isDetector(c.item.kind) && input.kinds.includes(c.item.kind) && visible.has(c.item.id))
    .filter(c => c.conversationId && c.basedOn && arm(c.item.id) === "treatment" && !input.settled.has(`${c.item.id}|${c.basedOn}`))
    .sort((a, b) => Number(b.item.severity === "urgent") - Number(a.item.severity === "urgent")
      || Date.parse(a.item.evidence?.since ?? "") - Date.parse(b.item.evidence?.since ?? ""))
    .slice(0, Math.min(input.room, AUTO_PER_RUN));
}

const promptHash = () => createHash("sha256").update(understandingPrompt()).digest("hex");
const startOfDay = (now: number) => new Date(Math.floor(now / 86_400_000) * 86_400_000).toISOString();

type Enabled = { id: string; slug: string; attention_auto_reading: string[] | null };
const PAGE = 1000;

/**
 * The order businesses are visited in this run: all of them, by id, starting one further each hour. The first business
 * of a run is always read (the run's time is untouched then), so with n businesses each one is first at least once
 * every n hourly runs: none can be left out for good by the run's time limit or by its place in the list.
 */
export function rotation<T extends { id: string }>(businesses: readonly T[], now: number): T[] {
  if (!businesses.length) return [];
  const sorted = [...businesses].sort((a, b) => a.id.localeCompare(b.id));
  const start = Math.floor(now / 3_600_000) % sorted.length;
  return [...sorted.slice(start), ...sorted.slice(0, start)];
}

/** Every business with automatic reading on, page by page; null where the setting does not exist yet (2B not migrated). */
async function enabledBusinesses(db: SupabaseClient): Promise<Enabled[] | null> {
  const all: Enabled[] = [];
  for (let from = 0; ; from += PAGE) {
    const page = await db.from("businesses").select("id,slug,attention_auto_reading")
      .eq("attention_understanding", true).neq("attention_auto_reading", "{}").order("id").range(from, from + PAGE - 1);
    // Undefined column: the 2B migration is not applied, so no business can have it on. Nothing to do, not a failure.
    if (page.error?.code === "42703") return null;
    if (page.error) throw Error("attention_auto_reading_unavailable");
    all.push(...(page.data ?? []) as Enabled[]);
    if ((page.data ?? []).length < PAGE) return all;
  }
}

/** The scheduled run: every business with automatic reading on, in rotation, until the run's time is used. */
export async function runAutomaticReadings(now = Date.now()) {
  const db = createServiceSupabase();
  const started = Date.now();
  const totals = { businesses: 0, read: 0, skipped: 0, failed: 0, deferred: 0, installed: true };
  const enabled = await enabledBusinesses(db);
  if (!enabled) return { ...totals, installed: false };
  for (const business of rotation(enabled, now)) {
    if (Date.now() - started > RUN_MS - READING_MS) { totals.deferred++; continue; }
    const kinds = (business.attention_auto_reading ?? []).filter(isDetector);
    try {
      const result = await readBusiness(db, { id: business.id, slug: business.slug, kinds }, now, started);
      totals.businesses++; totals.read += result.read; totals.skipped += result.skipped; totals.failed += result.failed;
      await recordSystem("system.attention_auto_reading", "completed", { businessId: business.id, ref: `${result.read}/${result.selected}` });
    } catch (error) {
      totals.failed++;
      await recordSystem("system.attention_auto_reading", "failed", { businessId: business.id,
        reason: error instanceof Error ? error.message.slice(0, 60) : "unknown" });
    }
  }
  return totals;
}

/**
 * What the server would read now for one business, without reading anything: the items its detectors flag (as the
 * daily monitor finds them), each with its conversation and newest message, minus what owners set aside and what was
 * already read or claimed, in order, within the day's room. Runs no model; the benchmark runs it as it is.
 */
export async function planReadings(db: SupabaseClient, business: { id: string; slug: string; kinds: Detector[] }, now: number) {
  const detected = await readDetectors(db, { businessId: business.id, userId: "", slug: business.slug, previous: [], now });
  const items = detected.runs.flatMap(run => run.result?.items ?? []).filter(item => isDetector(item.kind) && business.kinds.includes(item.kind));
  if (!items.length) return { chosen: [] as Candidate[], readToday: 0 };
  const [candidates, feedback, readToday] = await Promise.all([
    candidatesFor(db, business.id, items), feedbackFor(db, business.id, items),
    db.from("business_attention_understandings").select("id", { count: "exact", head: true }).eq("business_id", business.id)
      .is("user_id", null).gte("created_at", startOfDay(now)),
  ]);
  if (readToday.error || readToday.count === null) throw Error("daily_count_unavailable");
  const settled = await settledFor(db, business.id, candidates, now);
  return { chosen: selectForReading(candidates, { kinds: business.kinds, feedback, settled, room: AUTO_DAILY_LIMIT - readToday.count, now }), readToday: readToday.count };
}

async function readBusiness(db: SupabaseClient, business: { id: string; slug: string; kinds: Detector[] }, now: number, started: number) {
  const { chosen } = await planReadings(db, business, now);
  const result = { selected: chosen.length, read: 0, skipped: 0, failed: 0 };
  for (const candidate of chosen) {
    if (Date.now() - started > RUN_MS - READING_MS) break;
    const read = await readCase({ db, businessId: business.id, slug: business.slug, sourceId: candidate.item.id,
      conversationId: candidate.conversationId, flaggedOrderId: candidate.flaggedOrderId, origin: "automatic", userId: null,
      allowed: actions => businessAllowedActions(db, business.id, actions),
      budget: { scope: AUTO_BUDGET_SCOPE, defaultDailyMicroUsd: AUTO_DEFAULT_DAILY_MICRO_USD },
      claim: { take: key => claim(db, business.id, key), finish: (key, final) => finish(db, business.id, key, final) } });
    if ("skipped" in read) { result.skipped++; continue; }
    if (read.understanding.outcome === "failed") {
      result.failed++;
      // The day's budget is spent: nothing else is read for this business in this run.
      if (read.understanding.failure === "budget_exhausted") break;
      continue;
    }
    result.read++;
  }
  return result;
}

/** Each item's conversation and newest message: a conversation item is its conversation; an order item, its order's. */
async function candidatesFor(db: SupabaseClient, businessId: string, items: AttentionItem[]): Promise<Candidate[]> {
  const orderIds = items.filter(item => item.kind === "stalled_order").flatMap(item => item.evidence?.objectId ?? []);
  const orders = new Map<string, string | null>();
  if (orderIds.length) {
    const read = await db.from("orders").select("id,conversation_id").eq("business_id", businessId).in("id", orderIds);
    if (read.error) throw Error("orders_unavailable");
    for (const row of read.data ?? []) orders.set(row.id, row.conversation_id);
  }
  return Promise.all(items.map(async item => {
    const objectId = item.evidence?.objectId ?? null;
    const order = item.kind === "stalled_order";
    const conversationId = order ? orders.get(objectId ?? "") ?? null : objectId;
    return { item, conversationId, flaggedOrderId: order ? objectId : null, basedOn: conversationId ? await newestMessage(db, businessId, conversationId) : null };
  }));
}

/** The newest message of a conversation, as the reading's transcript orders them (what a reading is keyed by). */
export async function newestMessage(db: SupabaseClient, businessId: string, conversationId: string): Promise<string | null> {
  const read = await db.from("messages").select("id").eq("business_id", businessId).eq("conversation_id", conversationId)
    .order("created_at", { ascending: false }).order("id", { ascending: false }).limit(1).maybeSingle();
  if (read.error) throw Error("messages_unavailable");
  return read.data?.id ?? null;
}

/** The latest choice any member made on these items: one owner dismissing or snoozing it is enough not to read it. */
async function feedbackFor(db: SupabaseClient, businessId: string, items: AttentionItem[]): Promise<FeedbackRow[]> {
  const read = await db.from("latest_attention_feedback").select("source_id,state,fingerprint,snoozed_until,created_at")
    .eq("business_id", businessId).in("source_id", items.map(item => item.id));
  if (read.error) throw Error("feedback_unavailable");
  return (read.data ?? []) as FeedbackRow[];
}

/** Situations already read for their current newest message (any person, or the server) or claimed by the server. */
async function settledFor(db: SupabaseClient, businessId: string, candidates: Candidate[], now: number): Promise<Set<string>> {
  const keyed = candidates.filter(c => c.basedOn);
  if (!keyed.length) return new Set();
  const sources = keyed.map(c => c.item.id), basedOn = keyed.map(c => c.basedOn!);
  const [readings, claims] = await Promise.all([
    db.from("business_attention_understandings").select("source_id,based_on").eq("business_id", businessId)
      .in("source_id", sources).in("based_on", basedOn).neq("outcome", "failed").eq("contract", UNDERSTANDING_CONTRACT),
    db.from("business_attention_reading_claims").select("source_id,based_on,done,leased_until,attempts").eq("business_id", businessId)
      .in("source_id", sources).in("based_on", basedOn).eq("contract", UNDERSTANDING_CONTRACT).eq("prompt_hash", promptHash()),
  ]);
  if (readings.error || claims.error) throw Error("readings_unavailable");
  // A claim settles its situation while it is done, held by a run, or out of attempts; an expired first attempt is retried.
  const held = (claims.data ?? []).filter(row => row.done || Date.parse(row.leased_until) > now || row.attempts >= 2);
  return new Set([...(readings.data ?? []), ...held].map(row => `${row.source_id}|${row.based_on}`));
}

async function claim(db: SupabaseClient, businessId: string, key: ClaimKey) {
  const taken = await db.rpc("claim_attention_reading", { p_business: businessId, p_source: key.sourceId, p_fingerprint: key.fingerprint,
    p_based_on: key.basedOn, p_contract: key.contract, p_prompt_hash: key.promptHash, p_lease_seconds: 600, p_daily_limit: AUTO_DAILY_LIMIT });
  if (taken.error) throw Error("claim_unavailable");
  return taken.data === true;
}

async function finish(db: SupabaseClient, businessId: string, key: ClaimKey, final: boolean) {
  const done = await db.rpc("finish_attention_reading", { p_business: businessId, p_source: key.sourceId, p_fingerprint: key.fingerprint,
    p_based_on: key.basedOn, p_contract: key.contract, p_prompt_hash: key.promptHash, p_final: final });
  // An unfinished claim only expires: the situation is retried once after its lease, never read twice at once.
  if (done.error) await recordSystem("system.attention_auto_reading", "failed", { businessId, reason: "claim_not_finished" }).catch(() => undefined);
}

/**
 * The server's reading for an item the owner opens, when it is still current:
 * - the business still has 2A on;
 * - same item fingerprint, contract and prompt, made for the conversation's newest message, younger than
 *   READING_TTL_HOURS;
 * - the conversation side it rested on is unchanged (orders and their states, bookings, the contact, what the process
 *   collected, open questions, the steps the business offers, the agent's state, the model);
 * - the business context it was shown is unchanged (instructions, policy, process, profile, and each catalog or
 *   knowledge record it was given, with its live value), checked without a model (shownContextVersion);
 * - its recommended step is in a module this viewer may open.
 * `{ stale: true }` when a reading exists for this message but something it rested on changed: it is not shown, and
 * the owner can ask for a new one. `viewer` is the owner's client (module rights); the facts are read as the reading
 * read them, through the service client, after the caller authorized the item for this owner.
 */
export async function readyReading(viewer: SupabaseClient, businessId: string, sourceId: string, conversationId: string | null): Promise<UnderstandingResult | { stale: true } | null> {
  if (!conversationId) return null;
  const service = createServiceSupabase();
  const [switched, basedOn] = await Promise.all([
    service.from("businesses").select("attention_understanding,slug").eq("id", businessId).maybeSingle(),
    newestMessage(viewer, businessId, conversationId),
  ]);
  if (switched.error || switched.data?.attention_understanding !== true || !basedOn) return null;
  const found = await service.from("business_attention_understandings")
    .select("id,outcome,action_id,action_label,action_href,reason,evidence,need,missing,basis,based_on,created_at,context_scope")
    .eq("business_id", businessId).is("user_id", null).eq("source_id", sourceId).eq("fingerprint", sourceFingerprint(sourceId))
    .eq("based_on", basedOn).eq("contract", UNDERSTANDING_CONTRACT).eq("prompt_hash", promptHash()).neq("outcome", "failed")
    .gte("created_at", new Date(Date.now() - READING_TTL_HOURS * 3_600_000).toISOString())
    .order("created_at", { ascending: false }).limit(1).maybeSingle();
  if (found.error || !found.data) return null;
  const understanding = fromRow(found.data as Parameters<typeof fromRow>[0]);
  if (!understanding) return null;
  if (understanding.outcome === "action_recommended") {
    const needed = actionModule(understanding.action.id);
    const allowed = needed ? await viewer.rpc("current_user_module_allowed", { p_business: businessId, p_module: needed }) : null;
    if (!allowed || allowed.error || allowed.data !== true) return null;
  }
  const scope = found.data.context_scope as ContextScope | null;
  const flaggedOrderId = sourceKind(sourceId) === "stalled_order" ? sourceId.slice(sourceId.indexOf(":") + 1) : null;
  const now = await caseState({ db: service, businessId, slug: switched.data.slug, conversationId, kind: sourceKind(sourceId), flaggedOrderId,
    allowed: actions => businessAllowedActions(service, businessId, actions) });
  // A reading whose facts cannot be read again is not shown as current.
  if (!now || !scope || scope.conversation !== now.conversationHash || !sameShownContext(scope, now.sources, now.liveFacts)) return { stale: true };
  return { id: found.data.id, understanding, basedOn, reused: true, createdAt: found.data.created_at, origin: "automatic" };
}

/** readyReading in the shape the attention detail returns (AttentionDetail.analysis). */
export const readyAnalysis = async (viewer: SupabaseClient, businessId: string, sourceId: string, conversationId: string | null) => {
  const ready = await readyReading(viewer, businessId, sourceId, conversationId);
  if (!ready) return null;
  if ("stale" in ready) return { stale: true as const };
  return { id: ready.id, understanding: ready.understanding, reused: true, createdAt: ready.createdAt, origin: "automatic" as const, feedback: await readingFeedbackAvailable() };
};
