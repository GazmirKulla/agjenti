import Link from "next/link";
import { redirect } from "next/navigation";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { PageHeading } from "@/components/dashboard/ui";
import { Icon } from "@/components/dashboard/icon";
import { createServiceSupabase } from "@/lib/supabase/service";
import { sourcesState } from "@/lib/discovery/sources-step";
import { businessSources } from "@/lib/knowledge/source-refresh";
import type { PendingProposal, ProposalSource } from "@/lib/knowledge/proposal-compare";
import { AgentKnows } from "@/components/learn/agent-knows";
import { ProposalList } from "@/components/learn/proposal-review";
import { KnowledgeSources } from "@/components/dashboard/knowledge-sources";
import { ConversationReach, LinkSources } from "@/components/learn/source-cards";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { ConfigurationHistory } from "@/components/agents/configuration-history";
import { ReviewQueue } from "@/components/learn/review-queue";
import { ReorganizeReviewPanel } from "@/components/learn/reorganize-review";
import { KnowledgeQuestions } from "@/components/learn/knowledge-questions";
import { listOpenKnowledgeRequests, type OpenKnowledgeRequest } from "@/lib/knowledge/requests";
import "@/components/learn/learn.css";

export const metadata = { title: "Mëso Agjentin | Agjenti.app" };
const tabs = [
  { id: "di", label: "Çfarë di Agjenti", icon: "knowledge" },
  { id: "burimet", label: "Burimet", icon: "globe" },
  { id: "shqyrtim", label: "Për shqyrtim", icon: "check" },
] as const;
type Tab = typeof tabs[number]["id"];

/** Agjenti → Mëso Agjentin: what the agent reads, where it learns from, and what waits for the owner before it is used. */
export default async function LearnAgentPage({ params, searchParams }: { params: Promise<{ slug: string }>; searchParams: Promise<{ tab?: string; propozim?: string; njohuri?: string; shto?: string }> }) {
  const { slug } = await params;
  const { tab: rawTab, propozim, njohuri, shto } = await searchParams;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  const businessId = access.business.id;
  const state = await sourcesState(businessId).catch(() => null);
  const pendingIds = state?.review?.knowledge.map(item => item.id) ?? [];
  // Questions customers asked that the Agent did not know: they wait for the owner like the proposals do.
  const questions: OpenKnowledgeRequest[] | null = await listOpenKnowledgeRequests(businessId, 20, { candidates: true }).catch(() => null);
  const waitingCount = pendingIds.length + (questions?.length ?? 0);
  const tab: Tab = tabs.some(item => item.id === rawTab) ? rawTab as Tab : "di";
  const base = `/b/${encodeURIComponent(slug)}`;
  let proposals: PendingProposal[] = [];
  let website: string | null = null;
  if (tab === "shqyrtim" && pendingIds.length) {
    const { data, error } = await createServiceSupabase().from("knowledge_entries").select("id,title,body,updated_at,source").eq("business_id", businessId)
      .eq("is_active", false).in("id", pendingIds).order("created_at");
    website = await businessSources(businessId).then(sources => sources.website).catch(() => null);
    if (error) throw new Error("Propozimet nuk u lexuan.");
    proposals = (data ?? []).map(row => ({ id: row.id, title: row.title, body: row.body, updatedAt: row.updated_at, source: (row.source as ProposalSource | null) ?? null }));
  }
  return <>
    <PageHeading title="Mëso Agjentin" description="Shiko çfarë përdor Agjenti, jepi burime për të lexuar dhe shqyrto çfarë gjeti para se ta përdorë." />
    <nav className="learn-tabs" aria-label="Mëso Agjentin">
      {tabs.map(item => <Link key={item.id} href={`${base}/agents/learn${item.id === "di" ? "" : `?tab=${item.id}`}`} aria-current={tab === item.id ? "page" : undefined}>
        <Icon name={item.icon} size={16} />{item.label}{item.id === "shqyrtim" && waitingCount > 0 && <span className="learn-count">{waitingCount}</span>}
      </Link>)}
    </nav>
    {tab === "di" && <>
      <div className="mb-4">
        <Link className="btn btn-ghost" href={`${base}/agents/learn?tab=shqyrtim#riorganizo`}>Rishiko dhe riorganizo</Link>
      </div>
      <AgentKnows slug={slug} businessId={businessId} pending={pendingIds} open={njohuri} add={shto === "1"} />
    </>}
    {tab === "burimet" && <div className="grid gap-4">
      <ConversationReach slug={slug} businessId={businessId} />
      <KnowledgeSources slug={slug} reviewHref={`${base}/agents/learn?tab=shqyrtim`} />
      <LinkSources slug={slug} businessId={businessId} enabled={await runtimeModules(businessId).then(modules => !modules || modules.includes("catalogs")).catch(() => false)} />
    </div>}
    {tab === "shqyrtim" && <div className="grid gap-4">
      <KnowledgeQuestions slug={slug} requests={questions} />
      {!state && <p className="muted-copy" role="alert">Propozimet nuk u lexuan. Rifresko faqen.</p>}
      <ReviewQueue base={base} businessId={businessId} scans={state?.scans ?? []} knowledgeCount={state ? proposals.length : null} />
      {proposals.length > 0 && <ProposalList slug={slug} proposals={proposals} focus={propozim} sourceUrl={website} />}
      <ReorganizeReviewPanel slug={slug} />
      <ConfigurationHistory slug={slug} businessId={businessId} />
    </div>}
  </>;
}
