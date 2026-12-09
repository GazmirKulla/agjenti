import type { SupabaseClient } from "@supabase/supabase-js";

/**
 * The business's switches for Instagram references (supabase/migrations/20261216120000_instagram_references.sql), all
 * off by default and changed only by a platform admin. Without the migration (missing columns) they read as off, so
 * deployed code behaves exactly as before. A failed read also reads as off: the agent keeps its earlier behaviour.
 */
export type ReferenceFeatures = { context: boolean; vision: boolean; corrections: boolean };
export const REFERENCE_FEATURES_OFF: ReferenceFeatures = { context: false, vision: false, corrections: false };

export async function referenceFeatures(db: SupabaseClient, businessId: string): Promise<ReferenceFeatures> {
  const read = await Promise.resolve().then(() => db.from("businesses").select("reference_context,reference_vision,message_corrections").eq("id", businessId).maybeSingle())
    .catch(() => null);
  if (!read || read.error || !read.data) return REFERENCE_FEATURES_OFF;
  const row = read.data as { reference_context?: unknown; reference_vision?: unknown; message_corrections?: unknown };
  const context = row.reference_context === true;
  return { context, vision: context && row.reference_vision === true, corrections: row.message_corrections === true };
}
