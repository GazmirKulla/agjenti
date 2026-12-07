import { permittedWrite } from "@/lib/auth/request";
import { meteredRoute } from "@/lib/ai/usage";
import { BriefingError } from "@/lib/business-assistant/briefing";
import { authorizeAttentionSource } from "@/lib/business-assistant/attention-subjects";
import { readingFeedbackAvailable, understandAttentionItem } from "@/lib/business-assistant/attention-understanding-service";
export const runtime = "nodejs";
export const maxDuration = 60;

/** "Kupto rastin": the owner asks what one attention item's conversation means and what to do. Nothing is executed;
 * the reading is stored to reuse and measure. POST because it may ask the model, inside the business's daily budget. */
async function handlePOST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!permittedWrite(request)) return Response.json({ error: "Nuk ke leje." }, { status: 403, headers });
  const body = await request.json().catch(() => null);
  const slug = typeof body?.slug === "string" ? body.slug : "", item = typeof body?.item === "string" ? body.item : "";
  if (!slug || !item || item.length > 200) return Response.json({ error: "Kërkesë e pavlefshme." }, { status: 400, headers });
  try {
    const access = await authorizeAttentionSource(slug, item, request);
    const result = await understandAttentionItem(access, slug, item);
    return Response.json({ ...result, feedback: await readingFeedbackAvailable() }, { headers });
  } catch (error) {
    const status = error instanceof BriefingError ? error.status : 503;
    if (status === 503) console.error("[attention-understanding]", error instanceof Error ? error.message.slice(0, 200) : "failed");
    return Response.json({ error: "Rasti nuk u lexua. Provo përsëri." }, { status, headers });
  }
}

export const POST = meteredRoute(handlePOST);
