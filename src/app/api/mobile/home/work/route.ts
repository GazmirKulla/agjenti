import { authenticatedReadClient } from "@/lib/auth/read-client";
import { requireBusinessAccess } from "@/lib/tenant/access";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { dashboardLanguage, translator } from "@/lib/dashboard/language/core";
import { loadHomeWork, type HomeOrder } from "@/lib/home/work";

export const runtime = "nodejs";

/** Kreu of the app: the lists of what is there to do (customers who wait, orders, bookings, conversations) and the
 * agent's state. Unlike the figures of /api/mobile/home these name customers, so each part also needs the person's
 * permission for its module. Reads only. */
export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store", Vary: "X-Agjenti-Language" };
  const json = (body: unknown, status = 200) => Response.json(body, { status, headers });
  const identity = await authenticatedReadClient(request);
  if (!identity) return json({ error: "Hyr përsëri në llogari." }, 401);
  const access = await requireBusinessAccess(identity.user.id, new URL(request.url).searchParams.get("slug") ?? "");
  if (!access) return json({ error: "Nuk ke qasje në këtë biznes." }, 403);
  const t = translator(dashboardLanguage(request.headers.get("x-agjenti-language")));
  try {
    const can = async (module: "inbox" | "orders" | "bookings") => {
      const { data, error } = await identity.db.rpc("current_user_module_allowed", { p_business: access.business.id, p_module: module });
      if (error) throw new Error("permission_unavailable");
      return data === true;
    };
    const [profile, inbox, orders, bookings] = await Promise.all([loadDashboardProfile(access.business.id), can("inbox"), can("orders"), can("bookings")]);
    const work = await loadHomeWork(access.business, profile, { inbox, orders, bookings });
    // Agjenti's own labels are translated; the website's, the courier's and the customers' words are not.
    const order = ({ status, problem, ...rest }: HomeOrder) => ({ ...rest, status: status.translate ? t(status.label) : status.label, problem: problem && t(problem) });
    return json({ businessId: access.business.id, ...work,
      agent: work.agent && { ...work.agent, actions: work.agent.actions.map((action) => ({ ...action, label: t(action.label), note: action.note && t(action.note) })) },
      orders: work.orders && { problems: { total: work.orders.problems.total, rows: work.orders.problems.rows.map(order) }, latest: work.orders.latest.map(order) } });
  } catch {
    return json({ error: "Kreu nuk u ngarkua. Provo përsëri." }, 503);
  }
}
