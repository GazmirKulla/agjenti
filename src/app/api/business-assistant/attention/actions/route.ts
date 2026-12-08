import { permittedWrite } from "@/lib/auth/request";
import { BriefingError } from "@/lib/business-assistant/briefing";
import { ActionError, decideAction, loadActions, proposeAction } from "@/lib/business-assistant/proactive-actions-service";
import { resumeContinuations } from "@/lib/business-assistant/action-continuations-service";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const HASH = /^[0-9a-f]{64}$/;

/** The business's proposed actions (Phase 4) on Aktiviteti; `enabled: false` while the business has it off. */
export async function GET(request: Request) {
  try {
    return Response.json(await loadActions(new URL(request.url).searchParams.get("slug") ?? "", request), { headers });
  } catch (error) {
    return Response.json({ error: "Veprimet nuk u lexuan." }, { status: error instanceof BriefingError ? error.status : 503, headers });
  }
}

/**
 * The owner's requests: prepare an action from a finding or a reading ({ op: "propose", source: { kind, id } }), or
 * decide on a proposal ({ op: "approve" | "reject", id, previewHash: the preview the owner saw }), or resume the
 * recommendations that waited on an answered question ({ op: "resume" }). Formats only here;
 * access, the switch, states and execution are the service's.
 */
export async function POST(request: Request) {
  if (!permittedWrite(request)) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const slug = typeof body?.slug === "string" ? body.slug : "";
  try {
    if (body?.op === "propose") {
      const source = body.source as { kind?: unknown; id?: unknown } | undefined;
      if (!slug || (source?.kind !== "finding" && source?.kind !== "reading") || typeof source.id !== "string" || !UUID.test(source.id))
        return Response.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
      return Response.json(await proposeAction(slug, { kind: source.kind, id: source.id }, request), { headers });
    }
    // Phase 6: recommendations whose question the owner answered as knowledge are prepared again, in this request.
    if (body?.op === "resume") {
      if (!slug) return Response.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
      return Response.json(await resumeContinuations(slug, request), { headers });
    }
    if (body?.op === "approve" || body?.op === "reject") {
      if (!slug || typeof body.id !== "string" || !UUID.test(body.id) || typeof body.previewHash !== "string" || !HASH.test(body.previewHash))
        return Response.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
      return Response.json(await decideAction(slug, body.id, body.op, body.previewHash, request), { headers });
    }
    return Response.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
  } catch (error) {
    if (error instanceof ActionError) return Response.json({ error: messages[error.code] ?? "Veprimi nuk u krye.", code: error.code }, { status: error.status, headers });
    return Response.json({ error: "Veprimi nuk u krye." }, { status: error instanceof BriefingError ? error.status : 503, headers });
  }
}

const messages: Record<string, string> = {
  disabled: "Përgatitja e veprimeve nuk është e ndezur për këtë biznes.",
  source_not_found: "Ky rekomandim nuk gjendet më.",
  not_a_recommendation: "Ky lexim nuk rekomandon një veprim.",
  already_open: "Për këtë rekomandim ka tashmë një propozim të hapur.",
  not_open: "Ky propozim nuk pret më vendim, ose ndryshoi që kur e pe. Rifresko faqen.",
};
