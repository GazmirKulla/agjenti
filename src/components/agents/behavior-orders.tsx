import Link from "next/link";
import type { BusinessRow } from "@/lib/tenant/access";
import { PageHeading } from "@/components/dashboard/ui";
import { AgentSpace } from "@/components/agents/agent-space";
import { TopicTest } from "@/components/agents/topic-test";
import { AgentCapabilities } from "@/components/agents/capabilities";
import { ProductsSummary } from "@/components/agents/offer-summary";
import { ConfigurationHistory } from "@/components/agents/configuration-history";

export function BehaviorOrders({ business, userId, embedded = false }: { business: BusinessRow; userId: string; embedded?: boolean }) {
  return <>
    <PageHeading level={embedded ? 2 : 1} title={embedded ? "Porositë" : "Kur klienti porosit"} description="Çfarë bën Agjenti kur një klient do të porosisë: çfarë i ofron, si e merr porosinë, çfarë e pyet dhe si i tregon statusin. Produktet ndryshohen te editori i tyre." />
    <AgentSpace test={<TopicTest slug={business.slug} businessId={business.id} businessName={business.name} userId={userId} />}>
      <ProductsSummary slug={business.slug} businessId={business.id} />
      <AgentCapabilities slug={business.slug} businessId={business.id} sections={["orders", "orderStatus"]} />
      <p className="muted-copy topic-handoff-link">Dorëzimi, pagesa dhe korrieri, bashkë me këto cilësime: <Link className="inline-link" href={`/b/${business.slug}/orders/settings`}>Porositë → Cilësimet →</Link></p>
      {/* Handing the conversation to staff applies to every topic: it lives in one place. */}
      <p className="muted-copy topic-handoff-link">Kur Agjenti ia kalon bisedën stafit dhe çfarë i thotë klientit: <Link className="inline-link" href={`/b/${business.slug}/agents${embedded ? "/process?tab=communication" : ""}#capability-handoff`}>Si flet dhe kur thërret stafin →</Link></p>
      <ConfigurationHistory slug={business.slug} businessId={business.id} />
    </AgentSpace>
  </>;
}
