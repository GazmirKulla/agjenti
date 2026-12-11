import { z } from "zod";
import { getRequestUser, permittedWrite, bearerToken } from "@/lib/auth/request";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { createServiceSupabase } from "@/lib/supabase/service";
import { interactionsOn, verifyQuery } from "@/lib/business-assistant/interaction-descriptor";
import { applyQueryChange, QueryChange } from "@/lib/business-assistant/interaction-change";
import { newReaderTurn, readerArgs, runReader, trackQuietly } from "@/lib/business-assistant/readers";
import { surfacesEnabled } from "@/lib/business-assistant/report-surface";
import { QueryDescriptor } from "@/lib/presentation/protocol";

export const runtime = "nodejs";

/**
 * Phase 3, read only: a control in a stored reply reads its analytics dataset again with another period, comparison or
 * ranking limit. The query is the server's own (signed for this business when the reply was stored); the browser sends
 * only which of the allowed changes it wants. Every read rechecks the session, membership, modules and the switches,
 * and goes through the analytics reader and its contract as the Assistant's own reads do. No model is called; nothing
 * is written, and the stored reply is not changed.
 */
const Body = z.strictObject({ dataset: z.string().regex(/^[a-z][a-z0-9_]{0,47}$/), query: QueryDescriptor, change: QueryChange });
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

  const parsed = Body.safeParse(await request.json().catch(() => null));
  if (!parsed.success) { track("invalid", "body"); return json({ error: "Kërkesa nuk është e vlefshme." }, 400); }
  const { dataset, query, change } = parsed.data;
  // The query must be one this server stored for this business and dataset; a copied or edited one is refused.
  if (!verifyQuery(businessId, dataset, query)) { track("denied", "signature"); return json({ error: "Kjo pamje nuk mund të ndryshohet." }, 403); }
  if (!await surfacesEnabled(createServiceSupabase(), businessId)) { track("off", "assistant_surfaces"); return json({ error: "Ky veprim nuk është aktiv." }, 404); }

  const args = applyQueryChange(query.args, change);
  const checked = readerArgs("analytics", Object.fromEntries(Object.entries({ kind: "analytics", ...args }).map(([k, v]) => [k, String(v)])));
  if (!checked.ok) { track("invalid", `contract:${checked.field}`); return json({ error: "Ky ndryshim nuk mbështetet për këtë të dhënë." }, 400); }

  const profile = await loadDashboardProfile(businessId);
  const access = { accessToken: bearerToken(request), userId: user.id, businessId, modules: profile.enabledModules,
    catalogSource: membership.business.catalog_source, session: { slug, request } };
  const turn = newReaderTurn();
  const read = await runReader(access, "analytics", checked.args, turn);
  track(READ_POINTS.includes(read.status) ? read.status : "unavailable", read.reason?.replace(/[^A-Za-z0-9_.:-]/g, "_").slice(0, 80));
  return json({ status: read.status, complete: read.complete, ...(read.reason ? { reason: read.reason } : {}), datasets: Object.values(turn.datasets) });
}
