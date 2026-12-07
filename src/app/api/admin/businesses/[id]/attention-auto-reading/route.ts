import { permittedWrite } from "@/lib/auth/request";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { isDetector } from "@/lib/business-assistant/attention-model";
import { saveAttentionAutoReading } from "@/lib/business-assistant/attention-pilot";

/** Phase 2B for one business: the kinds of flagged items read automatically; only a platform admin changes them. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (request.headers.has("authorization") || !permittedWrite(request)) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const input = await request.json().catch(() => null);
  const kinds: unknown[] = Array.isArray(input?.kinds) ? input.kinds : [];
  if (!Array.isArray(input?.kinds) || kinds.length > 3 || !kinds.every(kind => typeof kind === "string" && isDetector(kind)))
    return Response.json({ error: "Zgjedhje e pavlefshme." }, { status: 400 });
  const { id } = await context.params;
  const result = await saveAttentionAutoReading(id, user.id, kinds as Parameters<typeof saveAttentionAutoReading>[2]);
  if (result.error) return Response.json({ error: "Cilësimi nuk u ruajt." }, { status: 503 });
  return Response.json({ kinds: result.data ?? [] });
}
