import { loadAttentionDetail } from "@/lib/business-assistant/attention-subjects";
import { BriefingError } from "@/lib/business-assistant/briefing";
export const runtime = "nodejs";

/** Read-only: the latest messages of the conversation an attention item is about, when the owner opens it. */
export async function GET(request: Request) {
  const params = new URL(request.url).searchParams;
  try {
    return Response.json(await loadAttentionDetail(params.get("slug") ?? "", params.get("item") ?? "", request),
      { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    return Response.json({ error: "Mesazhet nuk u ngarkuan." },
      { status: error instanceof BriefingError ? error.status : 503, headers: { "Cache-Control": "private, no-store" } });
  }
}
