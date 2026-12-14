"use server";
import { processConversationMessage } from "@/lib/conversations/process-conversation-message";
import { formatReferences, referencesFromFixtures, REFERENCE_KINDS, type ReferenceFixture, type ReferenceKind } from "@/lib/conversations/message-references";

import { publishedBusinessWorkflow } from "@/lib/workflows/visual/business-workflow";

import { randomUUID } from "node:crypto";
import { issueTrainingReceipt } from "@/lib/agents/training/receipt";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { createServiceSupabase } from "@/lib/supabase/service";

import { readTestSession, sealTestSession, snapshotTestSession } from "@/lib/agents/test-chat/session";
import type { TimedTraceEvent } from "@/lib/conversations/trace";
import type { WorkflowStepDef } from "@/lib/workflows/engine";
import { snapshotExternalActions } from "@/lib/runtime/execution-context";
import { runIsolated } from "@/lib/orchestration/isolated-run";
import { redactDebug, workflowFields, type LabBusiness, type LabSetup, type LabResult } from "./model";

async function adminId() {
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) throw new Error("Admin access required.");
  return user.id;
}
const validId = (id: unknown): id is string => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id);

export async function searchLabBusinesses(query: string): Promise<{ businesses: LabBusiness[]; error?: string }> {
  try {
    await adminId();
    if (typeof query !== "string" || query.length > 100) return { businesses: [], error: "Search must be under 100 characters." };
    const db = createServiceSupabase();
    const result = await db.from("businesses").select("id,name,slug")
      .ilike("name", `%${query.replace(/[\\%_]/g, "\\$&")}%`).order("name").limit(50);
    if (result.error) throw new Error();
    return { businesses: result.data ?? [] };
  } catch { return { businesses: [], error: "Unable to load businesses. Platform admin access is required." }; }
}

export async function loadLabSetup(businessId: string): Promise<{ setup: LabSetup } | { error: string }> {
  try {
    await adminId();
    if (!validId(businessId)) throw new Error();
    const db = createServiceSupabase();
    const [business, products, services, workflow, channels, onboarding] = await Promise.all([
      db.from("businesses").select("id,name,slug").eq("id", businessId).single(),
      db.from("products").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true),
      db.from("knowledge_entries").select("id", { count: "exact", head: true }).eq("business_id", businessId).eq("is_active", true).eq("intent_key", "service"),
      publishedBusinessWorkflow(businessId),
      db.from("instagram_connections").select("username,status").eq("business_id", businessId),
      db.from("business_onboarding").select("answers").eq("business_id", businessId).maybeSingle(),
    ]);
    if ([business, products, services, channels, onboarding].some((r) => r.error) || !business.data) throw new Error();
    const answers = onboarding.data?.answers;
    const type = answers?.businessType ?? answers?.businessProfile?.businessType;
    return { setup: { ...business.data, businessType: typeof type === "string" ? type : "Not configured", products: products.count ?? 0, services: services.count ?? 0, workflows: workflow ? 1 : 0, workflowName: workflow?.name ?? null, channels: channels.data ?? [] } };
  } catch { return { error: "Unable to load business setup. Check access and try again." }; }
}

/** What the owner points at in a Chat Lab turn (a story, an ad, a shared post, a product photo…): at most 4, as fixtures. */
type LabReference = { kind: ReferenceKind; text?: string | null; productId?: string | null; available?: boolean };

async function labReferences(db: ReturnType<typeof createServiceSupabase>, businessId: string, raw: unknown): Promise<ReferenceFixture[] | null> {
  if (raw === undefined || raw === null) return [];
  if (!Array.isArray(raw) || raw.length > 4) return null;
  const fixtures: ReferenceFixture[] = [];
  for (const item of raw as LabReference[]) {
    if (!item || typeof item !== "object" || !REFERENCE_KINDS.includes(item.kind)) return null;
    if (item.text != null && (typeof item.text !== "string" || item.text.length > 500)) return null;
    if (item.productId != null && !validId(item.productId)) return null;
    if (item.available !== undefined && typeof item.available !== "boolean") return null;
    fixtures.push({ kind: item.kind, text: item.text ?? null, productId: item.productId ?? null, ...(item.available !== undefined ? { available: item.available } : {}) });
  }
  // A product given by id must be this business's own.
  const ids = [...new Set(fixtures.flatMap(f => f.productId ? [f.productId] : []))];
  if (ids.length) {
    const read = await db.from("products").select("id").eq("business_id", businessId).in("id", ids);
    if (read.error || (read.data ?? []).length !== ids.length) return null;
  }
  return fixtures;
}

