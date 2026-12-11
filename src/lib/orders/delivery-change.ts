import { createServiceSupabase } from "@/lib/supabase/service";
import { activeFulfillment, areaLabel, fromWebsite, locationZone, quoteFulfillment, readOfferedFulfillment, DELIVERY_FIELDS, type FulfillmentConfig, type FulfillmentMethod } from "@/lib/fulfillment/config";
import { placeById, placeLabel, placesNamed, type Place } from "@/lib/places";
import { amendOrder, type DeliveryChoice } from "./amend";

/**
 * The Assistant's change of an order's delivery after it was placed (operation order.delivery): the method, its
 * zone, payment and details, from the business's configuration. The preview shows the fee and total the database
 * will compute; the change goes through the same writer as the order editor (begin_order_change), so an order on
 * the business website changes only when the website accepts it.
 */
export class DeliveryChangeError extends Error {}

type Input = Record<string, unknown>;
const same = (a: string, b: string) => a.trim().toLocaleLowerCase("sq") === b.trim().toLocaleLowerCase("sq");
/** A configured option named by its id or by its exact label (as the owner wrote it in the settings). */
function pick<T extends { id: string; label: string }>(options: T[], value: unknown): T | undefined {
  return typeof value === "string" ? options.find(o => o.id === value || same(o.label, value)) : undefined;
}
const money = (n: number | null | undefined, currency: string | null) => n === null || n === undefined ? "—" : `${Math.round(n * 100) / 100}${currency ? ` ${currency}` : ""}`;

export type PreparedDeliveryChange = {
  orderId: string; orderNumber: number | null; updatedAt: string; choice: DeliveryChoice;
  lines: { label: string; before: string; after: string }[];
};

function describe(method: FulfillmentMethod | string | null, zone: string | null, payment: string | null, fields: Record<string, unknown> | null) {
  const label = typeof method === "string" ? method : method?.label;
  if (!label) return "—";
  const details = Object.values(fields ?? {}).filter(v => typeof v === "string" && v.trim()).join(", ");
  return [label, zone, payment, details].filter(Boolean).join(" · ");
}

