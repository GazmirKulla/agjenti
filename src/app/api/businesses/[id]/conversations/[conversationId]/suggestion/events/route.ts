import { NextResponse } from "next/server";
import { isTransportId, transportAccess } from "@/lib/conversations/transport-access";
import { AUTO_SUPPRESSIONS, INLINE_SUGGESTION_EVENTS, type InlineSuggestionEvent } from "@/lib/conversations/inline-suggestion";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordCapabilityEvents } from "@/lib/tracking/events";

export const runtime = "nodejs";
type Context = { params: Promise<{ id: string; conversationId: string }> };

/** Each event, as the literal the capability list declares ("displayed", "accepted", "dismissed"). */
const POINTS: Record<InlineSuggestionEvent, string> = { displayed: "displayed", accepted: "accepted", dismissed: "dismissed" };

/**
 * Measurement only: the owner saw, accepted (into the message box, never sent) or dismissed a suggestion in the composer.
 * Recorded as codes, with the suggestion's id, never its text, and only for a suggestion of this business and
 * conversation. Whether the message was then sent, as suggested or edited, comes from the messages themselves
 * (suggestion-outcomes.ts), not from here. A failure to record changes nothing for the owner.
 */
export async function POST(request: Request, context: Context) {
  const { id: businessId, conversationId } = await context.params;
  if (!isTransportId(conversationId)) return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
  const access = await transportAccess(businessId, request);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = await request.json().catch(() => null) as { suggestionId?: unknown; event?: unknown; basedOn?: unknown; reason?: unknown } | null;
  // The automatic request the composer did not send (the owner began writing, or the tab was hidden): there is no
  // suggestion, so it is tied to the newest message it was for, which must be a message of this conversation.
  if (body?.event === "auto_suppressed") {
    const reason = AUTO_SUPPRESSIONS.find(r => r === body.reason);
    if (!reason || !isTransportId(body.basedOn)) return NextResponse.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
    const message = await createServiceSupabase().from("messages").select("id").eq("id", body.basedOn)
      .eq("business_id", businessId).eq("conversation_id", conversationId).maybeSingle();
    if (message.error) return NextResponse.json({ error: "Nuk u regjistrua." }, { status: 503 });
    if (!message.data) return NextResponse.json({ error: "Mesazhi nuk u gjet." }, { status: 404 });
    await recordCapabilityEvents([{ businessId, capability: "customer.reply_suggestion_use", point: "auto_suppressed", reason, mode: "live",
      conversationId, ref: body.basedOn }]);
    return NextResponse.json({ ok: true });
  }
  const event = INLINE_SUGGESTION_EVENTS.find(e => e === body?.event);
  if (!event || !isTransportId(body?.suggestionId)) return NextResponse.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
  const found = await createServiceSupabase().from("reply_suggestions").select("id").eq("id", body.suggestionId)
    .eq("business_id", businessId).eq("conversation_id", conversationId).maybeSingle();
  if (found.error) return NextResponse.json({ error: "Nuk u regjistrua." }, { status: 503 });
  if (!found.data) return NextResponse.json({ error: "Sugjerimi nuk u gjet." }, { status: 404 });
  await recordCapabilityEvents([{ businessId, capability: "customer.reply_suggestion_use", point: POINTS[event], mode: "live",
    conversationId, ref: body.suggestionId }]);
  return NextResponse.json({ ok: true });
}
