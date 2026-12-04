import { loadAttention, recordAttentionFeedback } from "@/lib/business-assistant/attention";
import { parseOwnerFeedback } from "@/lib/business-assistant/attention-model";
import { BriefingError } from "@/lib/business-assistant/briefing";
export const runtime = "nodejs";
export async function GET(request: Request) {
  try {
    return Response.json(await loadAttention(new URL(request.url).searchParams.get("slug") ?? "", request),
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: "Nuk u kontrolluan punët e biznesit." },
      { status: error instanceof BriefingError ? error.status : 503, headers: { "Cache-Control": "private, no-store" } });
  }
}

/** The owner's choice for one item: opened, useful, dismissed with a reason, or snoozed. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null);
  const parsed = parseOwnerFeedback(body);
  const slug = typeof body?.slug === "string" ? body.slug : "";
  if (!parsed || !slug) return Response.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
  try {
    await recordAttentionFeedback(slug, parsed.sourceId, parsed.feedback, request);
    return Response.json({ ok: true });
  } catch (error) {
    const status = error instanceof BriefingError ? error.status : 503;
    return Response.json({ error: status === 409 ? "Kjo punë nuk është më e hapur. Rifresko listën." : "Zgjedhja nuk u ruajt." }, { status });
  }
}
