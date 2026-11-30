import Link from "next/link";
import type { BusinessWorkflow } from "@/lib/workflows/visual/business-workflow";
import type { AutomaticCapability } from "@/lib/orchestration/automatic-process";

const automaticLabels: Record<AutomaticCapability, string> = {
  orders: "Merr porosi", orderStatus: "Tregon statusin e porosisë", bookings: "Rezervon", bookingChanges: "Tregon, anulon ose zhvendos rezervimin e klientit", handoff: "Ia kalon bisedën stafit",
};

export function ProductBusinessWorkflow({ slug, workflow, product }: {
  slug: string;
  workflow?: BusinessWorkflow | null;
  product?: { id: string; agent_orders?: boolean };
}) {
  return <div className="grid gap-3">
    {product?.agent_orders === false && <p className="muted-copy"><strong>Vetëm për informim.</strong> Agjenti e prezanton këtë produkt, por nuk merr porosi për të. Kur e publikon, Agjenti merr porosi.</p>}
    {workflow?.automatic ? (
      // Built by the server from the modules: the owner sees what the agent does, not a workflow to publish.
      <div className="rounded-xl border border-[var(--line)] p-4 grid gap-2">
        <span className="muted-copy">Çfarë bën Agjenti vetë</span>
        <ul className="product-checklist">
          {workflow.automatic.readiness.map(r => (
            <li key={r.capability} className={r.ready ? "is-complete" : ""}>
              <span aria-hidden>{r.ready ? "✓" : "○"}</span>
              <span>{automaticLabels[r.capability]}<small className="muted-copy"> · {r.reason}</small></span>
            </li>
          ))}
        </ul>
        <p className="muted-copy">Agjenti i ndërton vetë hapat nga produktet dhe cilësimet e tua. Konfirmon me klientin para çdo porosie ose rezervimi.</p>
        <Link href={`/b/${slug}/agents/process`}>Shiko çfarë bën Agjenti →</Link>
      </div>
    ) : (
      // The owner's own process decides; it stays reachable under the agent's advanced settings.
      <div className="rounded-xl border border-[var(--line)] p-4 grid gap-2">
        <span className="muted-copy">Çfarë bën Agjenti</span>
        {workflow ? <>
          <strong>Ndjek procesin tënd të personalizuar</strong>
          <span className="muted-copy">{workflow.name} · {workflow.status}</span>
          <p className="muted-copy">Porosinë e këtij produkti Agjenti e merr nga të dhënat e produktit, si për çdo biznes; procesi yt mbulon pjesën tjetër (ndihmë, rezervime).</p>
          <Link href={`/b/${slug}/workflows`}>Shiko procesin →</Link>
        </> : <p className="muted-copy">Nuk u verifikua çfarë mund të bëjë Agjenti tani. Provo përsëri pas pak.</p>}
      </div>
    )}
  </div>;
}
