import { createServiceSupabase } from "@/lib/supabase/service";
import { loadInboxPage, loadThreadConversation, loadThreadPage } from "./inbox-read";
import { loadInboxVersion } from "./inbox-version";
import { loadInboxFilters } from "./inbox-filters";
import { loadConversationContext } from "./context";
import { loadPauseReason } from "./pause-reason";

/**
 * Everything the inbox page reads, in parallel: opening a conversation waits for the slowest read, not their sum.
 * The caller has checked access to the business; a selected conversation is read only within it.
 */
export async function readInboxWorkspace(businessId: string, selected: string | null | undefined) {
  const db = createServiceSupabase();
  const settle = <T,>(promise: Promise<T>) =>
    promise.then((data) => ({ data, error: null }), (error: unknown) => ({ data: null, error }));
  const conversation = selected ? settle(loadThreadConversation(db, businessId, selected)) : Promise.resolve({ data: null, error: null });
  const [instagram, whatsapp, rowsResult, conversationResult, messageResult, contextResult, logResult, versionResult, escalationResult, pauseReason] = await Promise.all([
    db.from("instagram_connections").select("status,expires_at").eq("business_id", businessId).neq("status", "disconnected").maybeSingle(),
    db.from("whatsapp_connections").select("status").eq("business_id", businessId).maybeSingle(),
    settle(loadInboxPage(db, businessId)),
    conversation,
    selected ? settle(loadThreadPage(db, businessId, selected, { sharedPosts: true })) : Promise.resolve({ data: null, error: null }),
    selected ? settle(loadConversationContext(db, businessId, selected)) : Promise.resolve({ data: null, error: null }),
    selected
      ? db.from("integration_logs").select("id,target,status,error,created_at").eq("business_id", businessId)
          .order("created_at", { ascending: false }).limit(8)
      : Promise.resolve({ data: null, error: null }),
    // Fingerprint of what this render shows: the client refreshes only when it changes.
    settle(loadInboxVersion(db, businessId, selected ?? null)),
    // Where the agent understood that this customer needs a person: the message it came from, this conversation only.
    selected
      ? db.from("capability_events").select("point,reason,ref,created_at").eq("business_id", businessId).eq("conversation_id", selected)
          .eq("capability", "customer.escalation").eq("mode", "live").like("ref", "message:%").order("created_at", { ascending: false }).limit(20)
      : Promise.resolve({ data: null, error: null }),
    // Why the agent is silent here; read only for a paused conversation.
    conversation.then(({ data }) => selected && data?.status === "paused" ? loadPauseReason(db, businessId, selected) : null).catch(() => null),
  ]);
  return { instagram, whatsapp, rowsResult, conversationResult, messageResult, contextResult, logResult, versionResult, escalationResult, pauseReason };
}

/** The Inbox filters of this business for the web Inbox (server only; the service client stays in lib). */
export function readInboxFilters(businessId: string) {
  return loadInboxFilters(createServiceSupabase(), businessId);
}
