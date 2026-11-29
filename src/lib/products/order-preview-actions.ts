"use server";
import { revalidatePath } from "next/cache";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { createServiceSupabase } from "@/lib/supabase/service";
import { loadOrderPreview } from "@/lib/orders/order-preview-load";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * «Në rregull»: the owner reviewed the preview of the agent's order. Only the preview the owner saw is marked:
 * when the product's order data changed meanwhile, nothing is saved and the page is refreshed.
 */
export async function markOrderPreviewReviewed(slug: string, productId: string, signature: string): Promise<{ error?: string; success?: string }> {
  const user = await getSessionUser();
  if (!user) return { error: "Sesioni ka skaduar. Hyr përsëri." };
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) return { error: "Nuk ke qasje në këtë biznes." };
  if (typeof productId !== "string" || !uuid.test(productId) || typeof signature !== "string" || !/^[a-f0-9]{64}$/.test(signature))
    return { error: "Kërkesë e pavlefshme. Rifresko faqen." };
  const current = await loadOrderPreview(access.business.id, productId);
  if (!current) return { error: "Produkti nuk u gjet në këtë biznes." };
  if (current.preview.signature !== signature) return { error: "Produkti ndryshoi ndërkohë. Rifresko faqen dhe rishikoje përsëri." };
  const { data, error } = await createServiceSupabase().from("products")
    .update({ agent_order_review: { signature, reviewedAt: new Date().toISOString(), reviewedBy: user.id } })
    .eq("business_id", access.business.id).eq("id", productId).select("id").maybeSingle();
  if (error || !data) return { error: "Nuk u ruajt. Provo përsëri." };
  revalidatePath(`/b/${slug}/products/${productId}`);
  return { success: "U shënua si e rishikuar." };
}
