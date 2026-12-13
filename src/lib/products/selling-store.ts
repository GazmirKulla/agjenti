import { createServiceSupabase } from "@/lib/supabase/service";
import { isPlatformAdmin } from "@/lib/tenant/access";
import { parseSelling, readProductSelling, readSelling, type ProductSelling, type Selling } from "./selling";

/** How the business sells; read: false when it could not be read (also before the migration), never a choice. */
export async function readBusinessSelling(businessId: string): Promise<{ selling: Selling | null; read: boolean }> {
  const { data, error } = await createServiceSupabase().from("businesses").select("selling").eq("id", businessId).maybeSingle();
  return { selling: error ? null : readSelling((data as { selling?: unknown } | null)?.selling), read: !error };
}
/** Each product's own way or link, for the products that have one. Read apart: the catalog still loads without it. */
export async function readProductSellings(businessId: string): Promise<Map<string, ProductSelling>> {
  const { data, error } = await createServiceSupabase().from("products").select("id,selling").eq("business_id", businessId).not("selling", "is", null).limit(1000);
  return new Map((error ? [] : (data ?? []) as { id: string; selling: unknown }[]).flatMap(row => {
    const selling = readProductSelling(row.selling);
    return selling ? [[row.id, selling] as const] : [];
  }));
}

/** Owner or platform administrator: the business's way of selling, validated. One store for the panel and the Assistant. */
export async function storeSelling(businessId: string, userId: string, raw: { primary?: unknown; secondary?: unknown; link?: unknown }): Promise<{ selling: Selling | null } | { error: string }> {
  const db = createServiceSupabase();
  const { data: member } = await db.from("business_users").select("role").eq("business_id", businessId).eq("user_id", userId).maybeSingle();
  if (member?.role !== "owner" && !(await isPlatformAdmin(userId))) return { error: "Vetëm pronari mund ta ndryshojë këtë." };
  const parsed = parseSelling(raw, "business");
  if ("error" in parsed) return parsed;
  const { error } = await db.from("businesses").update({ selling: parsed.selling, updated_at: new Date().toISOString() }).eq("id", businessId);
  if (error) return { error: "Mënyra e shitjes nuk u ruajt. Provo përsëri." };
  return { selling: parsed.selling as Selling | null };
}
