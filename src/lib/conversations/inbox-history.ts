import type { ConversationMessage } from "@/lib/workflows/guidance";
import { isAcceptedDelivery } from "./delivery-status";

export type InboxHistoryMessage = {
  body: string | null;
  direction: string;
  source: string;
  sent_via?: string | null;
  delivery_status: string;
  external_message_id: string | null;
  created_at?: string | null;
};

export const INBOX_HISTORY_LIMIT = 10;

export function eligibleInboxMessage(row: InboxHistoryMessage) {
  return row.direction === "inbound" && row.source === "customer"
    || row.direction === "outbound" && isAcceptedDelivery(row.delivery_status) && (row.source === "agent" || row.source === "staff");
}

/** Rows are newest first. Current batch is recorded by the coordinator exactly once. */
export function inboxHistory(rows: InboxHistoryMessage[], currentIds: Set<string>) {
  const previous = rows.filter(row => !currentIds.has(row.external_message_id ?? "")
    && eligibleInboxMessage(row));
  const lastHuman = previous.find(row => row.direction === "outbound" && row.sent_via !== "campaign" && row.sent_via !== "marketing_preference");
  const staffReplied = lastHuman?.source === "staff";
  const messages: ConversationMessage[] = previous.filter(row => row.body?.trim()).slice(0, INBOX_HISTORY_LIMIT).reverse().map(row => {
    const author = row.direction === "inbound" ? undefined
      : row.sent_via === "marketing_preference" ? "offer_preferences" as const : row.sent_via === "campaign" ? "campaign" as const : row.source === "staff" ? "staff" as const : undefined;
    const at = row.created_at ? Date.parse(row.created_at) : NaN;
    return { role: row.direction === "inbound" ? "user" as const : "assistant" as const, content: (row.body ?? "").slice(0, 1200),
      ...(Number.isFinite(at) ? { at } : {}), ...(author ? { author } : {}) };
  });
  return { messages, staffReplied };
}
