import { NextResponse } from "next/server";
import { isTransportId, transportAccess } from "@/lib/conversations/transport-access";
import { quoteManualDelivery, readManualDelivery } from "@/lib/orders/manual-fulfillment";
import { field, readLines, record } from "@/lib/orders/manual-request";
import { DELIVERY_FIELDS } from "@/lib/fulfillment/model";

type Context = { params: Promise<{ id: string; conversationId: string }> };

/** The business's delivery methods for the staff's order from this conversation (web panel and native app). */
export async function GET(request: Request, context: Context) {
  const { id: businessId, conversationId } = await context.params;
  if (!isTransportId(conversationId)) return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
  if (!await transportAccess(businessId, request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try { return NextResponse.json({ methods: await readManualDelivery(businessId) }); }
  catch { return NextResponse.json({ error: "Dorëzimi dhe pagesa nuk u lexuan. Provo përsëri." }, { status: 500 }); }
}

/** The fee of a delivery for these items, as the order will keep it; nothing is saved. */
export async function POST(request: Request, context: Context) {
  const { id: businessId, conversationId } = await context.params;
  if (!isTransportId(conversationId)) return NextResponse.json({ error: "Biseda nuk u gjet." }, { status: 404 });
  if (!await transportAccess(businessId, request)) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  const body = (await request.json().catch(() => null)) as Record<string, unknown> | null;
  const lines = readLines(body);
  if (typeof lines === "string") return NextResponse.json({ error: lines }, { status: 400 });
  const methodId = field(body?.methodId, 36);
  if (!isTransportId(methodId)) return NextResponse.json({ error: "Zgjidh mënyrën e dërgesës." }, { status: 400 });
  const given = record(body?.fields) ?? {};
  const fields = Object.fromEntries(DELIVERY_FIELDS.flatMap(key => typeof given[key] === "string" ? [[key, field(given[key], 500)]] : []));
  const optionalId = (value: unknown) => { const id = field(value, 36); return isTransportId(id) ? id : null; };
  try {
    const quote = await quoteManualDelivery({ businessId, conversationId, lines, methodId, fields,
      currency: typeof body?.currency === "string" && /^[A-Z]{3}$/.test(body.currency) ? body.currency : null,
      zoneId: optionalId(body?.zoneId), paymentId: optionalId(body?.paymentId) });
    // A fee that cannot be counted (a field missing, a place to choose) is the quote's answer, not a failed request:
    // the app reads its places from the body.
    return NextResponse.json(quote);
  } catch {
    return NextResponse.json({ ok: false, error: "Tarifa nuk u llogarit. Provo përsëri." }, { status: 500 });
  }
}
