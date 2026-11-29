import { createHash } from "node:crypto";
import type { Instance } from "@/lib/orchestration/contracts";
import { createServiceSupabase } from "@/lib/supabase/service";
import { ORDER_FILES_BUCKET } from "./dispatch";
import { ORDER_PHOTO_TYPES, readCustomerPhoto } from "./conversation-photos";

/** The photos of an order line, per selection key: order-files paths the database checks (agent_order_selection). */
export type AgentOrderFiles = Record<string, string[]>;
export type AgentPhotoResult = { files: AgentOrderFiles | null } | { error: "photo_unavailable" };

const PHOTO_ID = /^([0-9a-f-]{36}):(\d{1,2})$/i;
/** A customer question's answer is ask_<key>; a website field's answer is under its own key. */
const selectionKey = (fieldId: string) => fieldId.startsWith("ask_") ? fieldId.slice(4) : fieldId;
/** The same photo always gets the same name, so a retried order never stores it twice. */
function storedName(conversationId: string, photoId: string) {
  const h = createHash("sha256").update(`${conversationId}:${photoId}`).digest("hex");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20, 32)}`;
}

/**
 * The photos the customer sent to the order's photo questions, copied from the channel to order-files.
 * Only photos the server recorded on the answer (never a model value), only from messages the customer
 * sent in this conversation. null when the order has no photo answer; an error when one cannot be read.
 */
export async function agentOrderFiles(businessId: string, conversationId: string, instance: Pick<Instance, "facts">): Promise<AgentPhotoResult> {
  const answers = Object.values(instance.facts).filter(f => f.value === true && Array.isArray(f.media) && f.media.length);
  if (!answers.length) return { files: null };
  const db = createServiceSupabase();
  const files: AgentOrderFiles = {};
  for (const answer of answers) {
    const paths: string[] = [];
    for (const photoId of answer.media!.slice(0, 10)) {
      const match = PHOTO_ID.exec(photoId);
      if (!match) return { error: "photo_unavailable" };
      const { data: message, error } = await db.from("messages").select("direction").eq("id", match[1]!)
        .eq("business_id", businessId).eq("conversation_id", conversationId).maybeSingle();
      if (error || message?.direction !== "inbound") return { error: "photo_unavailable" };
      const read = await readCustomerPhoto(db, businessId, conversationId, photoId);
      if ("error" in read) return { error: "photo_unavailable" };
      const path = `${businessId}/${conversationId}/${storedName(conversationId, photoId)}.${ORDER_PHOTO_TYPES[read.type]}`;
      const upload = await db.storage.from(ORDER_FILES_BUCKET).upload(path, read.bytes, { contentType: read.type, upsert: false });
      // Already stored by an earlier attempt of the same order: the same bytes under the same name.
      const status = (upload.error as { statusCode?: string | number } | null)?.statusCode;
      if (upload.error && String(status) !== "409") return { error: "photo_unavailable" };
      paths.push(path);
    }
    files[selectionKey(answer.fieldId)] = paths;
  }
  return { files };
}
