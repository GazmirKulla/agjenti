import { NextResponse } from "next/server";
import { isTransportId } from "@/lib/conversations/transport-access";
import { loadWebhookAccount } from "@/lib/couriers/accounts";
import { recordTracking } from "@/lib/couriers/shipments";
import { readElitePostNotice, verifyElitePostSignature } from "@/lib/couriers/webhook";
import { createServiceSupabase } from "@/lib/supabase/service";

type Context = { params: Promise<{ accountId: string }> };

/**
 * Elite Post tells the business's account that one of its parcels has a new status. The notice must be signed with
 * the secret the owner saved for this account; only that business's shipments change, and an older status never
 * replaces a newer one. An unknown parcel is acknowledged: the courier has nothing to retry.
 */
export async function POST(request: Request, context: Context) {
  const { accountId } = await context.params;
  if (!isTransportId(accountId)) return NextResponse.json({ error: "not_found" }, { status: 404 });
  const account = await loadWebhookAccount(accountId).catch(() => undefined);
  if (account === undefined) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  if (!account?.webhookSecret) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const body = await request.text();
  if (!verifyElitePostSignature(account.webhookSecret, request.headers.get("x-webhook-timestamp")?.trim() ?? "", request.headers.get("x-webhook-signature")?.trim() ?? "", body))
    return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  let raw: unknown;
  try { raw = JSON.parse(body); } catch { return NextResponse.json({ error: "invalid_json" }, { status: 400 }); }
  const notice = readElitePostNotice(raw);
  if (!notice) return NextResponse.json({ received: true, ignored: true });
  const db = createServiceSupabase();
  const { data: shipment, error } = await db.from("order_shipments").select("id").eq("business_id", account.businessId).eq("provider", "elite_post")
    .ilike("tracking_code", notice.trackingCode.replace(/[%_\\]/g, "\\$&")).maybeSingle();
  if (error) return NextResponse.json({ error: "unavailable" }, { status: 503 });
  if (!shipment) return NextResponse.json({ received: true, ignored: true });
  try { await recordTracking(shipment.id, [notice.entry], "webhook"); }
  catch { return NextResponse.json({ error: "write_failed" }, { status: 503 }); }
  return NextResponse.json({ received: true });
}
