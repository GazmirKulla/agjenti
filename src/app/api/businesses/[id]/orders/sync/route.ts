import { NextResponse } from "next/server";
import { transportAccess } from "@/lib/conversations/transport-access";
import { syncAllWebsiteOrders } from "@/lib/orders/website-sync";
import { recordSystem, stepFailure } from "@/lib/tracking/system-events";

export const maxDuration = 60;
type Context = { params: Promise<{ id: string }> };

/**
 * "Sinkronizo": a member of the business reads again its orders on the business website and keeps what the
 * website holds now (changes, or deleted there). Answers with the counts; nothing is changed on the website.
 */
export async function POST(request: Request, context: Context) {
  const { id: businessId } = await context.params;
  const access = await transportAccess(businessId, request);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const summary = await syncAllWebsiteOrders(access.db, businessId);
    return NextResponse.json(summary, { headers: { "Cache-Control": "private, no-store" } });
  } catch (error) {
    // The list of orders could not be read: recorded with its cause, so it shows in Shëndeti i Agjentit.
    await recordSystem("system.order_sync", "failed", { businessId, reason: stepFailure("system.order_sync", "list", error) }).catch(() => undefined);
    return NextResponse.json({ error: "Porositë nuk u lexuan. Provo përsëri." }, { status: 503 });
  }
}
