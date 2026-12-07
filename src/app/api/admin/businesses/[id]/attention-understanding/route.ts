import { permittedWrite } from "@/lib/auth/request";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { saveAttentionUnderstanding } from "@/lib/business-assistant/attention-pilot";

/** The per-business switch for "Kupto rastin"; only a platform admin changes it. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (request.headers.has("authorization") || !permittedWrite(request)) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const input = await request.json().catch(() => null);
  if (typeof input?.enabled !== "boolean") return Response.json({ error: "Zgjedhje e pavlefshme." }, { status: 400 });
  const { id } = await context.params;
  const result = await saveAttentionUnderstanding(id, user.id, input.enabled);
  if (result.error) return Response.json({ error: "Cilësimi nuk u ruajt." }, { status: 503 });
  return Response.json({ enabled: result.data === true });
}
