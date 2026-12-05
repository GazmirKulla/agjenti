import { permittedWrite } from "@/lib/auth/request";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { isDetector } from "@/lib/business-assistant/attention-model";
import { saveAttentionPilot } from "@/lib/business-assistant/attention-pilot";

export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (request.headers.has("authorization") || !permittedWrite(request)) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const input = await request.json().catch(() => null);
  if (!Array.isArray(input?.detectors) || input.detectors.length > 3 ||
    !input.detectors.every((d: unknown) => typeof d === "string" && isDetector(d)) ||
    !Number.isSafeInteger(input.revision) || input.revision < 0)
    return Response.json({ error: "Zgjedhje e pavlefshme." }, { status: 400 });
  const { id } = await context.params;
  const result = await saveAttentionPilot(id, user.id, input.detectors, input.revision);
  if (result.error) {
    const stale = result.error.message === "stale_configuration";
    return Response.json({ error: stale ? "Cilësimi ndryshoi. Rifresko faqen." : "Cilësimi nuk u ruajt." }, { status: stale ? 409 : 503 });
  }
  return Response.json({ revision: result.data });
}