export async function runLabTurn(input: { businessId: string; message: string; hasPhoto?: boolean; session?: string | null; references?: LabReference[] }): Promise<LabResult> {
  const trace: TimedTraceEvent[] = [];
  let start = Date.now();
  try {
    const userId = await adminId();
    if (!input || !validId(input.businessId) || typeof input.message !== "string" || input.message.length > 2000 || (!input.message.trim() && !input.hasPhoto && !input.references?.length) || (input.hasPhoto !== undefined && typeof input.hasPhoto !== "boolean") || (input.session != null && typeof input.session !== "string")) return { error: "Invalid test message (maximum 2,000 characters)." };
    if (!process.env.TOKEN_ENCRYPTION_KEY?.trim()) return { error: "Test session encryption is not configured." };
    const db = createServiceSupabase();
    const business = await db.from("businesses").select("id").eq("id", input.businessId).single();
    if (business.error || !business.data) return { error: "Business no longer exists." };
    const fixtures = await labReferences(db, input.businessId, input.references);
    if (!fixtures) return { error: "Invalid references (at most 4; a product must belong to this business)." };
    // The same formatter the live agent uses: the turn sees exactly what a real reference would give it.
    const references = formatReferences(referencesFromFixtures(fixtures));
    let session;
    try {
      session = readTestSession(input.session ?? null, userId, input.businessId);
      if (input.session && !session.testConversationId?.startsWith("test_")) throw new Error();
    } catch { return { error: "This test session expired or is invalid. Start a new test conversation." }; }
    session.testConversationId ??= `test_${randomUUID()}`;
    const replaySession = snapshotTestSession(session);
    start = Date.now();
    // Isolated production coordinator: live catalog reads, sealed test state, no live effects.
    const result = await runIsolated(() => processConversationMessage({
      businessId: input.businessId, message: input.message.trim(), hasPhoto: input.hasPhoto === true,
      state: session.state, previousResponseId: session.previousResponseId,
      mode: "test", source: "admin_chat_lab",
      ...(references ? { attachmentContext: references.attachmentContext, referencedProductIds: references.referencedProductIds, groundingHint: references.groundingHint,
        referenceCandidates: references.candidateInThisTurn, unreadMedia: references.unread } : {}),
      onTrace: (event) => trace.push({ ...structuredClone(event), elapsedMs: Date.now() - start }),
    }));
    const externalActions = result.externalActions ?? snapshotExternalActions();
    trace.push({ stage: "tools", label: "External actions disabled", status: "skipped", elapsedMs: Date.now() - start, data: { policy: "No customer sends, database mutations, orders, bookings, payments or business webhooks. Isolated adapters report SIMULATED, UNVERIFIED, BLOCKED or UNSUPPORTED — never a real write.", externalActions } });
    trace.push({ stage: "overview", label: "Response finalized", elapsedMs: Date.now() - start, data: { response: result.reply, source: result.debug.source } });
    const workflow = [...trace].reverse().find((event) => event.stage === "workflow" && event.label === "Workflow resolved" && event.status !== "error" && event.status !== "skipped");
    const fields = workflowFields(result.nextState, (workflow?.data?.steps ?? []) as WorkflowStepDef[]);
    const warnings = [
      ...(result.debug.fallbackReason ? [`Fallback: ${result.debug.fallbackReason}`] : []),
      ...(!result.debug.agentConfigured ? ["No active business instructions; default instructions used."] : []),
      ...trace.filter((event) => event.status === "error").map((event) => event.label),
    ];
    const safe = redactDebug({ ...result, trace, fields, warnings, input: input.message.trim() }) as typeof result & { trace: TimedTraceEvent[]; fields: typeof fields; warnings: string[]; input: string };
    return { ...safe, trainingReceipt: issueTrainingReceipt(userId, input.businessId, safe.input || "[Foto e simuluar]", safe.reply), replaySession, session: sealTestSession(session, result.nextState, result.previousResponseId), testConversationId: session.testConversationId, turns: session.turns + 1, timestamp: new Date().toISOString() };
  } catch {
    if (trace.length) trace.push({ stage: "logs", label: "Execution failed; state not committed", status: "error", elapsedMs: Date.now() - start });
    return { error: "Test execution failed. Check the business configuration and try again. No real actions were performed.", ...(trace.length ? { trace: redactDebug(trace) as TimedTraceEvent[] } : {}) };
  }
}

export async function loadLabDrafts(businessId: string): Promise<{ drafts: { id: string; name: string }[]; error?: string }> {
  try {
    await adminId();
    if (!validId(businessId)) throw Error();
    const { data, error } = await createServiceSupabase().from("ai_agents")
      .select("id,name,configuration_draft,configuration_revision").eq("business_id", businessId).order("name");
    if (error) throw error;
    return { drafts: (data ?? []).filter(agent => agent.configuration_draft?.baseRevision === agent.configuration_revision)
      .map(({ id, name }) => ({ id, name })) };
  } catch { return { drafts: [], error: "Draftet nuk u ngarkuan. Provo përsëri." }; }
}
