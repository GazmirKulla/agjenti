import { createHash } from "node:crypto";
import { countCustomers, type SupporterList } from "./customer-count";
import type { SupabaseClient } from "@supabase/supabase-js";
import { withModelBudget } from "@/lib/ai/budget";
import { authenticatedReadClient } from "@/lib/auth/read-client";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { readBusinessSources, sameShownContext, shownContextVersion, type BusinessSources, type ShownContextVersion } from "@/lib/orchestration/business-context";
import { createServiceSupabase } from "@/lib/supabase/service";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { recordCapabilityEvents } from "@/lib/tracking/events";
import { recordSystem } from "@/lib/tracking/system-events";
import { rotation } from "./attention-auto-reading";
import { readMembership } from "./attention-preference";
import {
  denominators, FINDINGS_PIPELINE, FINDINGS_SETTINGS, findingsPromptHash, readWindow,
  type Aspect, type BusinessFrame, type BusinessRecord, type Finding, type FindingsRun, type KnowledgeNote, type KnownFinding, type Level, type Relation, type WindowLine,
} from "./attention-findings";
import { BriefingError } from "./briefing";
import { describeSpeakers, type Speaker } from "./attention-subjects";

/**
 * Phase 3 storage and schedule around the discovery reading (attention-findings.ts), and the owner's read of it.
 * - The weekly run: each business with attention_findings on (a platform admin's switch, off by default) is read once
 *   per ISO week, claimed in SQL under a per-business lock (claim_attention_findings_run), inside the business's own
 *   daily budget for this scope (withModelBudget, checked before every model request). The window is the 14 days before
 *   the week's Monday, widened to 30 when fewer customers wrote; panel test chats are never read.
 * - Storage: one transaction per run (finish_attention_findings_run): a finding seen again keeps its id.
 * - The owner's view: only members with the inbox module (the findings quote customers), only while the switch is on;
 *   observation status and record freshness are computed at read time, without a model.
 * Nothing is sent to anyone and nothing is executed.
 */
export const FINDINGS_BUDGET_SCOPE = "attention.findings";
/** 0.10 USD a day per business: a weekly run measured ≈ 0.02 USD on the assistant model (architecture §10). */
export const FINDINGS_DEFAULT_DAILY_MICRO_USD = 100_000;
const WINDOW_DAYS = 14, WIDE_WINDOW_DAYS = 30;
/** Lines read at most; a larger window is not read in part by recency (that would bias it), the run fails instead. */
const MAX_LINES = 6_000;
const RUN_MS = 240_000, BUSINESS_MS = 150_000;
const DAY = 86_400_000;
/** Findings older than this are no longer shown or offered for linking. */
const SHOWN_DAYS = 90;

/** The Monday (UTC) that starts the week of `now`, as a date: the run's key and its window's end. */
export function weekOf(now: number) {
  const day = new Date(Math.floor(now / DAY) * DAY);
  return new Date(day.getTime() - ((day.getUTCDay() + 6) % 7) * DAY).toISOString().slice(0, 10);
}

type Enabled = { id: string; slug: string };
async function enabledBusinesses(db: SupabaseClient): Promise<Enabled[] | null> {
  const all: Enabled[] = [];
  for (let from = 0; ; from += 1000) {
    const page = await db.from("businesses").select("id,slug").eq("attention_findings", true).order("id").range(from, from + 999);
    // Undefined column: the Phase 3 migration is not applied, so no business can have it on.
    if (page.error?.code === "42703") return null;
    if (page.error) throw Error("attention_findings_unavailable");
    all.push(...(page.data ?? []) as Enabled[]);
    if ((page.data ?? []).length < 1000) return all;
  }
}

