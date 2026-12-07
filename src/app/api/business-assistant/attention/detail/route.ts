import { readyAnalysis } from "@/lib/business-assistant/attention-auto-reading";
import { loadAttentionDetail } from "@/lib/business-assistant/attention-subjects";
import { BriefingError } from "@/lib/business-assistant/briefing";
export const runtime = "nodejs";

/** Read-only: the latest messages of the conversation an attention item is about, when the owner opens it, and the
 * Agent's own reading of it when one was made automatically and is still current. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    return Response.json(await loadAttentionDetail(params.get("slug") ?? "", params.get("item") ?? "", request, readyAnalysis),
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: "Mesazhet nuk u ngarkuan." },
      { status: error instanceof BriefingError ? error.status : 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
