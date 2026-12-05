import { revalidatePath } from "next/cache";
import { bearerToken, getRequestUser, permittedWrite } from "@/lib/auth/request";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { setBusinessAutoReply } from "@/lib/agents/auto-reply";

export const runtime = "nodejs";

/** The app's «Aktivizo»: automatic replies on or off, with the same gate and
 *  launch as the web switch (setAutoReply). Bearer token only. */
export async function POST(request: Request) {
  if (!bearerToken(request) || !permittedWrite(request)) return Response.json({ error: "Hyr përsëri në llogari." }, { status: 401 });
  const user = await getRequestUser(request);
  if (!user) return Response.json({ error: "Hyr përsëri në llogari." }, { status: 401 });
  const body = (await request.json().catch(() => null)) as { slug?: unknown; enabled?: unknown } | null;
  const slug = typeof body?.slug === "string" ? body.slug : "";
  if (!slug || typeof body?.enabled !== "boolean") return Response.json({ error: "Kërkesë e pavlefshme." }, { status: 400 });
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) return Response.json({ error: "Nuk ke qasje në këtë biznes." }, { status: 403 });
  try {
    await setBusinessAutoReply(access.business.id, body.enabled, Boolean(access.business.auto_reply));
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : "Ndryshimi nuk u ruajt." }, { status: 409 });
  }
  revalidatePath(`/b/${access.business.slug}`, "layout");
  return Response.json({
    autoReply: body.enabled,
    message: body.enabled ? "Agjenti tani u përgjigjet klientëve vetë." : "Përgjigjet automatike u fikën. Bisedat i menaxhon ti.",
  });
}
