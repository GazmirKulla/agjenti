import { createServiceSupabase } from "@/lib/supabase/service";

/** "Prezantimi i parë i produktit" (Platform Admin → Bizneset → Lejet): off by default, and off when it cannot be read. */
export async function loadProductIntro(businessId: string): Promise<boolean> {
  const { data, error } = await createServiceSupabase().from("businesses").select("product_intro").eq("id", businessId).maybeSingle();
  return !error && (data as { product_intro?: unknown } | null)?.product_intro === true;
}
