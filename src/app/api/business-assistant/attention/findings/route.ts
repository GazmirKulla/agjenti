import { permittedWrite } from "@/lib/auth/request";
import { loadFindings, parseFindingChoice, recordFindingChoice } from "@/lib/business-assistant/attention-findings-service";
import { BriefingError } from "@/lib/business-assistant/briefing";
export const runtime = "nodejs";
const headers = { "Cache-Control": "private, no-store" };

/** The business's discovery findings with their evidence ("Zbulimet" on Aktiviteti); `enabled: false` while it is off. */
export async function GET(request: Request) {
  try {
    return Response.json(await loadFindings(new URL(request.url).searchParams.get("slug") ?? "", request), { headers });
  } catch (error) {
    return Response.json({ error: "Zbulimet nuk u lexuan." }, { status: error instanceof BriefingError ? error.status : 503, headers });
  }
}

/** A member's judgement of one finding: useful, or set aside as incorrect or not important. Changes nothing else. */
export async function POST(request: Request) {
  if (!permittedWrite(request)) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const parsed = parseFindingChoice(await request.json().catch(() => null));
  if (!parsed) return Response.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
  try {
    await recordFindingChoice(parsed.slug, parsed.findingId, parsed.choice, request);
    return Response.json({ ok: true });
  } catch (error) {
    const status = error instanceof BriefingError ? error.status : 503;
    return Response.json({ error: status === 404 ? "Ky zbulim nuk gjendet më." : "Zgjedhja nuk u ruajt." }, { status });
  }
}
