import type { SupabaseClient } from "@supabase/supabase-js";
import type { CustomerPhoto } from "@/lib/orchestration/contracts";

const WINDOW_MS = 24 * 3600000;
const MESSAGES = 20;

/**
 * The photos the customer sent in the last day of this conversation, from the stored messages: also one sent while the
 * agent was paused or whose turn failed, and never one from a message the customer deleted (its media is gone). The
 * turn decides which belong to the request in progress (offeredPhotos).
 */
export async function recentCustomerPhotos(db: SupabaseClient, businessId: string, conversationId: string, now = Date.now()): Promise<CustomerPhoto[]> {
  const { data, error } = await db.from("messages").select("id,body,media,created_at").eq("business_id", businessId).eq("conversation_id", conversationId)
    .eq("direction", "inbound").eq("source", "customer").not("media", "is", null).gte("created_at", new Date(now - WINDOW_MS).toISOString())
    .order("created_at", { ascending: false }).limit(MESSAGES);
  if (error) throw new Error("Conversation photos unavailable");
  return ((data ?? []) as { id: string; body: string | null; media: unknown; created_at: string }[]).flatMap(row =>
    (Array.isArray(row.media) ? row.media : []).flatMap((item: { kind?: unknown } | null, index) => item?.kind === "image"
      ? [{ id: `${row.id}:${index}`, at: Date.parse(row.created_at), ...(row.body?.trim() ? { text: row.body.trim().slice(0, 300) } : {}) }] : []));
}
