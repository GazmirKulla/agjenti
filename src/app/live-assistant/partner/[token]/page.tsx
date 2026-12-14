import type { Metadata } from "next";
import { LivePartner } from "@/components/live-assistant/partner";

export const metadata: Metadata = { title: "Asistenti i drejtpërdrejtë · Agjenti.app", robots: { index: false, follow: false }, referrer: "no-referrer" };

/** Opened from the main device's link, without an account: the token in the address is the only permission. */
export default async function LivePartnerPage({ params }: { params: Promise<{ token: string }> }) {
  return <LivePartner token={(await params).token} />;
}
