import { confirmExternalOrder } from "@/lib/orders/external-status";
import { createServiceSupabase } from "@/lib/supabase/service";
import { isOwner } from "@/lib/team/service";

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type Submission = { status: string | null; external_order_id: string | null };

/** The website has, or may have, this order: a sending it accepted, one not settled yet, or any order number from it. */
export function websiteMayHaveOrder(submissions: Submission[] | Submission | null | undefined) {
  const list = Array.isArray(submissions) ? submissions : submissions ? [submissions] : [];
  return list.some(s => s.status !== "rejected" || s.external_order_id !== null);
}

export type RemoveOrderOutcome = { ok: true } | { ok: false; status: number; error: string };

/**
 * The owner deletes an order of this business for good (a test or a mistake). Its items, changes and stock go
 * with it: the database returns the reserved stock (orders_stock) and removes the items and changes.
 * Kept, with the reason: an order the business website has or may have (order_submissions also refuses the
 * delete) and an order with an Elite Post parcel (the parcel exists at the courier). An order the website refused
 * every time has nothing there: its refused sendings go with it. An order the website answered it no longer
 * has (deleted there) is deleted too, after the website says so once more: its sendings go with it.
 */
export async function removeOrder({ businessId, userId, orderId }: { businessId: string; userId: string; orderId: string }): Promise<RemoveOrderOutcome> {
  if (!uuid.test(businessId) || !uuid.test(orderId)) return { ok: false, status: 404, error: "Porosia nuk u gjet." };
  if (!await isOwner(businessId, userId)) return { ok: false, status: 403, error: "Vetëm pronari e fshin një porosi." };
  const db = createServiceSupabase();
  const [order, submission, shipment] = await Promise.all([
    db.from("orders").select("id,external_system,external_order_id,external_removed_at").eq("business_id", businessId).eq("id", orderId).maybeSingle(),
    db.from("order_submissions").select("status,external_order_id").eq("business_id", businessId).eq("order_id", orderId),
    db.from("order_shipments").select("order_id").eq("order_id", orderId).limit(1),
  ]);
  if (order.error || submission.error || shipment.error) return { ok: false, status: 503, error: "Porosia nuk u lexua. Provo përsëri." };
  if (!order.data) return { ok: false, status: 404, error: "Porosia nuk u gjet ose është fshirë." };
  const external = order.data.external_system === "external" && typeof order.data.external_order_id === "string" ? order.data.external_order_id : null;
  const removedThere = Boolean(external && order.data.external_removed_at);
  if (removedThere) {
    // Marked earlier; deleted here only if the website still answers that it has no such order.
    const read = await confirmExternalOrder(db, businessId, external as string).catch(() => null);
    if (!read || (!read.ok && !read.gone)) return { ok: false, status: 503, error: "Webi i biznesit nuk u lexua. Provo përsëri." };
    if (read.ok) return { ok: false, status: 409, error: "Kjo porosi ekziston përsëri në webin e biznesit: anulohet atje, ndaj nuk fshihet këtu." };
  } else if (websiteMayHaveOrder(submission.data as Submission[] | null)) return { ok: false, status: 409, error: "Kjo porosi iu dërgua webit të biznesit: anulohet atje, ndaj nuk fshihet këtu." };
  if (shipment.data?.length) return { ok: false, status: 409, error: "Kjo porosi ka një pako te Elite Post: anuloje atje, ndaj nuk fshihet këtu." };
  if (removedThere) {
    const sendings = await db.from("order_submissions").delete().eq("business_id", businessId).eq("order_id", orderId);
    if (sendings.error) return { ok: false, status: 503, error: "Porosia nuk u fshi. Provo përsëri." };
  } else if (submission.data?.length) {
    // Only the refused sendings; a sending that started meanwhile stays and the database then refuses the order's delete.
    const refused = await db.from("order_submissions").delete().eq("business_id", businessId).eq("order_id", orderId)
      .eq("status", "rejected").is("external_order_id", null);
    if (refused.error) return { ok: false, status: 503, error: "Porosia nuk u fshi. Provo përsëri." };
  }
  const { data, error } = await db.from("orders").delete().eq("business_id", businessId).eq("id", orderId).select("id");
  // A submission or a parcel that appeared meanwhile refuses the delete in the database (foreign key).
  if (error) return { ok: false, status: error.code === "23503" ? 409 : 503,
    error: error.code === "23503" ? "Porosia u dërgua ndërkohë: nuk fshihet më këtu." : "Porosia nuk u fshi. Provo përsëri." };
  if (!data?.length) return { ok: false, status: 404, error: "Porosia nuk u gjet ose është fshirë." };
  return { ok: true };
}
