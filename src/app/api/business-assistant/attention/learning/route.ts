import { permittedWrite } from "@/lib/auth/request";
import { BriefingError } from "@/lib/business-assistant/briefing";
import { decideLearningNote, loadLearning } from "@/lib/business-assistant/learning-service";
import { ActionError, ownerAccess } from "@/lib/business-assistant/proactive-actions-service";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Phase 6 on Aktiviteti: what the business's history shows, the memory check and the weekly notes; `enabled: false` while off. */
export async function GET(request: Request) {
  try {
    const access = await ownerAccess(new URL(request.url).searchParams.get("slug") ?? "", request);
    return Response.json(await loadLearning(access), { headers });
  } catch (error) {
    return Response.json({ error: "Mësimet nuk u lexuan." }, { status: error instanceof BriefingError ? error.status : 503, headers });
  }
}

/** The owner's decision on one note ({ op: "accept" | "dismiss", id }). Formats only here; the rest is the service's. */
export async function POST(request: Request) {
  if (!permittedWrite(request)) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const slug = typeof body?.slug === "string" ? body.slug : "";
  if (!slug || (body?.op !== "accept" && body?.op !== "dismiss") || typeof body.id !== "string" || !UUID.test(body.id))
    return Response.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
  try {
    const access = await ownerAccess(slug, request);
    return Response.json(await decideLearningNote(access, body.id, body.op), { headers });
  } catch (error) {
    if (error instanceof ActionError) return Response.json({ error: messages[error.code] ?? "Veprimi nuk u krye.", code: error.code }, { status: error.status, headers });
    return Response.json({ error: "Veprimi nuk u krye." }, { status: error instanceof BriefingError ? error.status : 503, headers });
  }
}

const messages: Record<string, string> = {
  disabled: "Mësimet nuk janë të ndezura për këtë biznes.",
  proposals_disabled: "Përgatitja e veprimeve nuk është e ndezur për këtë biznes.",
  note_not_found: "Ky shënim nuk gjendet më.",
  not_open: "Ky shënim nuk pret më vendim. Rifresko faqen.",
  not_a_change: "Ky shënim nuk propozon një ndryshim.",
  already_open: "Për këtë shënim ka tashmë një propozim të hapur.",
};
