import { NextResponse } from "next/server";
import { isTransportId, transportAccess } from "@/lib/conversations/transport-access";
import { COURIER_NAMES, loadCourierAuth, readCourierAccounts } from "@/lib/couriers/accounts";
import { EXPRESS24_COUNTRIES } from "@/lib/couriers/express24";
import { attemptOutcome, cancelShipment, CITY_REQUIRED, createShipment, express24Cities, prepareShipment, readShipment, refreshShipment, resolveShipment, ShipmentError, shipmentReady } from "@/lib/couriers/shipments";

type Context = { params: Promise<{ id: string; orderId: string }> };
const noStore = { "Cache-Control": "private, no-store" };
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

async function open(request: Request, context: Context) {
  const { id: businessId, orderId } = await context.params;
  if (!isTransportId(orderId)) return { response: NextResponse.json({ error: "Porosia nuk u gjet." }, { status: 404 }) };
  const access = await transportAccess(businessId, request);
  if (!access) return { response: NextResponse.json({ error: "Forbidden" }, { status: 403 }) };
  return { businessId, orderId, userId: access.userId };
}
const failure = (error: unknown, fallback: string) =>
  NextResponse.json({ error: error instanceof ShipmentError ? error.message : fallback }, { status: error instanceof ShipmentError ? 409 : 503 });

/**
 * The order's parcel at its courier, or (with ?prepare) what a new parcel would carry, with the courier named by
 * ?courier when the business has more than one, and Express 24's countries and cities to choose from. Reads only.
 */
export async function GET(request: Request, context: Context) {
  const opened = await open(request, context);
  if ("response" in opened) return opened.response;
  const { businessId, orderId } = opened;
  try {
    const [accounts, shipment] = await Promise.all([readCourierAccounts(businessId), readShipment(businessId, orderId)]);
    if (!accounts.length) return NextResponse.json({ connected: false, shipment }, { headers: noStore });
    const couriers = accounts.map(a => ({ provider: a.provider, name: COURIER_NAMES[a.provider] }));
    const url = new URL(request.url);
    if (url.searchParams.has("prepare")) {
      const courier = url.searchParams.get("courier") || accounts[0].provider;
      const prepared = await prepareShipment(businessId, { orderId, courier, city: url.searchParams.get("city") ?? undefined, country: url.searchParams.get("country") ?? undefined,
        cashOnDelivery: url.searchParams.get("cod") ?? undefined, weight: url.searchParams.get("weight") ?? undefined, notes: url.searchParams.get("notes") ?? undefined });
      let cities: string[] | null = null;
      if (prepared.provider === "express24" && prepared.country) {
        const auth = await loadCourierAuth(businessId, "express24");
        cities = auth?.provider === "express24" ? await express24Cities(auth.auth, prepared.country).then(list => list.map(c => c.name)).catch(() => null) : null;
      }
      return NextResponse.json({ connected: true, couriers, shipment, preview: {
        provider: prepared.provider, lines: prepared.lines, cod: prepared.cod, weight: prepared.weight, updatedAt: prepared.updatedAt,
        ready: shipmentReady(prepared), city: prepared.provider === "express24" ? prepared.city : null, cities,
        country: prepared.provider === "express24" ? prepared.country : null, countries: prepared.provider === "express24" ? EXPRESS24_COUNTRIES.map(c => c.name) : null,
      } }, { headers: noStore });
    }
    return NextResponse.json({ connected: true, couriers, shipment }, { headers: noStore });
  } catch (error) { return failure(error, "Dërgesa nuk u lexua."); }
}

/**
 * create: the parcel the member reviewed (the request id is the attempt; the order must be as it was reviewed).
 * refresh: reads the tracking from the courier now. resolve: settles an unclear creation with the tracking code found
 * at the courier, or as not created. cancel: cancels an Express 24 parcel there and frees the order.
 */
export async function POST(request: Request, context: Context) {
  const opened = await open(request, context);
  if ("response" in opened) return opened.response;
  const { businessId, orderId, userId } = opened;
  const body = await request.json().catch(() => null) as Record<string, unknown> | null;
  const action = body?.action;
  try {
    if (action === "refresh") return NextResponse.json({ shipment: await refreshShipment(businessId, orderId) }, { headers: noStore });
    if (action === "cancel") return NextResponse.json({ shipment: await cancelShipment(businessId, orderId) }, { headers: noStore });
    if (action === "resolve") {
      const code = typeof body?.trackingCode === "string" ? body.trackingCode : null;
      return NextResponse.json({ shipment: await resolveShipment(businessId, orderId, code) }, { headers: noStore });
    }
    if (action !== "create") return NextResponse.json({ error: "Veprim i panjohur." }, { status: 400 });
    const requestId = typeof body?.requestId === "string" && uuid.test(body.requestId) ? body.requestId : null;
    if (!requestId) return NextResponse.json({ error: "Kërkesa nuk është e vlefshme." }, { status: 400 });
    const earlier = await attemptOutcome(businessId, orderId, requestId);
    if (earlier) return NextResponse.json({ outcome: earlier, shipment: await readShipment(businessId, orderId) }, { headers: noStore });
    const prepared = await prepareShipment(businessId, { orderId, courier: body?.courier, city: body?.city, country: body?.country, cashOnDelivery: body?.cashOnDelivery, weight: body?.weight, notes: body?.notes });
    if (!shipmentReady(prepared)) return NextResponse.json({ error: CITY_REQUIRED }, { status: 409 });
    if (typeof body?.updatedAt === "string" && body.updatedAt !== prepared.updatedAt)
      return NextResponse.json({ error: "Porosia ndryshoi që kur e pe. Rishiko dërgesën." }, { status: 409 });
    const outcome = await createShipment(businessId, userId, prepared, requestId);
    return NextResponse.json({ outcome, shipment: await readShipment(businessId, orderId) }, { status: outcome.state === "uncertain" ? 202 : 200, headers: noStore });
  } catch (error) { return failure(error, "Dërgesa nuk u krijua."); }
}