/** The scheduled run: every business with discovery on, in rotation, one week each, until the run's time is used. */
export async function runFindings(now = Date.now()) {
  const db = createServiceSupabase();
  const started = Date.now();
  const totals = { businesses: 0, findings: 0, none: 0, unobserved: 0, failed: 0, skipped: 0, deferred: 0, installed: true };
  const enabled = await enabledBusinesses(db);
  if (!enabled) return { ...totals, installed: false };
  for (const business of rotation(enabled, now)) {
    if (Date.now() - started > RUN_MS - BUSINESS_MS) { totals.deferred++; continue; }
    try {
      const result = await runBusiness(db, business.id, now);
      if (result === "skipped") { totals.skipped++; continue; }
      totals.businesses++; totals[result.status]++;
      await recordSystem("system.attention_findings", result.status === "failed" ? "failed" : "completed",
        { businessId: business.id, reason: result.status === "failed" ? result.failure : result.status, ref: String(result.stored) });
    } catch (error) {
      totals.failed++;
      await recordSystem("system.attention_findings", "failed", { businessId: business.id, reason: error instanceof Error ? error.message.slice(0, 60) : "unknown" });
    }
  }
  return totals;
}

type Outcome = { status: "findings" | "none" | "unobserved"; stored: number } | { status: "failed"; failure: string; stored: 0 };

/** One business's week: claim, read the window, read it with the model inside the budget, store, record. */
export async function runBusiness(db: SupabaseClient, businessId: string, now: number): Promise<Outcome | "skipped"> {
  const week = weekOf(now), promptHash = findingsPromptHash();
  const claimed = await db.rpc("claim_attention_findings_run", { p_business: businessId, p_week: week, p_pipeline: FINDINGS_PIPELINE,
    p_prompt_hash: promptHash, p_lease_seconds: 900 });
  if (claimed.error) throw Error("claim_unavailable");
  const runId = claimed.data as string | null;
  if (!runId) return "skipped";
  const started = Date.now();
  const finish = async (status: Outcome["status"], summary: Record<string, unknown>, findings: unknown[] = [], failure: string | null = null) => {
    const done = await db.rpc("finish_attention_findings_run", { p_business: businessId, p_run: runId, p_status: status, p_failure: failure,
      p_summary: summary, p_findings: findings });
    if (done.error) throw Error("finish_unavailable");
    // Codes only: the outcome, why it failed, how many findings were kept. No customer text.
    await recordCapabilityEvents([{ businessId, capability: "assistant.attention_findings", point: status, mode: "live", ref: String(findings.length),
      durationMs: Date.now() - started, ...(failure ? { reason: failure } : {}) }]);
    return (status === "failed" ? { status, failure: failure ?? "unknown", stored: 0 } : { status, stored: findings.length }) as Outcome;
  };

  const to = new Date(Date.parse(week + "T00:00:00Z"));
  let window = await readLines(db, businessId, new Date(to.getTime() - WINDOW_DAYS * DAY), to);
  if (window !== "too_large" && customersIn(window.lines) < FINDINGS_SETTINGS.minCustomers)
    window = await readLines(db, businessId, new Date(to.getTime() - WIDE_WINDOW_DAYS * DAY), to);
  if (window === "too_large") return finish("failed", {}, [], "window_too_large");
  const bounds = { window_from: window.from, window_to: window.to };
  if (customersIn(window.lines) < FINDINGS_SETTINGS.minCustomers) {
    // Too little to read for patterns: no model call; recorded as unobserved, never as "nothing found".
    const window_ = denominators(window.lines);
    return finish("unobserved", { ...bounds, customers: window_.customers, conversations: window_.conversations, customer_messages: window_.customerMessages, coverage: 0, dropped: {} });
  }
  const [sources, known] = await Promise.all([
    runtimeModules(businessId).then(modules => readBusinessSources(db, businessId, { modules })).catch(() => null),
    knownFindings(db, businessId, now),
  ]);
  if (!sources) return finish("failed", bounds, [], "business_context_unavailable");
  const frame = businessFrame(sources);
  const answer = await withModelBudget({ businessId, scope: FINDINGS_BUDGET_SCOPE, defaultDailyMicroUsd: FINDINGS_DEFAULT_DAILY_MICRO_USD, ttlSeconds: 300 },
    async () => {
      const run = await readWindow({ window: { from: window.from, to: window.to }, lines: window.lines, business: frame, known });
      return run.ok ? { ok: true as const, run } : { ok: false as const, reason: run.failure, run };
    });
  if (!answer.ok) {
    const run = "run" in answer ? answer.run as FindingsRun : null;
    return finish("failed", { ...bounds, ...(run ? counts(run) : {}) }, [], answer.reason);
  }
  const run = answer.run as Extract<FindingsRun, { ok: true }>;
  if (run.status === "unobserved") return finish("unobserved", { ...bounds, ...counts(run) });
  return finish(run.status, { ...bounds, ...counts(run), context_state: run.context, knowledge_note: run.knowledgeNote }, run.findings.map(f => stored(f, sources)));
}

