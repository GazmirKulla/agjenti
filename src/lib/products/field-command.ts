import type { CommandActor } from "@/lib/actions/command-actor";
import { createServiceSupabase } from "@/lib/supabase/service";
import { productCatalogColumns, type ProductRow, type CatalogField } from "./catalog";
import { publishedBusinessWorkflow, type BusinessWorkflow } from "@/lib/workflows/visual/business-workflow";
import { requireCatalogActivation } from "./activation";

type Change = { id: string; field: CatalogField; value: string | boolean | null; updatedAt: string };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The catalog's quick change: a product public or a draft. Orders come from the product itself, never from a linked workflow. */
export async function updateCatalogField(actor: CommandActor, change: Change): Promise<{ error?: string; success?: string; product?: ProductRow }> {
  const access = { business: actor.business };
  if (!change || !uuid.test(change.id ?? "") || change.field !== "is_active" || typeof change.value !== "boolean" ||
    typeof change.updatedAt !== "string" || change.updatedAt.length > 50 || !Number.isFinite(Date.parse(change.updatedAt))) return { error: "Zgjedhja nuk është e vlefshme. Rifresko listën." };
  const db = createServiceSupabase();
  const businessId = access.business.id;
  const current = await db.from("products").select(productCatalogColumns).eq("business_id", businessId).eq("id", change.id).maybeSingle();
  if (current.error || !current.data) return { error: "Produkti nuk u gjet në këtë biznes. Rifresko listën." };
  const row = current.data as ProductRow;
  if (row.updated_at !== change.updatedAt) return { error: "Produkti ndryshoi ndërkohë. Rifresko listën dhe provo përsëri." };
  // A status toggle must advance the revision even within one clock millisecond.
  const updatedAt = new Date(Math.max(Date.now(), Date.parse(change.updatedAt) + 1)).toISOString();
  const changes: Record<string, unknown> = { is_active: change.value, updated_at: updatedAt,
    // Public means the agent sells it, as in the editor.
    ...(change.value === true ? { agent_orders: true } : {}) };
  const next = { ...row, ...changes } as ProductRow;
  let businessWorkflow: BusinessWorkflow | null = null;
  try { businessWorkflow = await publishedBusinessWorkflow(businessId); }
  catch { /* Workflow metadata is not a prerequisite for catalog availability. */ }
  if (next.is_active) {
    try { await requireCatalogActivation(businessId, [next]); }
    catch (error) { return { error: error instanceof Error ? error.message : "Nuk u verifikua katalogu." }; }
  }
  if (row.is_active === change.value)
    return { product: { ...row, business_workflow: businessWorkflow }, success: "Statusi i produktit është tashmë siç u kërkua." };
  // Timestamp precision can collide; also fence the status transition itself.
  const saved = await db.from("products").update(changes).eq("business_id", businessId).eq("id", change.id).eq("updated_at", change.updatedAt)
    .eq("is_active", row.is_active).select(productCatalogColumns).maybeSingle();
  if (saved.error) return { error: "Ndryshimi nuk u ruajt. Provo përsëri." };
  if (!saved.data) return { error: "Produkti ndryshoi ndërkohë. Rifresko listën dhe provo përsëri." };
  return { product: { ...saved.data, business_workflow: businessWorkflow } as ProductRow, success: "U ruajt." };
}
