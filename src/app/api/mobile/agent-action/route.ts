import { revalidatePath } from "next/cache";
import { bearerToken, getRequestUser, permittedWrite } from "@/lib/auth/request";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { storeAgentBehavior } from "@/lib/agents/behavior";
import { storeAgentBooking } from "@/lib/calendar/agent-booking";

export const runtime = "nodejs";

/** One thing the Agent does, on or off, from its card in the app: taking orders, booking or
 *  passing an unhappy customer to staff. The same settings, checks
 *  and history as the website's switches (saveAgentBehavior, saveAgentBooking). Bearer token only. */
export async function POST(request: Request) {
  const fail = (error: string, status: number) => Response.json({ error }, { status });
  if (!bearerToken(request) || !permittedWrite(request)) return fail("Hyr përsëri në llogari.", 401);
  const user = await getRequestUser(request);
  if (!user) return fail("Hyr përsëri në llogari.", 401);
  const body = (await request.json().catch(() => null)) as { slug?: unknown; action?: unknown; enabled?: unknown } | null;
  const slug = typeof body?.slug === "string" ? body.slug : "";
  const action = body?.action, enabled = body?.enabled;
  if (!slug || (action !== "orders" && action !== "bookings" && action !== "handoff") || typeof enabled !== "boolean") return fail("Kërkesë e pavlefshme.", 400);
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) return fail("Nuk ke qasje në këtë biznes.", 403);
  const { id } = access.business;
  try {
    const { enabledModules } = await loadDashboardProfile(id);
    if (!enabledModules.includes(action === "handoff" ? "inbox" : action)) return fail("Ky modul nuk është i ndezur për biznesin.", 403);
    if (action !== "bookings") {
      const saved = await storeAgentBehavior(id, user.id, action === "orders" ? { orders: enabled } : { escalation: enabled ? "handoff" : "off" });
      if ("error" in saved) return fail(saved.error ?? "Ndryshimi nuk u ruajt.", 409);
    } else await storeAgentBooking(id, user.id, enabled, !enabled);
  } catch (error) {
    return fail(error instanceof Error ? error.message : "Ndryshimi nuk u ruajt.", 409);
  }
  revalidatePath(`/b/${access.business.slug}`, "layout");
  return Response.json({ action, enabled });
}
