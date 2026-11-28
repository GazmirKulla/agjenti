import Link from "next/link";
import { Icon } from "@/components/dashboard/icon";
import type { SourcesState } from "@/lib/discovery/sources-step";
import { runtimeModules } from "@/lib/capabilities/enforcement";
import { createServiceSupabase } from "@/lib/supabase/service";

type Counts = { pending: number; running: number; failed: number };
const status = (counts: Counts) => [
  counts.pending ? `${counts.pending} për shqyrtim` : "",
  counts.running ? `${counts.running} në përpunim` : "",
  counts.failed ? `${counts.failed} me dështim` : "",
].filter(Boolean).join(" · ") || "Pa punë në pritje";

export async function ReviewQueue({ businessId, base, scans, knowledgeCount }: {
  businessId: string; base: string; scans: SourcesState["scans"]; knowledgeCount: number | null;
}) {
  const db = createServiceSupabase();
  const [suggestions, sessions, modules] = await Promise.all([
    db.from("conversation_training_suggestions").select("id", { count: "exact", head: true }).eq("business_id", businessId)
      .in("status", ["pending", "approved"]).neq("operation", "duplicate"),
    db.from("conversation_training_sessions").select("status").eq("business_id", businessId)
      .in("status", ["uploading", "queued", "running", "failed"]).limit(20),
    runtimeModules(businessId).catch(() => undefined),
  ]);
  const canReadCatalogs = modules === null || modules?.includes("catalogs");
  const catalogs = canReadCatalogs ? await db.from("catalogs").select("index_status").eq("business_id", businessId)
    .eq("active", false).in("index_status", ["indexing", "review", "failed"]) : null;
  const rows = [
    {
      label: "Website dhe postimet në Instagram", icon: "globe",
      detail: knowledgeCount === null ? "Gjendja nuk u lexua." : status({
        pending: knowledgeCount, running: scans.filter(scan => scan.status === "queued" || scan.status === "running").length,
        failed: scans.filter(scan => scan.status === "failed").length,
      }),
      href: `${base}/agents/learn?tab=burimet`, action: "Hap burimet",
    },
    {
      label: "Bisedat me klientët", icon: "chat",
      detail: suggestions.error || sessions.error ? "Gjendja nuk u lexua." : status({
        pending: suggestions.count ?? 0, running: (sessions.data ?? []).filter(row => row.status !== "failed").length,
        failed: (sessions.data ?? []).filter(row => row.status === "failed").length,
      }),
      href: `${base}/agents/training`, action: "Hap mësimet nga bisedat",
    },
    ...(catalogs ? [{
      label: "Linket dhe katalogët", icon: "link",
      detail: catalogs.error ? "Gjendja nuk u lexua." : status({
        pending: (catalogs.data ?? []).filter(row => row.index_status === "review").length,
        running: (catalogs.data ?? []).filter(row => row.index_status === "indexing").length,
        failed: (catalogs.data ?? []).filter(row => row.index_status === "failed").length,
      }),
      href: `${base}/agents/learn?tab=burimet#learn-links-title`, action: "Hap linket dhe katalogët",
    }] : []),
  ];
  return <section className="panel section-pad learn-source" aria-labelledby="learn-review-status">
    <h2 id="learn-review-status">Gjendja e shqyrtimit</h2>
    <ul className="learn-reach">
      {rows.map(row => <li key={row.label}>
        <Icon name={row.icon} size={18} />
        <span><b>{row.label}</b><small>{row.detail}</small></span>
        <Link className="btn btn-ghost" href={row.href}>{row.action}</Link>
      </li>)}
    </ul>
  </section>;
}
