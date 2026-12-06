import Link from "next/link";
import { PageHeading } from "@/components/dashboard/ui";
import { IntegrationActivity } from "@/components/dashboard/integration-activity";
import { requireEnabledModule } from "@/lib/dashboard/modules/permissions";
import { createServiceSupabase } from "@/lib/supabase/service";
import { OperationActivity } from "@/components/dashboard/operation-activity";
import { manualCommandActor } from "@/lib/actions/command-actor";
import { ActivityAttention } from "@/components/business-assistant/home-ask";

export default async function ActivityPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const { access, profile } = await requireEnabledModule(slug, "inbox");
  const actor = await manualCommandActor(slug);
  const { data, error } = await createServiceSupabase().from("integration_logs")
    .select("id,target,status,error,created_at").eq("business_id", access.business.id)
    .order("created_at", { ascending: false }).limit(20);
  if (error) throw new Error("Nuk u ngarkua aktiviteti i integrimit.");
  return <>
    <PageHeading title="Aktiviteti" description="Punët për t’u ndjekur, punët me asistentin dhe regjistrimet e lidhjeve me kanalet." />
    <ActivityAttention key={access.business.id} slug={access.business.slug} />
    <div className="grid gap-5 mt-5">
    <OperationActivity actor={actor} />
    <section className="panel section-pad">
      <h2>Aktiviteti i integrimit të biznesit</h2>
      <p className="muted-copy">Dërgimet e fundit drejt faqes së biznesit. Rezultatet e njëjta njëra pas tjetrës bashkohen në një rresht.</p>
      <div className="space-y-3 mt-4">{data?.length ? <IntegrationActivity logs={data} /> : <p>Ende nuk ka regjistrime integrimi. Porositë dhe rezervimet kontrollohen në hapësirat e tyre.</p>}</div>
    </section>
    </div>
    <nav className="flex flex-wrap gap-3 mt-5" aria-label="Historiku në hapësirat ekzistuese">
      <Link className="btn btn-ghost" href={`/b/${slug}/inbox`}>Bisedat →</Link>
      {profile.enabledModules.includes("agents") && <Link className="btn btn-ghost" href={`/b/${slug}/agents/memory`}>Memoria e agjentit →</Link>}
      {profile.enabledModules.includes("orders") && <Link className="btn btn-ghost" href={`/b/${slug}/orders`}>Porositë →</Link>}
      {profile.enabledModules.includes("bookings") && <Link className="btn btn-ghost" href={`/b/${slug}/bookings`}>Rezervimet →</Link>}
    </nav>
  </>;
}
