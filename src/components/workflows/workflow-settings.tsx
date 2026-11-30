import { PageHeading } from "@/components/dashboard/ui";
import Link from "next/link";
import { createServiceSupabase } from "@/lib/supabase/service";
import { VisualWorkflowEditor } from "@/components/workflows/visual-editor";
import { AutomaticAgentPanel } from "@/components/workflows/automatic-agent";
import { automaticStatus } from "@/lib/orchestration/automatic-process";
import { loadVisualWorkspace } from "@/lib/workflows/visual/store";
import { loadWorkflowReadiness } from "@/lib/workflows/readiness";
import { loadDashboardProfile } from "@/lib/dashboard/profile/service";
import { loadFlowBindingCatalog } from "@/lib/workflows/visual/binding-catalog";

export type WorkflowQuery = { flow?: string; product?: string; service?: string };

export async function WorkflowSettings({ slug, businessId, query, embedded = false }: {
  slug: string;
  businessId: string;
  query: WorkflowQuery;
  embedded?: boolean;
}) {
  const db = createServiceSupabase();
  const [visual, readiness, profile, calendar, services, bindingCatalog] = await Promise.all([
    loadVisualWorkspace(businessId),
    loadWorkflowReadiness(businessId), loadDashboardProfile(businessId),
    db.from("business_calendar_settings").select("agent_booking_enabled").eq("business_id", businessId).maybeSingle(),
    db.from("booking_services").select("id").eq("business_id", businessId).eq("is_active", true).eq("booking_enabled", true).limit(1),
    loadFlowBindingCatalog(businessId),
  ]);
  const bindingFocus = bindingCatalog.products.some(item => item.id === query.product) ? { kind: "product" as const, id: query.product! } : bindingCatalog.services.some(item => item.id === query.service) ? { kind: "service" as const, id: query.service! } : undefined;
  // Without a published workflow of the owner's, the agent runs the automatic process.
  const automatic = visual.publishedVersionId ? null : await automaticStatus(businessId);
  const bookingEnabled = profile.enabledModules.includes("bookings") && !calendar.error && !services.error && !!calendar.data?.agent_booking_enabled && !!services.data?.length;
  return (
    <>
      <PageHeading
        level={embedded ? 2 : 1}
        title={embedded ? "Proceset e avancuara" : "Workflow"}
        description="Çdo mesazh, rruga e duhur. Konteksti i klientit mbetet me bisedën."
      >
        <div className="vf-catalog-links"><Link href={`/b/${slug}/products`} className="btn btn-ghost">
          Produktet →
        </Link>
        <Link href={`/b/${slug}/services`} className="btn btn-ghost">Shërbimet →</Link></div>
      </PageHeading>
      {automatic && <AutomaticAgentPanel readiness={automatic.readiness} />}
      <VisualWorkflowEditor slug={slug} initialWorkspace={visual} bookingEnabled={bookingEnabled} readiness={readiness} bindingCatalog={bindingCatalog} initialFlowId={query.flow} bindingFocus={bindingFocus} />
      <p className="vf-help">Udhëzimet nga onboarding-u dhe çfarë bën Agjenti pa proces të personalizuar: <Link href={`/b/${slug}/agents/process`}>Çfarë bën Agjenti →</Link></p>
    </>
  );
}
