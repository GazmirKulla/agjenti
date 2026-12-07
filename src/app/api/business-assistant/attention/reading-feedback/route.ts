import { permittedWrite } from "@/lib/auth/request";
import { BriefingError } from "@/lib/business-assistant/briefing";
import { authorizeAttentionSource } from "@/lib/business-assistant/attention-subjects";
import { READING_CHOICES, recordReadingFeedback, type ReadingChoice } from "@/lib/business-assistant/attention-understanding-service";
export const runtime = "nodejs";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The owner's feedback on a reading of an attention item: followed its step, useful, not useful, or incorrect. */
export async function POST(request: Request) {
  const headers = { "Cache-Control": "private, no-store" };
  if (!permittedWrite(request)) return Response.json({ error: "Nuk ke leje." }, { status: 403, headers });
  const body = await request.json().catch(() => null);
  const slug = typeof body?.slug === "string" ? body.slug : "", item = typeof body?.item === "string" ? body.item : "";
  const reading = typeof body?.reading === "string" ? body.reading : "", choice = body?.choice as ReadingChoice;
  if (!slug || !item || item.length > 200 || !UUID.test(reading) || !READING_CHOICES.includes(choice))
    return Response.json({ error: "Kërkesë e pavlefshme." }, { status: 400, headers });
  try {
    await recordReadingFeedback(await authorizeAttentionSource(slug, item, request), item, reading, choice);
    return Response.json({ ok: true }, { headers });
  } catch (error) {
    const status = error instanceof BriefingError ? error.status : 503;
    return Response.json({ error: "Vlerësimi nuk u ruajt." }, { status, headers });
  }
}