const customersIn = (lines: readonly WindowLine[]) => new Set(lines.filter(l => l.from === "klienti").map(l => l.customer)).size;
const counts = (run: FindingsRun) => ({ customers: run.denominators.customers, conversations: run.denominators.conversations,
  customer_messages: run.denominators.customerMessages, coverage: Math.round(run.coverage * 1000) / 1000, dropped: run.dropped });

const SPEAKER = { customer: "klienti", staff: "biznesi", agent: "agjenti" } as const;
/** The business's customer conversations with a message in the window (never panel test chats), their text lines. */
async function readLines(db: SupabaseClient, businessId: string, from: Date, to: Date): Promise<{ from: string; to: string; lines: WindowLine[] } | "too_large"> {
  const conversations = new Map<string, string>();
  for (let page = 0; ; page += 1000) {
    const read = await db.from("conversations").select("id,customer_id").eq("business_id", businessId).neq("channel", "panel")
      .gte("last_message_at", from.toISOString()).order("id").range(page, page + 999);
    if (read.error) throw Error("conversations_unavailable");
    for (const row of read.data ?? []) conversations.set(row.id, row.customer_id);
    if ((read.data ?? []).length < 1000) break;
  }
  const lines: WindowLine[] = [];
  const ids = [...conversations.keys()];
  for (let i = 0; i < ids.length; i += 100) {
    for (let page = 0; ; page += 1000) {
      const read = await db.from("messages").select("id,conversation_id,source,body,customer_deleted_at,created_at").eq("business_id", businessId)
        .in("conversation_id", ids.slice(i, i + 100)).gte("created_at", from.toISOString()).lt("created_at", to.toISOString())
        .order("created_at").order("id").range(page, page + 999);
      if (read.error) throw Error("messages_unavailable");
      for (const row of read.data ?? []) {
        if (!row.body?.trim() || row.customer_deleted_at || !(row.source in SPEAKER)) continue;
        lines.push({ ref: "", messageId: row.id, conversationId: row.conversation_id, customer: conversations.get(row.conversation_id)!, at: row.created_at,
          from: SPEAKER[row.source as keyof typeof SPEAKER], text: String(row.body).slice(0, 1000) });
      }
      if (lines.length > MAX_LINES) return "too_large";
      if ((read.data ?? []).length < 1000) break;
    }
  }
  lines.sort((a, b) => a.at.localeCompare(b.at) || a.messageId.localeCompare(b.messageId)).forEach((line, index) => { line.ref = `m${index + 1}`; });
  return { from: from.toISOString(), to: to.toISOString(), lines };
}

