import { redirect } from "next/navigation";
import { BehaviorCommunication } from "@/components/agents/behavior-communication";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";

export default async function AgentsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  return <BehaviorCommunication slug={slug} business={access.business} userId={user.id} />;
}
