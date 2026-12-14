import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { LiveAssistant } from "@/components/live-assistant/live-assistant";
import { mayUseLiveAssistant } from "@/lib/live-assistant/access";
import { getSessionUser } from "@/lib/tenant/access";

export const metadata: Metadata = { title: "Asistenti i drejtpërdrejtë · Agjenti.app", robots: { index: false } };

export default async function LiveAssistantPage() {
  const user = await getSessionUser();
  if (!user) redirect("/login?next=/live-assistant");
  if (!(await mayUseLiveAssistant(user.id))) redirect("/onboarding");
  return <LiveAssistant />;
}
