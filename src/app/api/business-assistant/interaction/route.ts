import { getRequestUser, permittedWrite, bearerToken } from "@/lib/auth/request";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { interactionsOn } from "@/lib/business-assistant/interaction-descriptor";
import { checkInteractionView, InteractionView } from "@/lib/business-assistant/interaction-view";
import { newReaderTurn, runReader, trackQuietly } from "@/lib/business-assistant/readers";

export const runtime = "nodejs";

/**
 * Phase 3, read only: a control in a stored reply reads its analytics dataset again with another period, comparison or
 * ranking limit. The query is the server's own (signed for this business when the reply was stored); the browser sends
 * only which of the allowed changes it wants. Every read rechecks the session, membership, modules and the switches,
 * and goes through the analytics reader and its contract as the Assistant's own reads do. No model is called; nothing
 * is written, and the stored reply is not changed.
 */
/** The reader's outcomes this route records as its own exits (tracking/capabilities.ts). */
const READ_POINTS: readonly string[] = ["read", "empty", "switched_off", "module_off", "not_found", "unavailable", "not_recorded"];
const json = (value: unknown, status = 200) => Response.json(value, { status, headers: { "Cache-Control": "no-store" } });

export async function POST(request: Request) {
  if (!permittedWrite(request)) return json({ error: "Kërkesë e palejuar." }, 403);
  if (!interactionsOn()) return json({ error: "Ky veprim nuk është aktiv." }, 404);
  const slug = new URL(request.url).searchParams.get("slug") ?? "";
  const user = await getRequestUser(request);
  if (!user) return json({ error: "Hyr përsëri në llogari." }, 401);
  const membership = await requireBusinessAccess(user.id, slug);
  if (!membership) return json({ error: "Nuk ke qasje në këtë biznes." }, 403);
  const businessId = membership.business.id;
  const track = (point: string, reason?: string) => void trackQuietly([{ businessId, capability: "assistant.interaction", point, mode: "live", ...(reason ? { reason } : {}) }]);

  const parsed = InteractionView.safeParse(await request.json().catch(() => null));
  if (!parsed.success) { track("invalid", "body"); return json({ error: "Kërkesa nuk është e vlefshme." }, 400); }
  // Signature for this business and dataset, the surfaces switch, the fixed changes and the analytics contract: the
  // same checks the next Assistant message applies to a changed view (interaction-view.ts).
  const checked = await checkInteractionView(businessId, parsed.data);
  if (!checked.ok) {
    track(checked.point, checked.reason);
    return checked.point === "denied" ? json({ error: "Kjo pamje nuk mund të ndryshohet." }, 403)
      : checked.point === "off" ? json({ error: "Ky veprim nuk është aktiv." }, 404) : json({ error: "Ky ndryshim nuk mbështetet për këtë të dhënë." }, 400);
  }

  const profile = await loadDashboardProfile(businessId);
  const access = { accessToken: bearerToken(request), userId: user.id, businessId, modules: profile.enabledModules,
    catalogSource: membership.business.catalog_source, session: { slug, request } };
  const turn = newReaderTurn();
  const read = await runReader(access, "analytics", checked.args, turn);
  track(READ_POINTS.includes(read.status) ? read.status : "unavailable", read.reason?.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80));
  return json({ status: read.status, complete: read.complete, ...(read.reason ? { reason: read.reason } : {}), datasets: Object.values(turn.datasets) });
}
