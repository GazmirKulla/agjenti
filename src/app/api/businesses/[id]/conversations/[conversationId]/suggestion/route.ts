import { NextResponse } from "next/server";
import { attributeAiUsage, meteredRoute } from "@/lib/ai/usage";
import { withAiWorkload } from "@/lib/tracking/ai-workload";
import { isTransportId, transportAccess } from "@/lib/conversations/transport-access";
import { latestValidSuggestion, suggestReply } from "@/lib/conversations/reply-suggestion";
import { withModelBudget } from "@/lib/ai/budget";
import {
  AUTO_SUGGESTION_BUDGET, autoSuggestionEnabled, autoSuggestionState, claimAutoSuggestion, recordAutoExit, type AutoRefusal,
} from "@/lib/conversations/auto-suggestion";

export const runtime = "nodejs";
export const maxDuration = 60;
type Context = { params: Promise<{ id: string; conversationId: string }> };

const refusals = {
  no_customer_message: "Klienti ende nuk ka shkruar asgjë për t'iu përgjigjur.",
} as const;

/**
 * One generation per conversation at a time (this server process): a second request while one runs, from another tab or
 * a double click, waits for the same result instead of reading the conversation with the model again.
 * Limitation: the map lives in one Node process. Today the app runs as one container (Coolify), so it covers every
 * request; with more than one instance, two requests that reach different instances would each generate. That needs a
 * shared lock (database), deliberately not added while one instance serves the app.
 */
const running = new Map<string, ReturnType<typeof suggestReply>>();
/**
 * The newest message each conversation's last finished generation answered (this process, the latest 500): an
 * automatic request that read the state just before that generation stored its suggestion sees it here.
 */
const answered = new Map<string, string>();
function suggestOnce(db: Parameters<typeof suggestReply>[0], businessId: string, conversationId: string) {
  const key = `${businessId}:${conversationId}`;
  const current = running.get(key);
  if (current) return current;
  const work = suggestReply(db, businessId, conversationId).then((result) => {
    if (result && "suggestion" in result && result.suggestion.basedOn) {
      answered.delete(key);
      answered.set(key, result.suggestion.basedOn);
      if (answered.size > 500) answered.delete(answered.keys().next().value!);
    }
    return result;
  }).finally(() => running.delete(key));
  running.set(key, work);
  return work;
}

/**
 * The composer's ghost text when the conversation opens: the latest stored suggestion, only while it still answers the
 * conversation as it is (no newer message, nothing edited, recent). No model call, nothing stored: `null` when none.
 */
export async function GET(request: Request, context: Context) {
  const { id: businessId, conversationId } = await context.params;
  if (!isTransportId(conversationId)) return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
  const access = await transportAccess(businessId, request);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const suggestion = await latestValidSuggestion(businessId, conversationId).catch(() => null);
  // `auto`: with none to show, whether the composer may ask for one by itself (auto-suggestion.ts); POST checks again.
  const auto = !suggestion && autoSuggestionEnabled(businessId)
    && (await autoSuggestionState(businessId, conversationId, null).catch(() => null))?.refusal === null;
  return NextResponse.json({ suggestion: suggestion && { ...suggestion, businessId, conversationId }, auto },
    { headers: { "Cache-Control": "private, no-store" } });
}

/**
 * One automatic request per conversation at a time (this process): a second tab asking for the same conversation
 * waits for the first one's answer, so the checks and the mark below are never raced inside one process.
 */
const autoRuns = new Map<string, Promise<Response>>();

/**
 * The composer asked by itself (`?auto=<newest message it saw>`): every rule is checked here again, the request is
 * marked before the model is asked, and the model's requests are held to the automatic suggestions' daily budget
 * (reserved before each is sent, settled to what it cost; after a refusal no further request of the run is sent).
 * A suggestion for a conversation that changed while it was prepared is kept (measured) but not returned.
 * Refusals answer 409 with a code; the composer then shows nothing.
 */
