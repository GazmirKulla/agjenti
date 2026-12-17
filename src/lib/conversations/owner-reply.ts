/**
 * The business's own message to a customer, as the stored record shows it: written by a person (in Agjenti.app or, as
 * a Meta echo, in the Instagram/WhatsApp app), delivered, and not a campaign or an offer-preference notice. The same
 * rule `begin_knowledge_resume` applies in SQL (20261201150000) before the Agent writes to a waiting customer.
 * Record fields only: nothing here reads what a message means.
 */
export type OwnerReplyFields = { direction: string; source: string; sent_via: string | null; delivery_status: string | null };

export const DELIVERED_STATUSES = ["sent", "delivered", "read"] as const;
export const NOT_A_REPLY_VIA = ["campaign", "marketing_preference"] as const;

export const isOwnerReply = (m: OwnerReplyFields) => m.direction === "outbound" && m.source === "staff"
  && (DELIVERED_STATUSES as readonly string[]).includes(m.delivery_status ?? "") && !(NOT_A_REPLY_VIA as readonly string[]).includes(m.sent_via ?? "");

/** Where the owner's message was written: in Agjenti.app (no sent_via), or in the channel's own app (an echo). */
export type ReplyChannel = "agjenti" | "instagram_app" | "whatsapp_app" | "other";
export const replyChannel = (m: Pick<OwnerReplyFields, "sent_via">): ReplyChannel =>
  !m.sent_via ? "agjenti" : m.sent_via === "instagram_app" ? "instagram_app" : m.sent_via === "whatsapp_app" ? "whatsapp_app" : "other";
