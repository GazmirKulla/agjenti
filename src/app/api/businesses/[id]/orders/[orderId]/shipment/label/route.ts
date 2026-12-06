import { NextResponse } from "next/server";
import { isTransportId, transportAccess } from "@/lib/conversations/transport-access";
import { ShipmentError, shipmentLabel } from "@/lib/couriers/shipments";

type Context = { params: Promise<{ id: string; orderId: string }> };

/**
 * The printable label of the order's Express 24 parcel, as the courier draws it (HTML with QR and barcode that prints
 * itself). The courier's page runs sandboxed in its own opaque origin: it can print, never reach this app or its cookies.
 */
export async function GET(request: Request, context: Context) {
  const { id: businessId, orderId } = await context.params;
  if (!isTransportId(orderId)) return NextResponse.json({ error: "Porosia nuk u gjet." }, { status: 404 });
  const access = await transportAccess(businessId, request);
  if (!access) return NextResponse.json({ error: "Forbidden" }, { status: 403 });
  try {
    const html = await shipmentLabel(businessId, orderId);
    if (!html) return NextResponse.json({ error: "Kjo porosi nuk ka etiketë te Express 24." }, { status: 404 });
    return new NextResponse(html, { headers: {
      "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
      "Content-Security-Policy": "sandbox allow-scripts allow-modals; default-src 'none'; img-src https: data:; style-src 'unsafe-inline' https:; script-src 'unsafe-inline' https:; font-src https: data:",
      "Referrer-Policy": "no-referrer",
    } });
  } catch (error) {
    return NextResponse.json({ error: error instanceof ShipmentError ? error.message : "Etiketa nuk u lexua." }, { status: error instanceof ShipmentError ? 409 : 503 });
  }
}
