import { timingSafeEqual } from "node:crypto";
import { after, NextResponse } from "next/server";
import { isTransportId } from "@/lib/conversations/transport-access";
import { loadBusinessApiSecret } from "@/lib/integrations/zana";
import { confirmExternalOrder, readExternalStatus, recordExternalStatus } from "@/lib/orders/external-status";
import { createServiceSupabase } from "@/lib/supabase/service";
import { recordSystem, stepFailure } from "@/lib/tracking/system-events";
import { syncWebsiteOrderTracked } from "@/lib/orders/website-sync";

type Context = { params: Promise<{ businessId: string }> };

function sameSecret(given: string, expected: string) {
  const a = Buffer.from(given);
  const b = Buffer.from(expected);
  return a.length === b.length && timingSafeEqual(a, b);
}

/** The notice's word alone changes nothing: Agjenti reads the website and keeps what that read proves. */
async function confirmRemoval(businessId: string, orderId: string) {
  const db = createServiceSupabase();
  let point: "removed" | "still_on_website" | "unknown_order" | "unread" | "failed";
  let reason: string | undefined;
  let step = "lookup";
  try {
    const { data, error } = await db.from("orders").select("id").eq("business_id", businessId)
      .eq("external_system", "external").eq("external_order_id", orderId).limit(1);
    if (error) throw error;
    if (!data?.length) point = "unknown_order";
    else {
      step = "website_read";
      const read = await confirmExternalOrder(db, businessId, orderId);
      point = read.ok ? "still_on_website" : read.gone ? "removed" : "unread";
      if (point === "unread") reason = "website_read:no_answer";
    }
  } catch (error) {
    point = "failed";
    reason = stepFailure("system.order_removed", step, error, orderId);
  }
  // Codes only: the order's id on the website is the reference, never its contents.
  await recordSystem("system.order_removed", point, { businessId, reason, ref: orderId.slice(0, 80) }).catch(() => undefined);
}

/**
 * The business website tells Agjenti that an order it sent there has another status:
 * POST {"orderId", "status", "statusLabel", "changedAt"} with the business's API secret.
 * Only that business's orders change, and an older notice never replaces a newer one.
 * POST {"orderId", "removed": true}: the website deleted the order; Agjenti checks by reading it, after answering.
 * POST {"orderId", "changed": true}: the website changed the order; Agjenti reads it and keeps the same, after answering.
 */
export async function POST(request: Request, context: Context) {
  const { businessId } = await context.params;
  if (!isTransportId(businessId)) return NextResponse.json({ ok: false, error: "not_found" }, { status: 404 });
  const secret = await loadBusinessApiSecret(businessId).catch(() => null);
  const token = request.headers.get("authorization")?.replace(/^Bearer\s+/i, "") ?? "";
  if (!secret || !token || !sameSecret(token, secret)) return NextResponse.json({ ok: false, error: "unauthorized" }, { status: 401 });
  const body = await request.json().catch(() => null) as { orderId?: unknown; status?: unknown; statusLabel?: unknown; changedAt?: unknown; removed?: unknown; changed?: unknown } | null;
  const orderId = typeof body?.orderId === "string" && /^[A-Za-z0-9_.:-]{1,200}$/.test(body.orderId) ? body.orderId : null;
  if (orderId && body?.removed === true) {
    after(() => confirmRemoval(businessId, orderId));
    return NextResponse.json({ ok: true, checking: true }, { status: 202 });
  }
  // The website changed the order: Agjenti reads it and keeps what it reads (the notice carries no values).
  if (orderId && body?.changed === true) {
    after(() => syncWebsiteOrderTracked(createServiceSupabase(), businessId, orderId, true).catch(() => undefined));
    return NextResponse.json({ ok: true, checking: true }, { status: 202 });
  }
  const status = body ? readExternalStatus(body) : null;
  if (!orderId || !status) return NextResponse.json({ ok: false, error: "invalid_payload" }, { status: 400 });
  const db = createServiceSupabase();
  try {
    const updated = await recordExternalStatus(db, businessId, orderId, status);
    try {
      await db.from("integration_logs").insert({ business_id: businessId, direction: "inbound", target: "order_status", status: "ok", error: updated ? null : "order_unknown_or_older" });
    } catch { /* the status is kept either way */ }
    // An unknown order is not an error for the website: it has nothing to retry.
    return NextResponse.json({ ok: true, updated });
  } catch {
    return NextResponse.json({ ok: false, error: "write_failed" }, { status: 503 });
  }
}
