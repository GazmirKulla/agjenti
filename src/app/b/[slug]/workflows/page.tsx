import { WorkflowSettings, type WorkflowQuery } from "@/components/workflows/workflow-settings";
import { redirect } from "next/navigation";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";

export default async function WorkflowsPage({ params, searchParams }: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<WorkflowQuery>;
}) {
  const { slug } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  return <WorkflowSettings slug={slug} businessId={access.business.id} query={await searchParams} />;
}
