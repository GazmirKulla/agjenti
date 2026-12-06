import type { CommandActor } from "@/lib/actions/command-actor";
import { createServiceSupabase } from "@/lib/supabase/service";
import { PRODUCT_DESCRIPTION_MAX, PRODUCT_NAME_MAX, productCatalogColumns, type ProductRow, type CatalogField } from "./catalog";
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

type ContentChange = { id: string; name: string; description: string; updatedAt: string };

/**
 * The product's content alone (name and description), from the pencil on the product page: everything else
 * (price, variants, stock, photos, status) stays as it is, and a product changed meanwhile is not overwritten.
 */
export async function updateProductContent(actor: CommandActor, change: ContentChange): Promise<{ error?: string; success?: string }> {
  if (!change || !uuid.test(change.id ?? "") || typeof change.name !== "string" || typeof change.description !== "string" ||
    typeof change.updatedAt !== "string" || change.updatedAt.length > 50 || !Number.isFinite(Date.parse(change.updatedAt)))
    return { error: "Ndryshimi nuk është i vlefshëm. Rifresko faqen." };
  const name = change.name.trim(), description = change.description.trim();
  if (name.length < 2) return { error: "Vendos emrin e produktit (të paktën 2 karaktere)." };
  if (name.length > PRODUCT_NAME_MAX) return { error: `Emri mund të ketë deri në ${PRODUCT_NAME_MAX} karaktere.` };
  if (description.length > PRODUCT_DESCRIPTION_MAX) return { error: `Përshkrimi mund të ketë deri në ${PRODUCT_DESCRIPTION_MAX} karaktere.` };
  const updatedAt = new Date(Math.max(Date.now(), Date.parse(change.updatedAt) + 1)).toISOString();
  const { data, error } = await createServiceSupabase().from("products")
    .update({ name, description: description || null, updated_at: updatedAt })
    .eq("business_id", actor.business.id).eq("id", change.id).eq("updated_at", change.updatedAt)
    .select("id").maybeSingle();
  if (error) return { error: "Ndryshimi nuk u ruajt. Provo përsëri." };
  if (!data) return { error: "Produkti ndryshoi ose u hoq ndërkohë. Rifresko faqen dhe provo përsëri." };
  return { success: "Përmbajtja u ruajt." };
}