/** What the business has told its Agent, as the reading gets it: instructions, profile and its records with their refs. */
export function businessFrame(sources: BusinessSources): BusinessFrame {
  const { grounding } = sources;
  const complete = (read: { status: string }) => read.status === "complete" || read.status === "no_match";
  const records: BusinessRecord[] = [
    ...grounding.knowledge.records.map(k => ({ ref: `knowledge:${k.id}`, title: k.title, text: k.body ?? "" })),
    ...grounding.services.records.map(s => ({ ref: `service:${s.id}`, title: String(s.name ?? ""), text: String(s.description ?? "") })),
    ...grounding.products.records.map(p => ({ ref: `product:${p.id}`, title: String(p.name ?? ""), text: String((p as { description?: unknown }).description ?? "") })),
  ];
  return { instructions: String(sources.agent?.instructions ?? "").slice(0, 4000), profile: sources.business?.public_profile ?? null, records,
    recordsComplete: complete(grounding.knowledge) && complete(grounding.services) && complete(grounding.products),
    // Unavailable only when no kind could be read at all; a kind the business does not use reads as no_match.
    recordsAvailable: [grounding.knowledge, grounding.services, grounding.products].some(read => read.status !== "unavailable") };
}

/** Earlier findings a new observation may repeat: this business's, recent, with their customers. */
async function knownFindings(db: SupabaseClient, businessId: string, now: number): Promise<KnownFinding[]> {
  const read = await db.from("business_attention_findings").select("id,level,statement,customers").eq("business_id", businessId)
    .gte("updated_at", new Date(now - SHOWN_DAYS * DAY).toISOString()).order("updated_at", { ascending: false }).limit(30);
  if (read.error) throw Error("findings_unavailable");
  return (read.data ?? []).map(row => ({ id: row.id, level: row.level as Level, statement: row.statement, customers: row.customers as string[] }));
}

/** A finding as the run stores it; the records it rests on are versioned so the display can tell when they changed. */
function stored(finding: Finding, sources: BusinessSources) {
  const evidence = (citations: Finding["citations"]) => citations.map(c => ({ message_id: c.messageId, conversation_id: c.conversationId,
    customer_id: c.customer, at: c.at, quote: c.quote }));
  return {
    link: finding.link?.id ?? null, linked_by: finding.link?.by ?? "new", level: finding.level, statement: finding.statement, consequence: finding.consequence,
    because: finding.because, would_contradict: finding.wouldContradict, test: finding.test, recommendation: finding.recommendation,
    record_aspect: finding.records?.aspect ?? null, knowledge_relation: finding.records?.relation ?? null, knowledge_refs: finding.records?.refs ?? [],
    context_scope: finding.records?.refs.length ? shownContextVersion(sources, finding.records.refs) : null,
    evidence: evidence(finding.citations).slice(0, 40), contradicting: evidence(finding.contradicting).slice(0, 20), customers: finding.supporters,
    newest_support_at: finding.citations.map(c => c.at).sort().at(-1), verifier: finding.verifier,
  };
}

// ——— The owner's view ———

type Row = {
  id: string; level: Level; statement: string; consequence: "normal" | "safety"; because: string | null; would_contradict: string | null; test: string | null;
  recommendation: string | null; record_aspect: Aspect | null; knowledge_relation: Relation | null; knowledge_refs: string[]; context_scope: ShownContextVersion | null;
  evidence: { message_id: string; conversation_id: string; customer_id: string | null; at: string; quote: string }[]; contradicting: unknown[];
  /** Every reading's supporters; null for a supporter the window could not identify (customer-count.ts). */
  customers: (string | null)[]; times_observed: number; newest_support_at: string; verifier: { supports: number; contradicts: number; unrelated: number };
  last_run_id: string; first_run_id: string; created_at: string;
};
type Run = { id: string; status: string; window_from: string | null; window_to: string | null; customers: number | null; coverage: number | null; finished_at: string | null;
  knowledge_note: KnowledgeNote | null };
