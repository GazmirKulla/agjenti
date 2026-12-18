import { NextResponse } from "next/server";
import { attributeAiUsage, meteredRoute } from "@/lib/ai/usage";
import { withAiWorkload } from "@/lib/tracking/ai-workload";
import { isTransportId, transportAccess } from "@/lib/conversations/transport-access";
import { latestValidSuggestion, suggestReply } from "@/lib/conversations/reply-suggestion";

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
function suggestOnce(db: Parameters<typeof suggestReply>[0], businessId: string, conversationId: string) {
  const key = `${businessId}:${conversationId}`;
  const current = running.get(key);
  if (current) return current;
  const work = suggestReply(db, businessId, conversationId).finally(() => running.delete(key));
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
  return NextResponse.json({ suggestion: suggestion && { ...suggestion, businessId, conversationId } }, { headers: { "Cache-Control": "private, no-store" } });
}

/** Read-only: the draft and next action "Sugjerim nga Agjenti" shows the owner (web Inbox and native app).
 * POST because every call reads the conversation with the model; nothing is sent, and the suggestion is kept only to measure its use. */
async function handlePOST(request: Request, context: Context) {
  const { id: businessId, conversationId } = await context.params;
  if (!isTransportId(conversationId)) return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
  const access = await transportAccess(businessId, request);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  attributeAiUsage(businessId);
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

export const POST = meteredRoute((request: Request, context: Context) => withAiWorkload("customer.reply_suggestion", () => handlePOST(request, context)));