export async function prepareDeliveryChange(businessId: string, input: Input): Promise<PreparedDeliveryChange> {
  const number = typeof input.orderNumber === "number" ? input.orderNumber : typeof input.orderNumber === "string" ? Number(input.orderNumber.replace(/^#/, "")) : NaN;
  if (!Number.isSafeInteger(number) || number < 1) throw new DeliveryChangeError("Shkruaj numrin e porosisë (p.sh. 1003).");
  const db = createServiceSupabase();
  const { data: order, error } = await db.from("orders")
    .select("id,order_number,status,currency,total_amount,items_amount,fulfillment_fee,fulfillment,delivery,payment,customer:payload->customer,updated_at")
    .eq("business_id", businessId).eq("order_number", number).maybeSingle();
  if (error) throw new DeliveryChangeError("Porosia nuk u lexua. Provo përsëri.");
  if (!order) throw new DeliveryChangeError(`Porosia #${number} nuk u gjet.`);
  if (order.status === "pending_reconciliation") throw new DeliveryChangeError("Dërgimi i kësaj porosie te webi nuk është verifikuar ende. Kontrolloje para se ta ndryshosh.");
  let config: FulfillmentConfig | null;
  let website: string | null;
  try { const offered = await readOfferedFulfillment(businessId); config = activeFulfillment(offered.config); website = offered.website; }
  catch { throw new DeliveryChangeError("Dorëzimi dhe pagesa nuk u lexuan. Provo përsëri."); }
  if (website) throw new DeliveryChangeError(`Porositë i merr webi i biznesit (${website}): dorëzimi i kësaj porosie ndryshohet te webi.`);
  if (!config) throw new DeliveryChangeError("Biznesi nuk ka mënyra dorëzimi. Konfiguroji te Porositë → Cilësimet → Dorëzimi dhe pagesa.");
  // The website prices and keeps its own delivery (contract 2.1): an order's delivery changes there.
  if (fromWebsite(config)) throw new DeliveryChangeError("Dorëzimi i kësaj porosie vjen nga webi i biznesit: ndryshohet te webi.");
  const current = (order.fulfillment ?? null) as { method_id?: string; zone_id?: string | null; label?: string; zone?: string | null } | null;
  const currentPayment = (order.payment ?? null) as { method_id?: string; label?: string } | null;
  const method = input.method === undefined && current?.method_id ? config.methods.find(m => m.id === current.method_id) : pick(config.methods, input.method);
  if (!method) throw new DeliveryChangeError(`Zgjidh një nga mënyrat e dorëzimit: ${config.methods.map(m => m.label).join(", ")}.`);
  let zone = method.feeMode === "zone"
    ? input.zone === undefined && current?.method_id === method.id ? method.zones.find(z => z.id === current.zone_id) : pick(method.zones, input.zone)
    : undefined;
  if (method.feeMode === "zone" && !zone) throw new DeliveryChangeError(`Zgjidh zonën për ${method.label}: ${method.zones.map(z => z.label).join(", ")}.`);
  const payments = method.paymentIds.map(id => config!.payments.find(p => p.id === id)!).filter(Boolean);
  const payment = payments.length === 1 ? payments[0]
    : input.payment === undefined && currentPayment?.method_id ? payments.find(p => p.id === currentPayment.method_id) : pick(payments, input.payment);
  if (payments.length && !payment) throw new DeliveryChangeError(`Zgjidh pagesën për ${method.label}: ${payments.map(p => p.label).join(", ")}.`);
  // The method's details: what the change gives, else what the order already holds (its delivery, or its customer's city and address).
  const given = input.fields && typeof input.fields === "object" && !Array.isArray(input.fields) ? input.fields as Record<string, unknown> : {};
  if (Object.keys(given).some(k => !(DELIVERY_FIELDS as readonly string[]).includes(k))) throw new DeliveryChangeError(`Fushat e dorëzimit janë: ${DELIVERY_FIELDS.join(", ")}.`);
  const held = { ...((order.customer ?? {}) as Record<string, unknown>), ...((order.delivery ?? {}) as Record<string, unknown>) };
  const fields: Record<string, string> = {};
  for (const f of method.customerFields) {
    const value = [given[f.key], held[f.key]].find(v => typeof v === "string" && v.trim()) as string | undefined;
    if (value) fields[f.key] = value.trim().slice(0, 500);
    else if (f.required) throw new DeliveryChangeError(`${method.label} kërkon edhe: ${f.key}.`);
  }
  // A fee by destination: the place is the one the change names (an exact name from the list), else the order's own.
  let place: Place | null = null;
  if (method.feeMode === "location") {
    const heldPlace = placeById((held.place as { id?: unknown } | undefined)?.id);
    const named = typeof given.city === "string" && given.city.trim() ? placesNamed(given.city) : heldPlace ? [heldPlace] : placesNamed(String(held.city ?? ""));
    if (named.length > 1) throw new DeliveryChangeError(`“${String(given.city ?? held.city)}” gjendet në disa vende: ${named.slice(0, 6).map(placeLabel).join("; ")}. Shkruaj njërin prej tyre.`);
    if (!named.length) throw new DeliveryChangeError(`${method.label} e llogarit tarifën sipas qytetit: shkruaj qytetin ose fshatin e dërgesës si te lista (p.sh. “Kashar” ose “Ishëm”).`);
    place = named[0];
    fields.city = placeLabel(place);
    zone = locationZone(method, config.origin, place.id) ?? undefined;
    if (!zone) throw new DeliveryChangeError(`${method.label} nuk ka tarifë për ${placeLabel(place)}. Shtoje te Porositë → Cilësimet → Dorëzimi dhe pagesa.`);
  }
  const items = Number(order.items_amount ?? order.total_amount ?? 0);
  const currency = typeof order.currency === "string" ? order.currency : null;
  const fee = quoteFulfillment(method, zone?.id ?? null, items, currency);
  if (fee === null) throw new DeliveryChangeError(`${method.label} nuk ka tarifë në ${currency ?? "monedhën e porosisë"}. Shtoje te Porositë → Cilësimet → Dorëzimi dhe pagesa.`);
  const before = describe(current?.label ?? null, current?.zone ?? null, currentPayment?.label ?? null, (order.delivery ?? order.customer) as Record<string, unknown> | null);
  const after = describe(method, zone?.area ? areaLabel(zone.area) : zone?.label ?? null, payment?.label ?? null, fields);
  const oldFee = order.fulfillment_fee === null ? null : Number(order.fulfillment_fee);
  if (before === after && oldFee === fee) throw new DeliveryChangeError("Porosia e ka tashmë këtë dorëzim.");
  return {
    orderId: order.id, orderNumber: order.order_number ?? null, updatedAt: String(order.updated_at),
    choice: { methodId: method.id, zoneId: zone?.id ?? null, paymentId: payment?.id ?? null, fields,
      ...(place ? { place: { id: place.id, name: place.name, municipality: place.municipality, country: place.country } } : {}) },
    lines: [
      { label: "Dorëzimi", before, after },
      { label: "Tarifa e dërgesës", before: money(oldFee, currency), after: money(fee, currency) },
      { label: "Totali", before: money(Number(order.total_amount), currency), after: money(items + fee, currency) },
    ],
  };
}

/** Applies a prepared change once (the request id is the change id: a retry never changes the order twice). */
export async function applyDeliveryChange(businessId: string, userId: string, prepared: PreparedDeliveryChange, changeId: string) {
  // What the owner confirmed must still be what applies: the order, its delivery, fee and total as previewed.
  let fresh: PreparedDeliveryChange | null = null;
  try {
    fresh = await prepareDeliveryChange(businessId, { orderNumber: prepared.orderNumber, method: prepared.choice.methodId, zone: prepared.choice.zoneId ?? undefined,
      payment: prepared.choice.paymentId ?? undefined, fields: prepared.choice.fields });
  } catch (error) {
    // Already applied by an earlier attempt with this id: the writer returns that change again.
    if (!(error instanceof DeliveryChangeError && error.message === "Porosia e ka tashmë këtë dorëzim.")) throw error;
  }
  if (fresh && (fresh.orderId !== prepared.orderId || fresh.updatedAt !== prepared.updatedAt || JSON.stringify(fresh.lines) !== JSON.stringify(prepared.lines)))
    throw new DeliveryChangeError("Porosia ose Dorëzimi dhe pagesa ndryshuan që kur u përgatit propozimi. Kërkoje përsëri.");
  const outcome = await amendOrder({ businessId, userId, orderId: prepared.orderId, changeId, changes: { fulfillment: prepared.choice } });
  const name = prepared.orderNumber ? `#${prepared.orderNumber}` : "e porosisë";
  if (outcome.ok) return { message: `Dorëzimi i porosisë ${name} u ndryshua.${outcome.change.external ? " Webi i biznesit e pranoi." : ""}`, path: "orders" };
  if (outcome.status === 202) return { message: outcome.error, path: "orders" };
  throw new DeliveryChangeError(outcome.error);
}
