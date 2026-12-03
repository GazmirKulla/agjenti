import { agentBusinessLink, agentWorkspaceLinks } from "@/lib/dashboard/navigation/workspace";
import { getRequestUser } from "@/lib/auth/request";
import { listMembershipsWithLogos } from "@/lib/businesses/memberships";
import { loadNavigationProfile } from "@/lib/dashboard/profile/service";
import {
  moduleRegistry,
  navigationOrder,
} from "@/lib/dashboard/modules/registry";
import { dashboardLanguage, translator } from "@/lib/dashboard/language/core";
import { aiUsageSummary, loadAiUsage } from "@/lib/ai/usage-report";
import { loadBillingUsage, plans } from "@/lib/billing/service";
import { publicBusinessCategories } from "@/lib/onboarding/starter";
import { loadReadiness, readinessSummary } from "@/lib/setup/readiness";
const agentDescriptions: Record<string, string> = {
  "agent-learn": "Informacioni i biznesit, burimet dhe propozimet për përditësim",
  "agent-behavior": "Si komunikon dhe çfarë bën Agjenti",
  "agent-test": "Provo një përgjigje dhe shiko çfarë informacioni u lexua",
  workflows: "Workflow-t e publikuara të biznesit",
};
function mobileNavigation(slug: string, enabled: string[], t: (text: string) => string) {
  const base = `/b/${encodeURIComponent(slug)}`;
  const items = navigationOrder.filter(id => enabled.includes(id) && !["agents", "knowledge", "sources", "workflows"].includes(id)).map(id => ({
    id: String(id), label: t(moduleRegistry[id].label), description: t(moduleRegistry[id].description),
    path: `${base}${moduleRegistry[id].path ? `/${moduleRegistry[id].path}` : ""}`,
  }));
  const agent = agentWorkspaceLinks(enabled).map(item => ({
    id: item.id, label: t(item.label), description: t(agentDescriptions[item.id]), path: `${base}/${item.path}`, group: "agent" as const,
  }));
  return [{ id: "campaigns", label: t("Fushatat"), description: t("Oferta për kontaktet që kanë pranuar marketingun"), path: `${base}/campaigns` },
    ...items, ...(enabled.includes("agents") ? [{
      id: agentBusinessLink.id, label: t(agentBusinessLink.label), description: t("Kontaktet, adresa dhe orari që u jep Agjenti klientëve"),
      path: `${base}/${agentBusinessLink.path}`,
    }] : []), ...agent];
}
export async function GET(request: Request) {
  const headers = { "Cache-Control": "private, no-store", Vary: "X-Agjenti-Language" };
  const t = translator(dashboardLanguage(request.headers.get("x-agjenti-language")));
  try {
    const user = await getRequestUser(request);
    if (!user)
      return Response.json(
        { error: "Hyr përsëri në llogari." },
        { status: 401, headers },
      );
    const membership = await listMembershipsWithLogos(user.id);
    const businesses = await Promise.all(
      membership.businesses.map(async (business) => {
        const [profile, aiUsage, billing, readiness] = await Promise.all([
          loadNavigationProfile(business.id),
          // Tokens are a platform cost statistic: only platform administrators see them.
          membership.admin ? loadAiUsage(user.id, business.id, true) : null,
          loadBillingUsage(business.id).catch(() => null),
          loadReadiness(business),
        ]);
        return {
          ...business,
          aiUsage: aiUsage && aiUsageSummary(aiUsage),
          messagesAvailable: billing?.available,
          messagesUsed: billing ? billing.used + billing.reserved : undefined,
          messagesLimit: billing?.limit,
          sharedPlan: billing?.scope === "account",
          planName: billing ? plans[billing.plan]?.name : undefined,
          // "Gati për klientët": what is left before the agent answers customers.
          readiness: readinessSummary(readiness),
          modules: profile.enabledModules,
          navigation: mobileNavigation(business.slug, profile.navigationItems, t),
        };
      }),
    );
    return Response.json(
      {
        user: { id: user.id, email: user.email, canDeleteAccount: !membership.admin },
        businesses,
        businessCategories: publicBusinessCategories(t),
      },
      { headers },
    );
  } catch {
    return Response.json(
      { error: "Bizneset nuk u ngarkuan. Provo përsëri." },
      { status: 503, headers },
    );
  }
}
