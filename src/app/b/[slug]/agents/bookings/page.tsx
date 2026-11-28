import { redirect } from "next/navigation";
import { BehaviorBookings } from "@/components/agents/behavior-bookings";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";

export const metadata = { title: "Kur klienti rezervon | Agjenti.app" };

export default async function AgentBookingsPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  return <BehaviorBookings business={access.business} userId={user.id} />;
}
