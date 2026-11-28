import Link from "next/link";
import { loadNavigationProfile } from "@/lib/dashboard/profile/service";
import { agentBehaviorLinks } from "@/lib/dashboard/navigation/workspace";
import { redirect } from "next/navigation";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { PageHeading } from "@/components/dashboard/ui";
import { AgentCapabilities } from "@/components/agents/capabilities";

export const metadata = { title: "Sjellja | Agjenti.app" };

export default async function AgentProcessPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  const profile = await loadNavigationProfile(access.business.id);
  const links = agentBehaviorLinks(profile.navigationItems);
  const base = `/b/${encodeURIComponent(slug)}`;
  return <>
    <PageHeading title="Sjellja" description="Cakto si komunikon Agjenti, kur përfshin stafin dhe çfarë mund të bëjë për klientët." />
    <nav className="mb-5 flex flex-wrap gap-2" aria-label="Cilësimet e sjelljes">
      {links.map(item => <Link key={item.id} className="btn btn-ghost" href={`${base}/${item.path}`}>{item.label}</Link>)}
    </nav>
    <AgentCapabilities slug={slug} businessId={access.business.id} sections={["orders", "orderStatus", "bookings", "bookingChanges", "handoff", "voice", "notes"]} />
  </>;
}
