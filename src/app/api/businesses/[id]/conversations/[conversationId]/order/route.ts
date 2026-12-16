import { NextResponse } from "next/server";
import { CapabilityEnforcementError } from "@/lib/capabilities/enforcement";
import { isTransportId, transportAccess } from "@/lib/conversations/transport-access";
import { dispatchManualOrder } from "@/lib/orders/dispatch";
import { createManualOrderLines, readDiscount } from "@/lib/orders/manual";
import { field, readFulfillment, readLines } from "@/lib/orders/manual-request";

type Context = { params: Promise<{ id: string; conversationId: string }> };
/** The owner records a local order from this conversation (web panel and native app). */
export async function POST(request: Request, context: Context) {
  const { id: businessId, conversationId } = await context.params;
  if (!isTransportId(conversationId)) return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
  const access = await transportAccess(businessId, request);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const customer = (body?.customer ?? {}) as Record<string, unknown>;
  const requestKey = field(body?.requestKey, 200);
  const lines = readLines(body);
  if (typeof lines === "string") return NextResponse.json({ error: lines }, { status: 400 });
  if (requestKey.length < 8) return NextResponse.json({ error: "Kërkesë e pavlefshme. Rifresko faqen." }, { status: 400 });
  // The discount the owner confirmed (app 0.3.x sends none); the database computes the amount.
  const discount = readDiscount(body?.discount);
  if (discount === undefined) return NextResponse.json({ error: "Ulja nuk është e vlefshme." }, { status: 400 });
  // The delivery the staff saw with its fee (app 0.3.x sends none: the order keeps only the customer's city and address).
  const fulfillment = readFulfillment(body?.fulfillment);
  if (fulfillment === false) return NextResponse.json({ error: "Dërgesa nuk është e vlefshme. Llogarit përsëri tarifën." }, { status: 400 });
  try {
    const result = await createManualOrderLines({
      businessId,
      userId: access.userId,
      conversationId,
      lines,
      customer: { name: field(customer.name, 120), phone: field(customer.phone, 40), city: field(customer.city, 120), address: field(customer.address, 300) },
      note: field(body?.note, 1000),
      requestKey,
      discount,
      fulfillment,
      // The order's currency, when the owner chose one other than the products' own; the database prices it.
      currency: typeof body?.currency === "string" && /^[A-Z]{3}$/.test(body.currency) ? body.currency : null,
    });
    if ("error" in result) return NextResponse.json({ error: result.error }, { status: result.status });
    // The order is saved; sending it to the business website is recorded on its own and never repeated.
    const submission = await dispatchManualOrder({ businessId, userId: access.userId, orderId: result.orderId })
      .catch(() => ({ status: "pending_reconciliation" as const, reason: "dispatch_unverified" }));
    return NextResponse.json({ ok: true, orderId: result.orderId, orderNumber: result.orderNumber, submission });
  } catch (error) {
    if (error instanceof CapabilityEnforcementError) return NextResponse.json({ error: error.message }, { status: 409 });
    return NextResponse.json({ error: "Porosia nuk u ruajt. Provo përsëri." }, { status: 500 });
  }
}