export type ObservationStatus = "observed" | "not_observed" | "unobserved";
export type OwnerFinding = {
  id: string; level: Level; statement: string; safety: boolean;
  hypothesis: { because: string | null; wouldContradict: string; test: string } | null;
  recommendation: string | null;
  records: { aspect: Aspect; relation: Relation; sources: { ref: string; kind: string; title: string }[]; changed: boolean } | null;
  /** Each quote with who wrote it, read now from the conversation (absent when it cannot be read). */
  evidence: { conversationId: string; at: string; quote: string; who?: Speaker }[];
  /** Customers cited in the latest run (customer-count.ts: exact false = at least), out of the customers who wrote in that
   * run's window; allRuns the same over every reading. */
  support: { customers: number; exact: boolean; of: number | null; contradicting: number; unrelated: number; allRuns: number; allRunsExact: boolean; timesObserved: number };
  window: { from: string | null; to: string | null; coverage: number | null };
  newestSupportAt: string; firstSeenAt: string;
  status: ObservationStatus;
  feedback: "useful" | null;
};
export type FindingsView = { enabled: false } | { enabled: true; canRate: boolean; latestRun: { status: string; finishedAt: string | null; window: { from: string | null; to: string | null }; customers: number | null;
  /** One suggestion to complete the business's information, when customers asked what it has not written down. */
  knowledgeNote: KnowledgeNote | null } | null; findings: OwnerFinding[] };

/** Where the business's findings switch is read: false when off, null when the column does not exist (not migrated). */
async function switchedOn(service: SupabaseClient, businessId: string) {
  const read = await service.from("businesses").select("attention_findings").eq("id", businessId).maybeSingle();
  if (read.error?.code === "42703") return false;
  if (read.error) throw new BriefingError(503);
  return read.data?.attention_findings === true;
}

/** The access every findings read and rating needs: signed in, this business, the inbox module (findings quote customers). */
async function ownerAccess(slug: string, request?: Request) {
  const identity = await authenticatedReadClient(request);
  if (!identity) throw new BriefingError(401);
  const access = await requireBusinessAccess(identity.user.id, slug);
  if (!access) throw new BriefingError(403);
  const allowed = await identity.db.rpc("current_user_module_allowed", { p_business: access.business.id, p_module: "inbox" });
  if (allowed.error) throw new BriefingError(503);
  if (allowed.data !== true) throw new BriefingError(403);
  return { userId: identity.user.id, businessId: access.business.id as string };
}

export const findingFingerprint = (id: string) => createHash("md5").update("finding:" + id).digest("hex");

/**
 * Who each finding's latest reading cited (its support.customers), by finding id: kept on the server for the Assistant's
 * discovery reader to count customers across findings once (customer-count.ts), never returned by the route nor sent to
 * the model. Partial when the evidence is at its stored cap (EVIDENCE_CAP): support may then name more customers.
 */
export type FindingSupporters = Map<string, SupporterList>;
const EVIDENCE_CAP = 40; // business_attention_findings.evidence: jsonb_array_length between 1 and 40
const CUSTOMERS_CAP = 500; // business_attention_findings.customers: cardinality between 1 and 500
export const findingSupporters = (evidence: readonly { customer_id?: string | null }[]): SupporterList =>
  ({ ids: evidence.map(e => e.customer_id), partial: evidence.length >= EVIDENCE_CAP });

