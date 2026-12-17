import { NextResponse } from "next/server";
import { attributeAiUsage, meteredRoute } from "@/lib/ai/usage";
import { withAiWorkload } from "@/lib/tracking/ai-workload";
import { isTransportId, transportAccess } from "@/lib/conversations/transport-access";
import { suggestReply } from "@/lib/conversations/reply-suggestion";

export const runtime = "nodejs";
export const maxDuration = 60;
type Context = { params: Promise<{ id: string; conversationId: string }> };

const refusals = {
  no_customer_message: "Klienti ende nuk ka shkruar asgjë për t'iu përgjigjur.",
} as const;

/** Read-only: the draft and next action "Sugjerim nga Agjenti" shows the owner (web Inbox and native app).
 * POST because every call reads the conversation with the model; nothing is sent, and the suggestion is kept only to measure its use. */
async function handlePOST(request: Request, context: Context) {
  const { id: businessId, conversationId } = await context.params;
  if (!isTransportId(conversationId)) return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
  const access = await transportAccess(businessId, request);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  attributeAiUsage(businessId);
  try {
    const result = await suggestReply(access.db, businessId, conversationId);
    if (!result) return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
    if ("refused" in result) return NextResponse.json({ error: refusals[result.refused], code: result.refused }, { status: 409 });
    return NextResponse.json(result.suggestion, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("[reply-suggestion]", error instanceof Error ? error.message.slice(0, 200) : "failed");
    return NextResponse.json({ error: "Sugjerimi nuk u përgatit. Shkruaj vetë ose provo përsëri." }, { status: 503 });
  }
}

export const POST = meteredRoute((request: Request, context: Context) => withAiWorkload("customer.reply_suggestion", () => handlePOST(request, context)));
