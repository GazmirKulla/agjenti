import { channelAdapter } from "@/lib/conversations/channel";
import { createServiceSupabase } from "@/lib/supabase/service";
import { ORDER_ITEMS_SELECT, orderItemSummary, type OrderItemSummary } from "./item-summary";
import { readShipments } from "@/lib/couriers/shipments";
import { lastOrderChange, orderCurrentState, type OrderCurrentState } from "./status";
export type OrderCustomerIdentity = {
  channel?: "instagram" | "whatsapp";
  conversationId: string;
  instagramParticipantId: string;
  instagramConnectionId: string;
};
/** shipment: the parcel at the business's courier, with the courier's own name for its latest status. */
type Shipment = { courier: string; trackingCode: string; trackingUrl: string | null; status: string | null; statusAt: string | null };
/** current_state: the order's one current state and its source (src/lib/orders/status.ts orderCurrentState): the
 * website's or courier's latest status, else Agjenti's own status with what it proves. Agjenti's internal status key is
 * not given separately, so the customer agent never weighs two states; last_change_at is its latest recorded change. */
export type OrderSummary = { id: string; order_number: number; created_at: string; last_change_at: string | null;
  current_state: OrderCurrentState; items: OrderItemSummary[]; shipment?: Shipment };
type Read = Omit<OrderSummary, "current_state"> & { status: string; website: { label: string; at: string | null } | null };
type OrderRow = { id: string; order_number: number; status: string; created_at: string; updated_at: string; external_status: string | null;
  external_status_label: string | null; external_status_at: string | null; external_removed_at: string | null };

/** Read only: the query never accepts a customer ID or order ID as an authorization boundary. */
export async function ownOrders(businessId: string, identity: OrderCustomerIdentity): Promise<OrderSummary[] | null> {
  const db = createServiceSupabase();
  const adapter = channelAdapter(identity.channel);
  const { data: conversation, error: identityError } = await db.from("conversations").select("id,customer_id")
    .eq("business_id", businessId).eq("id", identity.conversationId)
    .eq(adapter.participant, identity.instagramParticipantId).eq(adapter.connection, identity.instagramConnectionId).maybeSingle();
  if (identityError) throw new Error("order_status_unavailable");
  if (!conversation) return null;
  const [{ data: conversations, error: conversationsError }, { data: customer, error: customerError }] = await Promise.all([
    db.from("conversations").select("id").eq("business_id", businessId)
      .eq(adapter.participant, identity.instagramParticipantId).eq(adapter.connection, identity.instagramConnectionId)
      .order("created_at", { ascending: false }).limit(100),
    db.from("customers").select("id").eq("business_id", businessId).eq(identity.channel === "whatsapp" ? "whatsapp_user_id" : "instagram_user_id", identity.instagramParticipantId).maybeSingle(),
  ]);
  if (conversationsError || customerError) throw new Error("order_status_unavailable");
  const ids = [...new Set([conversation.id, ...(conversations ?? []).map(item => item.id)])];
  const columns = `id,order_number,status,created_at,updated_at,external_status,external_status_label,external_status_at,external_removed_at,${ORDER_ITEMS_SELECT}`;
  const scoped = db.from("orders").select(columns).eq("business_id", businessId);
  const results = await Promise.all([
    scoped.in("conversation_id", ids).order("created_at", { ascending: false }).limit(6),
    customer ? db.from("orders").select(columns).eq("business_id", businessId).eq("customer_id", customer.id).order("created_at", { ascending: false }).limit(6) : Promise.resolve({ data: [], error: null }),
  ]);
  if (results.some(result => result.error)) throw new Error("order_status_unavailable");
  const orders = new Map<string, Read>();
  for (const result of results) for (const { order_items, ...row } of (result.data ?? []) as unknown as (OrderRow & { order_items: unknown })[]) {
    const website = !row.external_removed_at && row.external_status ? { label: row.external_status_label || row.external_status, at: row.external_status_at } : null;
    orders.set(row.id, { id: row.id, order_number: row.order_number, status: row.status, website, created_at: row.created_at,
      last_change_at: lastOrderChange(row.updated_at, row.created_at, website?.at),
      items: orderItemSummary(order_items as Parameters<typeof orderItemSummary>[0]) });
  }
  const recent = [...orders.values()].sort((a, b) => b.created_at.localeCompare(a.created_at)).slice(0, 6);
  // Only a parcel the courier accepted (it has a tracking code) is told to the customer.
  const parcels = await readShipments(businessId, recent.map(order => order.id)).catch(() => null);
  if (!parcels) throw new Error("order_status_unavailable");
  return recent.map(({ status, website, ...order }): OrderSummary => {
    const parcel = parcels.get(order.id);
    const shipment: Shipment | undefined = parcel?.state === "created" && parcel.trackingCode
      ? { courier: parcel.courier, trackingCode: parcel.trackingCode, trackingUrl: parcel.trackingUrl, status: parcel.status?.label ?? null, statusAt: parcel.status?.at ?? null }
      : undefined;
    const current_state = orderCurrentState({ status, websiteStatus: website, shipment });
    return shipment
      ? { ...order, last_change_at: lastOrderChange(order.last_change_at, shipment.statusAt), current_state, shipment }
      : { ...order, current_state };
  });
}