export async function loadFindings(slug: string, request?: Request, now = Date.now(), supporters?: FindingSupporters): Promise<FindingsView> {
  const { userId, businessId } = await ownerAccess(slug, request);
  const service = createServiceSupabase();
  if (!await switchedOn(service, businessId)) return { enabled: false };
  const [runs, rows, member] = await Promise.all([
    service.from("business_attention_finding_runs").select("id,status,window_from,window_to,customers,coverage,finished_at,knowledge_note").eq("business_id", businessId)
      .neq("status", "running").order("created_at", { ascending: false }).limit(12),
    service.from("business_attention_findings").select("id,level,statement,consequence,because,would_contradict,test,recommendation,record_aspect,knowledge_relation,knowledge_refs,context_scope,evidence,contradicting,customers,times_observed,newest_support_at,verifier,last_run_id,first_run_id,created_at")
      .eq("business_id", businessId).gte("updated_at", new Date(now - SHOWN_DAYS * DAY).toISOString()).order("updated_at", { ascending: false }).limit(40),
    readMembership(businessId, userId),
  ]);
  if (runs.error || rows.error || member === null) throw new BriefingError(503);
  const findings = (rows.data ?? []) as Row[];
  const feedback = findings.length ? await service.from("latest_attention_feedback").select("source_id,state")
    .eq("business_id", businessId).in("source_id", findings.map(f => `finding:${f.id}`)) : { data: [], error: null };
  if (feedback.error) throw new BriefingError(503);
  // The latest choice of each member: one member setting a finding aside hides it for all, as with the follow-ups.
  const states = new Map<string, Set<string>>();
  for (const row of (feedback.data ?? []) as { source_id: string; state: string }[]) states.set(row.source_id, (states.get(row.source_id) ?? new Set()).add(row.state));
  const finished = (runs.data ?? []) as Run[];
  const byRun = new Map(finished.map(run => [run.id, run]));
  const visible = findings.filter(f => !states.get(`finding:${f.id}`)?.has("dismissed"));
  if (supporters) for (const f of visible) supporters.set(f.id, findingSupporters(f.evidence));
  // Record freshness needs the business's records as they are now: read once, only when a shown finding cites them.
  const titled = visible.some(f => f.knowledge_refs.length)
    ? await runtimeModules(businessId).then(modules => readBusinessSources(service, businessId, { modules })).catch(() => null) : null;
  // Who said each quote, read now: names and photos are not stored with the finding. Without them the quotes stand alone.
  const speakers = visible.length ? await describeSpeakers(service, businessId, visible.flatMap(f => f.evidence.map(e => e.conversation_id)))
    .catch(() => new Map<string, Speaker>()) : new Map<string, Speaker>();
  const latest = finished[0] ?? null;
  return {
    enabled: true, canRate: member,
    latestRun: latest ? { status: latest.status, finishedAt: latest.finished_at, window: { from: latest.window_from, to: latest.window_to }, customers: latest.customers,
      knowledgeNote: latest.knowledge_note ?? null } : null,
    findings: visible.map(row => ownerFinding(row, byRun.get(row.last_run_id) ?? null, observationStatus(row, finished), titled, states.get(`finding:${row.id}`)?.has("useful") === true, speakers))
      .sort((a, b) => Number(b.safety) - Number(a.safety) || ORDER[a.status] - ORDER[b.status] || b.newestSupportAt.localeCompare(a.newestSupportAt)),
  };
}
const ORDER: Record<ObservationStatus, number> = { observed: 0, unobserved: 1, not_observed: 2 };

/**
 * Whether the latest run that could have seen it did: observed when its last run is the latest finished one that read
 * (findings or none); unobserved when the latest run had too little data (low volume is not absence); otherwise not
 * observed in the latest adequate window. Never "resolved": that needs outcome evidence, not absence.
 */
export function observationStatus(row: Pick<Row, "last_run_id">, finished: readonly Pick<Run, "id" | "status">[]): ObservationStatus {
  const latest = finished.find(run => run.status !== "failed");
  if (!latest || latest.id === row.last_run_id) return "observed";
  if (latest.status === "unobserved") return "unobserved";
  const adequate = finished.find(run => run.status === "findings" || run.status === "none");
  return adequate?.id === row.last_run_id ? "observed" : "not_observed";
}

