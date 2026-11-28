import { redirect } from "next/navigation";
import { BehaviorOrders } from "@/components/agents/behavior-orders";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";

export const metadata = { title: "Kur klienti porosit | Agjenti.app" };

export default async function AgentOrdersPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  return <BehaviorOrders business={access.business} userId={user.id} />;
}