async function handleAuto(db: Parameters<typeof suggestReply>[0], businessId: string, conversationId: string, basedOn: string): Promise<Response> {
  const refuse = (code: AutoRefusal | "budget") => NextResponse.json({ error: "Nuk ka sugjerim automatik.", code }, { status: 409 });
  const state = await autoSuggestionState(businessId, conversationId, basedOn).catch(() => null);
  if (!state) return refuse("unavailable");
  if (state.refusal) return refuse(state.refusal);
  // Checked with no await between them and the mark: a generation still running (the owner's ✦) is joined; one that
  // finished while the state was read has answered this message already.
  const key = `${businessId}:${conversationId}`;
  if (answered.get(key) === basedOn) return refuse("already_attempted");
  const joined = running.get(key);
  if (joined) {
    const result = await joined.catch(() => null);
    return result && "suggestion" in result ? NextResponse.json(result.suggestion, { headers: { "Cache-Control": "private, no-store" } }) : refuse("unavailable");
  }
  if (!await claimAutoSuggestion(businessId, conversationId, basedOn)) return refuse("unavailable");
  const started = Date.now();
  try {
    // The budget's scope (guardAiRequests) starts without the route's label, so the workload is named again inside it.
    const answer = await withModelBudget({ businessId, ...AUTO_SUGGESTION_BUDGET }, async () =>
      ({ ok: true as const, result: await withAiWorkload("customer.reply_suggestion_auto", () => suggestOnce(db, businessId, conversationId)) }));
    if (!answer.ok) {
      await recordAutoExit(businessId, conversationId, basedOn, "budget_refused", Date.now() - started, answer.reason);
      return refuse("budget");
    }
    const result = answer.result;
    if (!result || "refused" in result) {
      await recordAutoExit(businessId, conversationId, basedOn, "failed", Date.now() - started, result ? result.refused : "not_found");
      return refuse("not_awaiting");
    }
    const now = await autoSuggestionState(businessId, conversationId, basedOn).catch(() => null);
    if (result.suggestion.basedOn !== basedOn || !now || now.newestId !== basedOn) {
      await recordAutoExit(businessId, conversationId, basedOn, "invalidated", Date.now() - started, now ? "conversation_changed" : "unknown");
      return refuse("stale");
    }
    await recordAutoExit(businessId, conversationId, basedOn, "generated", Date.now() - started);
    return NextResponse.json(result.suggestion, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    await recordAutoExit(businessId, conversationId, basedOn, "failed", Date.now() - started,
      error instanceof Error && /^suggestion_[a-z_]+$/.test(error.message) ? error.message : "model_failed");
    console.error("[reply-suggestion:auto]", error instanceof Error ? error.message.slice(0, 200) : "failed");
    return NextResponse.json({ error: "Sugjerimi nuk u përgatit. Shkruaj vetë ose provo përsëri." }, { status: 503 });
  }
}

/** The newest message the composer saw, when it asked by itself; null for the owner's ✦. */
const autoBasis = (request: Request) => new URL(request.url).searchParams.get("auto");

/** Read-only: the draft and next action "Sugjerim nga Agjenti" shows the owner (web Inbox and native app).
 * POST because every call reads the conversation with the model; nothing is sent, and the suggestion is kept only to measure its use. */
async function handlePOST(request: Request, context: Context) {
  const { id: businessId, conversationId } = await context.params;
  if (!isTransportId(conversationId)) return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
  const access = await transportAccess(businessId, request);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  attributeAiUsage(businessId);
  const basedOn = autoBasis(request);
  if (basedOn !== null) {
    if (!isTransportId(basedOn)) return NextResponse.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
    const key = `${businessId}:${conversationId}`;
    const run = autoRuns.get(key) ?? handleAuto(access.db, businessId, conversationId, basedOn).finally(() => autoRuns.delete(key));
    autoRuns.set(key, run);
    return (await run).clone();
  }
  try {
    const result = await suggestOnce(access.db, businessId, conversationId);
    if (!result) return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
    if ("refused" in result) return NextResponse.json({ error: refusals[result.refused], code: result.refused }, { status: 409 });
    return NextResponse.json(result.suggestion, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[reply-suggestion]", error instanceof Error ? error.message.slice(0, 200) : "failed");
    return NextResponse.json({ error: "Sugjerimi nuk u përgatit. Shkruaj vetë ose provo përsëri." }, { status: 503 });
  }
}

// An automatic request's model usage is counted apart from the owner's ✦ (workload customer.reply_suggestion_auto).
export const POST = meteredRoute((request: Request, context: Context) =>
  withAiWorkload(autoBasis(request) === null ? "customer.reply_suggestion" : "customer.reply_suggestion_auto", () => handlePOST(request, context)));