const KIND_OF: Record<string, string> = { knowledge: "knowledge", product: "product", service: "service" };
function ownerFinding(row: Row, run: Run | null, status: ObservationStatus, sources: BusinessSources | null, useful: boolean, speakers: Map<string, Speaker> = new Map()): OwnerFinding {
  const latest = countCustomers([findingSupporters(row.evidence)]);
  const allRuns = countCustomers([{ ids: row.customers, partial: row.customers.length >= CUSTOMERS_CAP }]);
  const titles = new Map<string, string>(sources ? [
    ...sources.grounding.knowledge.records.map(k => [`knowledge:${k.id}`, k.title] as [string, string]),
    ...sources.grounding.products.records.map(p => [`product:${p.id}`, String(p.name ?? "")] as [string, string]),
    ...sources.grounding.services.records.map(s => [`service:${s.id}`, String(s.name ?? "")] as [string, string]),
  ] : []);
  return {
    id: row.id, level: row.level, statement: row.statement, safety: row.consequence === "safety",
    hypothesis: row.level === "hypothesis" && row.would_contradict && row.test ? { because: row.because, wouldContradict: row.would_contradict, test: row.test } : null,
    recommendation: row.recommendation,
    records: row.knowledge_relation ? {
      aspect: row.record_aspect ?? "knowledge", relation: row.knowledge_relation,
      sources: row.knowledge_refs.map(ref => ({ ref, kind: KIND_OF[ref.split(":")[0]] ?? "knowledge", title: titles.get(ref) ?? "" })),
      // Changed, or not readable now: either way the relation is not shown as current.
      changed: row.knowledge_refs.length > 0 && (!sources || !sameShownContext(row.context_scope, sources)),
    } : null,
    evidence: row.evidence.map(e => { const who = speakers.get(e.conversation_id); return { conversationId: e.conversation_id, at: e.at, quote: e.quote, ...(who ? { who } : {}) }; }),
    support: { customers: latest.count, exact: latest.exact, of: run?.customers ?? null, contradicting: row.contradicting.length, unrelated: row.verifier?.unrelated ?? 0,
      allRuns: allRuns.count, allRunsExact: allRuns.exact, timesObserved: row.times_observed },
    window: { from: run?.window_from ?? null, to: run?.window_to ?? null, coverage: run?.coverage === null || run?.coverage === undefined ? null : Number(run.coverage) },
    newestSupportAt: row.newest_support_at, firstSeenAt: row.created_at, status, feedback: useful ? "useful" : null,
  };
}

export type FindingChoice = { state: "useful" } | { state: "dismissed"; reason: "incorrect" | "not_important" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export function parseFindingChoice(value: unknown): { slug: string; findingId: string; choice: FindingChoice } | null {
  if (!value || typeof value !== "object") return null;
  const body = value as Record<string, unknown>;
  if (typeof body.slug !== "string" || !body.slug || typeof body.findingId !== "string" || !UUID.test(body.findingId)) return null;
  if (body.state === "useful" && body.reason === undefined) return { slug: body.slug, findingId: body.findingId.toLowerCase(), choice: { state: "useful" } };
  if (body.state === "dismissed" && (body.reason === "incorrect" || body.reason === "not_important"))
    return { slug: body.slug, findingId: body.findingId.toLowerCase(), choice: { state: "dismissed", reason: body.reason } };
  return null;
}

/**
 * A member's judgement of one finding: useful, or set aside as incorrect or not important. Stored with the attention
 * feedback (kind "finding"), so the same members-only measurement reads it. It is usefulness, never validation: it
 * does not make a finding true or false, and it changes nothing in the business.
 */
export async function recordFindingChoice(slug: string, findingId: string, choice: FindingChoice, request?: Request) {
  const { userId, businessId } = await ownerAccess(slug, request);
  const service = createServiceSupabase();
  if (!await switchedOn(service, businessId)) throw new BriefingError(404);
  const member = await readMembership(businessId, userId);
  if (member === null) throw new BriefingError(503);
  if (!member) throw new BriefingError(403);
  const found = await service.from("business_attention_findings").select("id").eq("business_id", businessId).eq("id", findingId).maybeSingle();
  if (found.error) throw new BriefingError(503);
  if (!found.data) throw new BriefingError(404);
  const saved = await service.from("business_attention_feedback").insert({ business_id: businessId, user_id: userId, source_id: `finding:${findingId}`,
    kind: "finding", state: choice.state, reason: choice.state === "dismissed" ? choice.reason : null, fingerprint: findingFingerprint(findingId) });
  if (saved.error) throw new BriefingError(503);
}
