import { Suspense } from "react";
import { redirect } from "next/navigation";
import { BehaviorCommunication } from "@/components/agents/behavior-communication";
import { BehaviorOrders } from "@/components/agents/behavior-orders";
import { BehaviorBookings } from "@/components/agents/behavior-bookings";
import { BehaviorTabs } from "@/components/agents/behavior-tabs";
import { PageHeading } from "@/components/dashboard/ui";
import { TrainingMemory } from "@/components/agents/training-memory";
import { WorkflowSettings, type WorkflowQuery } from "@/components/workflows/workflow-settings";
import { agentBehaviorTabs } from "@/lib/dashboard/navigation/behavior";
import { loadNavigationProfile } from "@/lib/dashboard/profile/service";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";

export const metadata = { title: "Sjellja | Agjenti.app" };

export default async function AgentProcessPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<WorkflowQuery>;
}) {
  const { slug } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  const { business } = access;
  const [profile, query] = await Promise.all([loadNavigationProfile(business.id), searchParams]);
  const panelProps = { business, userId: user.id, embedded: true };
  const panels = {
    communication: <BehaviorCommunication slug={slug} {...panelProps} />,
    orders: <BehaviorOrders {...panelProps} />,
    bookings: <BehaviorBookings {...panelProps} />,
    workflows: <WorkflowSettings slug={slug} businessId={business.id} query={query} embedded />,
    memory: <>
      <PageHeading level={2} title="Preferencat dhe shembujt" description="Shembuj përgjigjesh dhe mësime për procese të caktuara. Toni dhe stili për gjithë biznesin ndryshohen te Udhëzimet." />
      <TrainingMemory target={{ slug }} />
    </>,
  };
  // Preferences and examples are a tab here only; the links elsewhere still open /agents/memory.
  const behaviorTabs = [...agentBehaviorTabs(profile.navigationItems), { id: "memory" as const, path: "agents/memory", label: "Preferencat dhe shembujt", icon: "history" }];
  const tabs = behaviorTabs.map(tab => ({
    ...tab,
    panel: <Suspense fallback={<p role="status" className="muted-copy">Po ngarkohet…</p>}>{panels[tab.id]}</Suspense>,
  }));

  return <>
    <PageHeading title="Sjellja" description="Cakto si komunikon Agjenti, kur përfshin stafin dhe çfarë mund të bëjë për klientët." />
    <BehaviorTabs tabs={tabs} />
  </>;
}
