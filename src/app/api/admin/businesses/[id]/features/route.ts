import { permittedWrite } from "@/lib/auth/request";
import { getSessionUser, isPlatformAdmin } from "@/lib/tenant/access";
import { saveFeatureSwitch } from "@/lib/business-assistant/attention-pilot";
import { featureSwitches, isFeatureSwitch } from "@/lib/business-assistant/feature-switches";

/** The per-business feature switches (feature-switches.ts); only a platform admin changes them. */
export async function POST(request: Request, context: { params: Promise<{ id: string }> }) {
  if (request.headers.has("authorization") || !permittedWrite(request)) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const user = await getSessionUser();
  if (!user || !(await isPlatformAdmin(user.id))) return Response.json({ error: "Nuk ke leje." }, { status: 403 });
  const input = await request.json().catch(() => null);
  if (!isFeatureSwitch(input?.feature) || typeof input?.enabled !== "boolean") return Response.json({ error: "Zgjedhje e pavlefshme." }, { status: 400 });
  const { id } = await context.params;
  const result = await saveFeatureSwitch(id, user.id, input.feature, input.enabled);
  if (result.error?.message?.includes("reference_context_required")) {
    const needed = featureSwitches.reference_context.title;
    return Response.json({ error: `Ndiz fillimisht “${needed}”.` }, { status: 409 });
  }
  if (result.error) return Response.json({ error: "Cilësimi nuk u ruajt." }, { status: 503 });
  return Response.json({ feature: input.feature, enabled: result.data === true });
}
