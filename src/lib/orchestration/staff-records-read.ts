import { createServiceSupabase } from "@/lib/supabase/service";
import { unseenStaffRecords, type StaffRecord } from "./staff-records";
import type { Action } from "./contracts";

const money = (amount: unknown, currency: unknown) => typeof amount === "number" || typeof amount === "string" ? `${amount} ${typeof currency === "string" ? currency : ""}`.trim() : "";

/**
 * The staff's orders and bookings of this conversation (orders the owner recorded by hand, bookings not made by the
 * agent or the Assistant). Throws when they cannot be read: a review is not shown as clear when it cannot be checked.
 */
export async function readStaffRecords(businessId: string, conversationId: string): Promise<StaffRecord[]> {
  const db = createServiceSupabase();
  const [orders, bookings] = await Promise.all([
    db.from("orders").select("id,order_number,total_amount,currency,created_at,payload").eq("business_id", businessId).eq("conversation_id", conversationId)
      .eq("payload->>source", "manual").order("created_at", { ascending: false }).limit(10),
    db.from("bookings").select("id,service_name,starts_at,status,request_key,created_at").eq("business_id", businessId).eq("conversation_id", conversationId)
      .order("created_at", { ascending: false }).limit(10),
  ]);
  if (orders.error || bookings.error) throw new Error("staff_records_unavailable");
  const lineNames = (payload: unknown) => {
    const lines = (payload as { lines?: unknown })?.lines;
    return Array.isArray(lines) ? lines.flatMap(line => {
      const l = line as { product_name?: unknown; quantity?: unknown };
      return typeof l.product_name === "string" ? [`${l.quantity ?? 1} × ${l.product_name}`] : [];
    }).join(", ") : "";
  };
  return [
    ...(orders.data ?? []).map(row => ({ kind: "order" as const, id: row.id as string, createdAt: Date.parse(row.created_at as string),
      summary: [row.order_number ? `#${row.order_number}` : "", lineNames(row.payload), money(row.total_amount, row.currency)].filter(Boolean).join(" · ") })),
    ...(bookings.data ?? []).filter(row => {
      const key = typeof row.request_key === "string" ? row.request_key : "";
      return !key.startsWith("ig:") && !key.startsWith("assistant:");
    }).map(row => ({ kind: "booking" as const, id: row.id as string, createdAt: Date.parse(row.created_at as string),
      summary: [row.service_name, row.starts_at, row.status].filter(value => typeof value === "string" && value).join(" · ") })),
  ].filter(record => Number.isFinite(record.createdAt));
}

/**
 * Right before dispatch: a failure code when the staff recorded, since the review the customer approved, what this
 * effect would create (staff_record_after_approval), or when that cannot be checked (staff_records_unverified); null
 * when the dispatch may go on. Both stop before anything is created.
 */
export async function staffRecordAfterApproval(businessId: string, conversationId: string, action: Action): Promise<string | null> {
  if (action.approval?.staffSince === undefined) return null;
  try { return unseenStaffRecords(await readStaffRecords(businessId, conversationId), action.tool, action.approval).length ? "staff_record_after_approval" : null; }
  catch { return "staff_records_unverified"; }
}
