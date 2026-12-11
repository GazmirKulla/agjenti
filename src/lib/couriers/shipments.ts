import { createServiceSupabase } from "@/lib/supabase/service";
import { placeById, type CountryCode } from "@/lib/places";
import { recordSystem } from "@/lib/tracking/system-events";
import { COURIER_NAMES, isCourierProvider, loadCourierAuth, readCourierAccounts, type CourierAuth, type CourierProvider } from "./accounts";
import {
  createElitePostPackage, ELITE_POST_CURRENCIES, ELITE_POST_PARCEL, ELITE_POST_STATUS_PICK_UP, ElitePostError,
  readElitePostTracking, setElitePostStatus, type ElitePostPackage, type ElitePostTrackingEntry,
} from "./elite-post";
import {
  cancelExpress24Package, createExpress24Package, EXPRESS24_COUNTRIES, EXPRESS24_CURRENCIES, EXPRESS24_DEFAULT_COUNTRY, Express24Error,
  readExpress24Cities, readExpress24Label, readExpress24Status, type Express24Auth, type Express24City, type Express24Shipment,
} from "./express24";
import { express24LabelHtml } from "./express24-label";

/**
 * The parcel of an order at one of the business's couriers (Elite Post, Express 24): prepared from the order as it was
 * saved (recipient, address, cash to collect), created once (begin_order_shipment / finish_order_shipment), then
 * tracked through the courier's notices (Elite Post) or a refresh. Orders on the business website are shipped by the
 * website, never from here.
 */
export class ShipmentError extends Error {}

export type ShipmentState = "sending" | "created" | "failed" | "uncertain";
export type ShipmentView = {
  provider: CourierProvider; courier: string; state: ShipmentState; trackingCode: string | null; trackingUrl: string | null; cod: number; currency: string | null; error: string | null;
  status: { id: number | null; label: string | null; at: string | null } | null; createdAt: string;
  events: { statusId: number | null; label: string | null; notes: string | null; at: string }[];
};
type PreparedBase = {
  orderId: string; orderNumber: number; updatedAt: string; cod: number; currency: string | null; weight: number; notes: string | null;
  lines: { label: string; value: string }[];
};
/**
 * Express 24: `country` and `city` are its own, as it names them; null until one is chosen (the parcel is not ready).
 * The package has no external_id yet: that is the attempt's, added when it is sent.
 */
export type PreparedShipment = PreparedBase & (
  | { provider: "elite_post"; package: ElitePostPackage }
  | { provider: "express24"; package: Express24Shipment; country: string | null; city: string | null; orderCity: string | null; orderCountry: string | null });

/** Whether the parcel can be created as prepared: an Express 24 parcel needs one of its countries and cities. */
export const shipmentReady = (prepared: PreparedShipment) => prepared.provider !== "express24" || Boolean(prepared.country && prepared.city);
/** Express 24 parcels that wait for a city say so instead of being created. */
export const CITY_REQUIRED = "Zgjidh shtetin dhe qytetin nga lista e Express 24.";

type Input = Record<string, unknown>;
const textOf = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const money = (n: number, currency: string | null) => `${Math.round(n * 100) / 100}${currency ? ` ${currency}` : ""}`;
const STALE_MS = 2 * 60_000;

/** The shipment of an order as staff and the customer agent see it; a send that stopped mid-way counts as uncertain. */
function viewOf(row: Record<string, unknown>, events: Record<string, unknown>[] = [], now = Date.now()): ShipmentView {
  const stale = row.state === "sending" && Date.parse(String(row.updated_at)) < now - STALE_MS;
  const statusId = typeof row.carrier_status_id === "number" ? row.carrier_status_id : null;
  const label = textOf(row.carrier_status_label);
  const provider: CourierProvider = isCourierProvider(row.provider) ? row.provider : "elite_post";
  return {
    provider, courier: COURIER_NAMES[provider], state: stale ? "uncertain" : row.state as ShipmentState,
    trackingCode: textOf(row.tracking_code), trackingUrl: textOf(row.tracking_url),
    cod: Number(row.cod_amount ?? 0), currency: textOf(row.currency), error: textOf(row.error),
    status: statusId !== null || label ? { id: statusId, label, at: textOf(row.carrier_status_at) } : null,
    createdAt: String(row.created_at),
    events: events.map(e => ({ statusId: typeof e.status_id === "number" ? e.status_id : null, label: textOf(e.label), notes: textOf(e.notes), at: String(e.occurred_at) })),
  };
}

const shipmentColumns = "id,order_id,provider,state,tracking_code,tracking_url,cod_amount,currency,error,carrier_status_id,carrier_status_label,carrier_status_at,created_at,updated_at,request_id";

/** The order's shipment with its tracking history (newest first), or null. The caller checked access. */
export async function readShipment(businessId: string, orderId: string): Promise<ShipmentView | null> {
  const db = createServiceSupabase();
  const { data, error } = await db.from("order_shipments").select(shipmentColumns).eq("business_id", businessId).eq("order_id", orderId).maybeSingle();
  if (error) throw new ShipmentError("Dërgesa nuk u lexua. Provo përsëri.");
  if (!data) return null;
  const { data: events } = await db.from("order_shipment_events").select("status_id,label,notes,occurred_at").eq("shipment_id", data.id).order("occurred_at", { ascending: false }).limit(50);
  return viewOf(data, events ?? []);
}

/** The latest shipment state of each of these orders (for lists and the customer agent). */
export async function readShipments(businessId: string, orderIds: string[]) {
  const found = new Map<string, ShipmentView>();
  if (!orderIds.length) return found;
  const { data, error } = await createServiceSupabase().from("order_shipments").select(shipmentColumns).eq("business_id", businessId).in("order_id", orderIds);
  if (error) throw new ShipmentError("Dërgesat nuk u lexuan.");
  for (const row of data ?? []) found.set(String(row.order_id), viewOf(row));
  return found;
}

const CITY_TTL_MS = 6 * 3600_000;
const cityLists = new Map<string, { at: number; cities: Express24City[] }>();
/** Express 24's cities in this country for this account, kept in memory for a few hours. */
export async function express24Cities(auth: Express24Auth, country = EXPRESS24_DEFAULT_COUNTRY): Promise<Express24City[]> {
  const key = `${auth.accountId}\n${auth.keyId}\n${country}`;
  const kept = cityLists.get(key);
  if (kept && Date.now() - kept.at < CITY_TTL_MS) return kept.cities;
  const cities = await readExpress24Cities(auth, country);
  if (cities.length) cityLists.set(key, { at: Date.now(), cities });
  return cities;
}
/** Express 24's own name for each country of the place list. */
const EXPRESS24_COUNTRY_OF: Record<CountryCode, string> = { AL: "Shqipëri", XK: "Kosovë", MK: "Maqedoni" };
/** A place name compared without case, accents or extra spaces (Tiranë = tirane). A format rule, not a reading of meaning. */
const placeKey = (text: string) => text.normalize("NFD").replace(/\p{M}/gu, "").toLocaleLowerCase("sq").replace(/\s+/g, " ").trim();
/** The courier's spelling of this city, when it names the same place exactly; otherwise null. */
export function matchCity(city: string | null, cities: string[]) {
  if (!city) return null;
  const key = placeKey(city);
  return cities.find(name => placeKey(name) === key) ?? null;
}

/** The courier this parcel goes with: the one named, or the business's only one. */
async function courierFor(businessId: string, provider: unknown): Promise<CourierAuth> {
  if (provider !== undefined && provider !== null && provider !== "" && !isCourierProvider(provider)) throw new ShipmentError("Korrieri nuk njihet.");
  let courier: CourierAuth | null;
  try {
    courier = await loadCourierAuth(businessId, isCourierProvider(provider) ? provider : undefined);
    if (!courier && !isCourierProvider(provider)) {
      const accounts = await readCourierAccounts(businessId);
      if (accounts.length > 1) throw new ShipmentError(`Zgjidh korrierin: ${accounts.map(a => COURIER_NAMES[a.provider]).join(" ose ")}.`);
    }
  } catch (error) {
    if (error instanceof ShipmentError) throw error;
    throw new ShipmentError("Llogaria e korrierit nuk u lexua. Provo përsëri.");
  }
  if (!courier) throw new ShipmentError(isCourierProvider(provider)
    ? `Biznesi nuk ka lidhur ${COURIER_NAMES[provider]}. Lidhe te Porositë → Cilësimet → Dorëzimi dhe pagesa.`
    : "Biznesi nuk ka lidhur një korrier. Lidhe te Porositë → Cilësimet → Dorëzimi dhe pagesa.");
  return courier;
}

/**
 * The parcel for an order, from what the order holds: the recipient and address it was saved with, the cash the
 * courier collects (the total when the customer pays on delivery, nothing when paid otherwise, or what staff state),
 * and the account's usual weight. Shows what will be sent; sends nothing. `courier` names the account when the
 * business has more than one; `city` is the Express 24 city chosen by staff.
 */
export async function prepareShipment(businessId: string, input: Input): Promise<PreparedShipment> {
  const number = typeof input.orderNumber === "number" ? input.orderNumber : typeof input.orderNumber === "string" ? Number(input.orderNumber.replace(/^#/, "")) : NaN;
  const byId = typeof input.orderId === "string" && /^[0-9a-f-]{36}$/i.test(input.orderId) ? input.orderId : null;
  if (!byId && (!Number.isSafeInteger(number) || number < 1)) throw new ShipmentError("Shkruaj numrin e porosisë (p.sh. 1003).");
  const courier = await courierFor(businessId, input.courier);
  const name = COURIER_NAMES[courier.provider];
  const db = createServiceSupabase();
  const query = db.from("orders")
    .select("id,order_number,status,external_system,currency,total_amount,payment,delivery,fulfillment,customer:payload->customer,customers(display_name,phone),order_items(quantity,products(name)),updated_at")
    .eq("business_id", businessId);
  const { data: order, error } = await (byId ? query.eq("id", byId) : query.eq("order_number", number)).maybeSingle();
  if (error) throw new ShipmentError("Porosia nuk u lexua. Provo përsëri.");
  if (!order) throw new ShipmentError(byId ? "Porosia nuk u gjet." : `Porosia #${number} nuk u gjet.`);
  if (order.external_system) throw new ShipmentError("Kjo porosi është te webi i biznesit: dërgesën e krijon webi, jo Agjenti.");
  if (order.status !== "confirmed" && order.status !== "submitted") throw new ShipmentError("Dërgesa krijohet vetëm për një porosi të regjistruar.");
  const fulfillment = (order.fulfillment ?? null) as { kind?: string } | null;
  if (fulfillment?.kind && fulfillment.kind !== "courier") throw new ShipmentError("Kjo porosi nuk dërgohet me korrier (mënyra e saj e dorëzimit është tjetër).");
  const { data: existing } = await db.from("order_shipments").select("provider,state,updated_at,tracking_code").eq("order_id", order.id).maybeSingle();
  if (existing) {
    const state = viewOf({ ...existing, created_at: "" }).state;
    if (state === "created") throw new ShipmentError(`Porosia e ka tashmë dërgesën ${existing.tracking_code}.`);
    if (state === "uncertain") throw new ShipmentError(`Krijimi i mëparshëm i dërgesës nuk mori përgjigje të qartë. Kontrolloje te ${courierOf(existing.provider)} dhe shëno kodin ose që nuk u krijua, para se ta provosh sërish.`);
    if (state === "sending") throw new ShipmentError("Dërgesa e kësaj porosie po krijohet tani.");
  }

  const delivery = { ...((order.customer ?? {}) as Record<string, unknown>), ...((order.delivery ?? {}) as Record<string, unknown>) };
  const customer = order.customers as unknown as { display_name: string | null; phone: string | null } | null;
  const recipient = textOf(delivery.name) ?? textOf(customer?.display_name);
  const phone = textOf(delivery.phone) ?? textOf(customer?.phone);
  const address = textOf(delivery.address);
  const city = textOf(delivery.city);
  // The customer's place from the list, when the order was priced by destination: its own name goes to the courier.
  const known = placeById((delivery.place as { id?: unknown } | undefined)?.id);
  const missing = [!recipient && "emri", !phone && "telefoni", !address && "adresa"].filter(Boolean);
  if (missing.length) throw new ShipmentError(`Porosisë i mungon ${missing.join(", ")} i marrësit. Plotësoje te porosia para dërgesës.`);

  const currency = textOf(order.currency);
  const total = Number(order.total_amount ?? 0);
  const payment = (order.payment ?? null) as { kind?: string } | null;
  let cod: number;
  if (input.cashOnDelivery !== undefined && input.cashOnDelivery !== null && input.cashOnDelivery !== "") {
    cod = Number(input.cashOnDelivery);
    if (!Number.isFinite(cod) || cod < 0 || cod > 10_000_000) throw new ShipmentError("Shuma që mbledh korrieri duhet të jetë 0 ose më shumë.");
  } else if (payment?.kind === "cash_on_delivery") cod = total;
  else if (payment?.kind) cod = 0;
  else throw new ShipmentError(`Porosia nuk ka mënyrë pagese të ruajtur: shkruaj sa mbledh korrieri (totali është ${money(total, currency)}; 0 nëse është paguar).`);
  cod = Math.round(cod * 100) / 100;
  if (cod > 0 && courier.provider === "elite_post" && !(currency && ELITE_POST_CURRENCIES[currency])) throw new ShipmentError("Elite Post mbledh para vetëm në ALL, EUR ose USD.");
  if (cod > 0 && courier.provider === "express24" && !(currency && EXPRESS24_CURRENCIES[currency])) throw new ShipmentError("Express 24 mbledh para vetëm në lekë (ALL) ose euro (EUR).");

  const weight = input.weight === undefined || input.weight === null || input.weight === "" ? courier.settings.weight : Number(input.weight);
  if (!Number.isFinite(weight) || weight <= 0 || weight > 30) throw new ShipmentError("Pesha duhet të jetë mbi 0 dhe deri në 30 kg.");
  const items = (order.order_items ?? []) as unknown as { quantity: number | null; products: { name: string | null } | null }[];
  const quantity = Math.max(1, items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0));
  const productNames = [...new Set(items.map(item => textOf(item.products?.name)).filter((n): n is string => Boolean(n)))];
  const notes = textOf(input.notes) ?? textOf(delivery.note);
  const email = textOf(delivery.email);
  const roundedWeight = Math.round(weight * 100) / 100;
  const base = { orderId: order.id, orderNumber: order.order_number, updatedAt: String(order.updated_at), cod, currency, weight: roundedWeight, notes };
  const lines = (place: string) => [
    { label: "Korrieri", value: name },
    { label: "Marrësi", value: `${recipient!.slice(0, 120)} · ${phone!.slice(0, 40)}` },
    { label: "Adresa", value: [place, address].filter(Boolean).join(", ") },
    { label: "Mbledh korrieri", value: cod > 0 ? money(cod, currency) : "Asgjë (e paguar)" },
    { label: "Pesha", value: `${roundedWeight} kg · ${quantity} copë` },
    ...(notes ? [{ label: "Shënim për korrierin", value: notes }] : []),
  ];

  if (courier.provider === "express24") {
    // The country: the one chosen, else the order's when Express 24 names it the same, else Albania for an order
    // without one. An order whose country Express 24 does not name the same waits for a choice.
    const countries = EXPRESS24_COUNTRIES;
    const orderCountry = known ? EXPRESS24_COUNTRY_OF[known.country] : textOf(delivery.country);
    const chosenCountry = textOf(input.country);
    const byName = (value: string) => { const name = matchCity(value, countries.map(c => c.name)); return countries.find(c => c.name === name) ?? null; };
    const country = byName(chosenCountry ?? orderCountry ?? EXPRESS24_DEFAULT_COUNTRY);
    if (chosenCountry && !country) throw new ShipmentError(`Express 24 dërgon këtu vetëm në: ${countries.map(c => c.name).join(", ")}.`);
    let cities: Express24City[] = [];
    if (country) {
      try { cities = await express24Cities(courier.auth, country.name); }
      catch (cause) { throw new ShipmentError(cause instanceof Error ? cause.message : "Qytetet e Express 24 nuk u lexuan."); }
    }
    const chosen = textOf(input.city);
    const names = cities.map(c => c.name);
    // Its unit's name first (Kashar), then its municipality's (Tiranë), when Express 24 names one the same.
    const placeName = chosen ? matchCity(chosen, names) : known ? matchCity(known.name, names) ?? matchCity(known.municipality, names) : matchCity(city, names);
    if (chosen && country && !placeName) throw new ShipmentError("Qyteti nuk është në listën e Express 24.");
    const place = placeName ? cities.find(c => c.name === placeName)! : null;
    const info = [notes, productNames.length ? productNames.join(", ") : null].filter(Boolean).join(" · ").slice(0, 2000);
    const pkg: Express24Shipment = {
      recipient: { name: recipient!.slice(0, 180), phone: phone!.slice(0, 40), address: address!.slice(0, 500) },
      destination: { country_id: country?.id ?? 0, city_id: place?.id ?? 0 },
      package: { weight: String(roundedWeight), value: { amount: String(cod), currency: EXPRESS24_CURRENCIES[currency ?? ""] ?? "L" },
        can_open: courier.settings.canOpen, fragile: courier.settings.fragile, express: false, exchange: false },
      ...(info ? { notes: info } : {}),
    };
    const where = place ? [place.name, country && country.name !== EXPRESS24_DEFAULT_COUNTRY ? country.name : null].filter(Boolean).join(", ")
      : !country ? `${[city, orderCountry].filter(Boolean).join(", ")} (zgjidh shtetin e Express 24)` : city ? `${city} (zgjidh qytetin e Express 24)` : "Zgjidh qytetin e Express 24";
    return { ...base, provider: "express24", package: pkg, country: country?.name ?? null, city: place?.name ?? null, orderCity: city, orderCountry, lines: lines(where) };
  }

  const pkg: ElitePostPackage = {
    consignee_full_name: recipient!.slice(0, 120), consignee_cell_phone: phone!.slice(0, 40), consignee_address: address!.slice(0, 300),
    // Elite Post's zone: the place's own name (Kashar, Ishëm), not the label with its municipality.
    ...(known ? { consignee_zone_name: known.name.slice(0, 120) } : city ? { consignee_zone_name: city.slice(0, 120) } : {}), ...(email ? { consignee_email: email.slice(0, 200) } : {}),
    package_type_id: ELITE_POST_PARCEL, weight: roundedWeight, quantity,
    consignee_has_payment: cod > 0, ...(cod > 0 ? { consignee_payment_amount: cod, consignee_payment_currency_id: ELITE_POST_CURRENCIES[currency!] } : {}),
    invoice_number: String(order.order_number), ...(productNames.length ? { description: productNames.join(", ").slice(0, 200) } : {}),
    ...(notes ? { r_notes: notes.slice(0, 300) } : {}), can_be_opened_on_delivery: courier.settings.canOpen, include_tracking_url: true,
  };
  return { ...base, provider: "elite_post", package: pkg, lines: lines(city ?? "") };
}

const courierOf = (provider: unknown) => COURIER_NAMES[isCourierProvider(provider) ? provider : "elite_post"];

/** The business's Elite Post shipment with this tracking code (matched without case), or null when it has none. */
export async function findElitePostShipment(businessId: string, trackingCode: string): Promise<string | null> {
  const { data, error } = await createServiceSupabase().from("order_shipments").select("id").eq("business_id", businessId).eq("provider", "elite_post")
    .ilike("tracking_code", trackingCode.replace(/[%_\\]/g, "\\$&")).maybeSingle();
  if (error) throw new ShipmentError("Dërgesa nuk u lexua.");
  return data?.id ?? null;
}

/**
 * Keeps tracking entries (each once) and the newest as the shipment's status. An older entry never replaces a newer
 * status; a shipment without a status takes it whatever its time (a parcel sent again after a cancel keeps the
 * cancel's time, which is not a status of the new parcel).
 */
export async function recordTracking(shipmentId: string, entries: ElitePostTrackingEntry[], source: "webhook" | "refresh" | "create") {
  if (!entries.length) return;
  const db = createServiceSupabase();
  // Express 24's old API gave no status ids: the same entry read again with its id replaces the copy without one.
  for (const e of entries.filter(entry => entry.statusId !== null && entry.label)) {
    const replaced = await db.from("order_shipment_events").delete().eq("shipment_id", shipmentId).is("status_id", null).eq("occurred_at", e.occurredAt).eq("label", e.label!);
    if (replaced.error) throw new ShipmentError("Gjurmimi nuk u ruajt.");
  }
  const kept = await db.from("order_shipment_events").upsert(entries.map(e => ({ shipment_id: shipmentId, status_id: e.statusId, label: e.label, notes: e.notes, occurred_at: e.occurredAt, source })),
    { onConflict: "shipment_id,occurred_at,status_id,label", ignoreDuplicates: true });
  if (kept.error) throw new ShipmentError("Gjurmimi nuk u ruajt.");
  const latest = [...entries].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
  const updated = await db.from("order_shipments").update({ carrier_status_id: latest.statusId, carrier_status_label: latest.label, carrier_status_at: latest.occurredAt, updated_at: new Date().toISOString() })
    .eq("id", shipmentId).or(`carrier_status_at.is.null,carrier_status_at.lte.${latest.occurredAt},and(carrier_status_id.is.null,carrier_status_label.is.null)`);
  if (updated.error) throw new ShipmentError("Gjurmimi nuk u ruajt.");
}

export type ShipmentOutcome = { state: ShipmentState; trackingCode: string | null; trackingUrl: string | null; message: string; warning?: string };
type Created = { trackingCode: string; trackingUrl: string | null; statusId: number | null; statusLabel: string | null };
const uncertainOf = (cause: unknown) => !(cause instanceof ElitePostError || cause instanceof Express24Error) || cause.uncertain;
const track = (point: string, businessId: string, provider: CourierProvider, ref?: string) =>
  recordSystem("system.courier_shipment", point, { businessId, reason: provider, ref }).catch(() => undefined);

/** The account the parcel is created with: the prepared courier's, as connected now. */
async function connected(businessId: string, provider: CourierProvider) {
  const courier = await loadCourierAuth(businessId, provider).catch(() => null);
  if (!courier) throw new ShipmentError(`Biznesi nuk ka lidhur ${COURIER_NAMES[provider]}.`);
  return courier;
}

/**
 * Creates the parcel once. The request id is the attempt: the same id again returns that attempt's outcome. A clear
 * refusal frees the order to try again; no clear answer leaves it uncertain until staff settle it.
 */
export async function createShipment(businessId: string, userId: string, prepared: PreparedShipment, requestId: string): Promise<ShipmentOutcome> {
  if (!shipmentReady(prepared)) throw new ShipmentError(CITY_REQUIRED);
  const db = createServiceSupabase();
  const courier = await connected(businessId, prepared.provider);
  const courierName = COURIER_NAMES[courier.provider];
  const { data: begun, error } = await db.rpc("begin_order_shipment", { p_business: businessId, p_order: prepared.orderId, p_account: courier.accountId,
    p_request: requestId, p_package: prepared.package, p_cod: prepared.cod, p_currency: prepared.currency, p_user: userId });
  if (error) throw new ShipmentError(beginError(error.message, courierName));
  const shipment = begun as { id: string; replay: boolean };
  const name = `#${prepared.orderNumber}`;
  if (shipment.replay) {
    const view = await readShipment(businessId, prepared.orderId);
    return { state: view?.state ?? "uncertain", trackingCode: view?.trackingCode ?? null, trackingUrl: view?.trackingUrl ?? null,
      message: view?.state === "created" ? `Dërgesa e porosisë ${name} u krijua: ${view.trackingCode}.` : "Kjo kërkesë është dërguar tashmë. Rifresko porosinë." };
  }
  const finish = (state: "created" | "failed" | "uncertain", values: { tracking?: string; url?: string | null; error?: string; statusId?: number | null; statusLabel?: string | null }) =>
    db.rpc("finish_order_shipment", { p_shipment: shipment.id, p_request: requestId, p_state: state, p_tracking: values.tracking ?? null, p_url: values.url ?? null,
      p_error: values.error ?? null, p_status_id: values.statusId ?? null, p_status_label: values.statusLabel ?? null });
  let created: Created;
  try {
    // Express 24 knows the attempt by external_id (the order number with the attempt's id: a parcel sent again after a
    // cancel is a new one) and a retry of the same bytes by the request id.
    created = courier.provider === "express24" && prepared.provider === "express24"
      ? await createExpress24Package(courier.auth, prepared.package, { externalId: `${prepared.orderNumber}-${requestId.slice(0, 8)}`, idempotencyKey: requestId })
      : courier.provider === "elite_post" && prepared.provider === "elite_post" ? await createElitePostPackage(courier.auth, prepared.package)
      : (() => { throw new ElitePostError("Korrieri ndryshoi.", null, false); })();
  } catch (cause) {
    const uncertain = uncertainOf(cause);
    const message = cause instanceof Error ? cause.message : "Gabim i panjohur.";
    await finish(uncertain ? "uncertain" : "failed", { error: message });
    await track(uncertain ? "uncertain" : "refused", businessId, courier.provider, shipment.id);
    if (uncertain) return { state: "uncertain", trackingCode: null, trackingUrl: null,
      message: `${courierName} nuk dha përgjigje të qartë për porosinë ${name}. Mos e ridërgo: kontrollo te ${courierName} nëse pakoja u krijua dhe shëno kodin te porosia.` };
    throw new ShipmentError(`${courierName} nuk e krijoi dërgesën: ${message}`);
  }
  const { data: finished } = await finish("created", { tracking: created.trackingCode, url: created.trackingUrl, statusId: created.statusId, statusLabel: created.statusLabel });
  await track("created", businessId, courier.provider, shipment.id);
  const warnings: string[] = [];
  if (finished !== true) warnings.push(`Pakoja u krijua (${created.trackingCode}) por kodi nuk u ruajt te porosia: shënoje me dorë.`);
  if (courier.provider === "elite_post") {
    try {
      await setElitePostStatus(courier.auth, created.trackingCode, ELITE_POST_STATUS_PICK_UP, "Gati për pick up");
    } catch (cause) { warnings.push(`Statusi «Për pick up» nuk u vendos: ${cause instanceof Error ? cause.message : "gabim"}.`); }
  }
  return { state: "created", trackingCode: created.trackingCode, trackingUrl: created.trackingUrl,
    message: `Dërgesa e porosisë ${name} u krijua te ${courierName}: ${created.trackingCode}.`, ...(warnings.length ? { warning: warnings.join(" ") } : {}) };
}
function beginError(code: string, courierName: string) {
  const known: Record<string, string> = {
    order_not_found: "Porosia nuk u gjet.", order_on_website: "Kjo porosi është te webi i biznesit: dërgesën e krijon webi.",
    order_not_shippable: "Dërgesa krijohet vetëm për një porosi të regjistruar.", courier_not_connected: `Biznesi nuk ka lidhur ${courierName}.`,
    invalid_shipment: "Të dhënat e dërgesës nuk janë të vlefshme.", shipment_exists: "Porosia e ka tashmë një dërgesë.",
    shipment_uncertain: "Krijimi i mëparshëm i dërgesës nuk mori përgjigje të qartë. Kontrolloje te korrieri para se ta provosh sërish.",
  };
  return known[code] ?? "Dërgesa nuk u nis. Provo përsëri.";
}

type ShipmentRow = { id: string; provider: string; tracking_code: string | null; state: string };
async function shipmentRow(businessId: string, orderId: string) {
  const { data, error } = await createServiceSupabase().from("order_shipments").select("id,provider,tracking_code,state")
    .eq("business_id", businessId).eq("order_id", orderId).maybeSingle();
  if (error) throw new ShipmentError("Dërgesa nuk u lexua. Provo përsëri.");
  return data as ShipmentRow | null;
}
const providerOf = (row: { provider: string }): CourierProvider => isCourierProvider(row.provider) ? row.provider : "elite_post";

/** The parcel's tracking at its courier now, or null when the courier does not know the code. */
async function readTracking(courier: CourierAuth, code: string): Promise<ElitePostTrackingEntry[] | null> {
  if (courier.provider === "express24") return readExpress24Status(courier.auth, code);
  const found = await readElitePostTracking(courier.auth, [code]);
  return found.has(code.toLowerCase()) ? found.get(code.toLowerCase()) ?? [] : null;
}

/** Reads the parcel's tracking from its courier now and keeps it. */
export async function refreshShipment(businessId: string, orderId: string): Promise<ShipmentView | null> {
  const row = await shipmentRow(businessId, orderId);
  if (!row?.tracking_code || row.state !== "created") return readShipment(businessId, orderId);
  const provider = providerOf(row);
  const courier = await connected(businessId, provider);
  let entries: ElitePostTrackingEntry[];
  try { entries = await readTracking(courier, row.tracking_code) ?? []; }
  catch (cause) {
    await track("tracking_failed", businessId, provider, row.id);
    throw new ShipmentError(cause instanceof Error ? cause.message : "Gjurmimi nuk u lexua.");
  }
  await track("tracked", businessId, provider, row.id);
  await recordTracking(row.id, entries, "refresh");
  return readShipment(businessId, orderId);
}

/** Days after its creation that a parcel's tracking is still read on its own; later only staff refresh it. */
export const TRACKING_DAYS = 30;

/**
 * The background check: reads the tracking of every created parcel of the last TRACKING_DAYS, the least recently
 * updated first, until the time budget runs out. A parcel whose courier cannot be read is counted and left for the
 * next run (refreshShipment records the failure).
 */
export async function refreshOpenShipments({ budgetMs, now = Date.now() }: { budgetMs: number; now?: number }) {
  const { data, error } = await createServiceSupabase().from("order_shipments").select("business_id,order_id").eq("state", "created")
    .not("tracking_code", "is", null).gte("created_at", new Date(now - TRACKING_DAYS * 86_400_000).toISOString())
    .order("updated_at", { ascending: true }).limit(200);
  if (error) throw new Error("shipments_unavailable");
  const rows = (data ?? []) as { business_id: string; order_id: string }[];
  const summary = { open: rows.length, refreshed: 0, failed: 0, skipped: 0 };
  const started = Date.now();
  for (const row of rows) {
    if (Date.now() - started > budgetMs) { summary.skipped++; continue; }
    try { await refreshShipment(row.business_id, row.order_id); summary.refreshed++; }
    catch { summary.failed++; }
  }
  return summary;
}

/**
 * Staff settle a parcel whose creation got no clear answer: with the tracking code they found at the courier (which
 * must exist there), or as not created, which lets the order be shipped again.
 */
export async function resolveShipment(businessId: string, orderId: string, trackingCode: string | null): Promise<ShipmentView | null> {
  const code = trackingCode?.trim() || null;
  if (code && !/^[A-Za-z0-9_.-]{3,100}$/.test(code)) throw new ShipmentError("Kodi i gjurmimit nuk është i vlefshëm.");
  let entries: ElitePostTrackingEntry[] = [];
  if (code) {
    const row = await shipmentRow(businessId, orderId);
    if (!row) throw new ShipmentError("Porosia nuk ka dërgesë.");
    const provider = providerOf(row);
    const courier = await connected(businessId, provider);
    let found: ElitePostTrackingEntry[] | null;
    try { found = await readTracking(courier, code); }
    catch (cause) { throw new ShipmentError(cause instanceof Error ? cause.message : `Kodi nuk u kontrollua te ${COURIER_NAMES[provider]}.`); }
    if (!found) throw new ShipmentError(`${COURIER_NAMES[provider]} nuk e njeh këtë kod gjurmimi për këtë llogari.`);
    entries = found;
  }
  const { data, error } = await createServiceSupabase().rpc("resolve_order_shipment", { p_business: businessId, p_order: orderId, p_tracking: code, p_url: null });
  if (error) throw new ShipmentError(error.message === "shipment_not_uncertain" ? "Kjo dërgesë nuk është në pritje verifikimi." : error.message === "shipment_not_found" ? "Porosia nuk ka dërgesë." : "Dërgesa nuk u përditësua.");
  if (code && entries.length) await recordTracking((data as { id: string }).id, entries, "refresh");
  return readShipment(businessId, orderId);
}

/** The error a parcel canceled at the courier keeps: the order may then be shipped again. */
export const CANCELED_AT_COURIER = "canceled_at_courier";

/**
 * Cancels the parcel at Express 24 (while its status allows it there), then frees the order to be shipped again;
 * the history keeps the canceled code. The order is freed only on Express 24's answer that the parcel is canceled.
 * Elite Post parcels are canceled at Elite Post.
 */
export async function cancelShipment(businessId: string, orderId: string): Promise<ShipmentView | null> {
  const row = await shipmentRow(businessId, orderId);
  if (!row?.tracking_code || row.state !== "created") throw new ShipmentError("Porosia nuk ka një dërgesë të krijuar.");
  const provider = providerOf(row);
  if (provider !== "express24") throw new ShipmentError(`Dërgesa anulohet te ${COURIER_NAMES[provider]}.`);
  const courier = await connected(businessId, provider);
  if (courier.provider !== "express24") throw new ShipmentError("Korrieri ndryshoi.");
  try { await cancelExpress24Package(courier.auth, row.tracking_code, "Anuluar nga biznesi"); }
  catch (cause) {
    if (cause instanceof Express24Error && cause.uncertain)
      throw new ShipmentError(`Anulimi u dërgua, por Express 24 nuk dha përgjigje të qartë. Provo përsëri ose shiko pakon ${row.tracking_code} atje para se ta ridërgosh.`);
    throw new ShipmentError(`Express 24 nuk e anuloi pakon ${row.tracking_code}: ${cause instanceof Error ? cause.message : "gabim"}`);
  }
  await track("canceled", businessId, provider, row.id);
  const db = createServiceSupabase();
  const now = new Date().toISOString();
  await db.from("order_shipment_events").insert({ shipment_id: row.id, status_id: null, label: "Anuluar", notes: `Kodi ${row.tracking_code}`, occurred_at: now, source: "refresh" });
  const { error } = await db.from("order_shipments").update({ state: "failed", error: CANCELED_AT_COURIER, tracking_code: null, tracking_url: null,
    carrier_status_id: null, carrier_status_label: "Anuluar", carrier_status_at: now, updated_at: now }).eq("id", row.id).eq("state", "created");
  if (error) throw new ShipmentError(`Pakoja u anulua te Express 24 (${row.tracking_code}) por porosia nuk u përditësua. Rifresko faqen.`);
  return readShipment(businessId, orderId);
}

/** The printable label of an Express 24 parcel (its label model drawn as a page), or null when there is none. */
export async function shipmentLabel(businessId: string, orderId: string): Promise<string | null> {
  const row = await shipmentRow(businessId, orderId);
  if (!row?.tracking_code || row.state !== "created" || providerOf(row) !== "express24") return null;
  const courier = await connected(businessId, "express24");
  if (courier.provider !== "express24") return null;
  let model: unknown;
  try { model = await readExpress24Label(courier.auth, row.tracking_code); }
  catch (cause) { throw new ShipmentError(cause instanceof Error ? cause.message : "Etiketa nuk u lexua."); }
  return model ? express24LabelHtml(model) : null;
}

/** The outcome of an attempt already made with this request id (a retry of the same request), or null. */
export async function attemptOutcome(businessId: string, orderId: string, requestId: string): Promise<ShipmentOutcome | null> {
  const { data } = await createServiceSupabase().from("order_shipments").select("request_id").eq("business_id", businessId).eq("order_id", orderId).eq("request_id", requestId).maybeSingle();
  if (!data) return null;
  const view = await readShipment(businessId, orderId);
  if (!view) return null;
  return { state: view.state, trackingCode: view.trackingCode, trackingUrl: view.trackingUrl,
    message: view.state === "created" ? `Dërgesa u krijua: ${view.trackingCode}.` : view.state === "failed" ? `${view.courier} nuk e krijoi dërgesën: ${view.error ?? ""}`.trim()
      : "Kjo kërkesë është dërguar tashmë dhe pret përgjigje. Rifresko porosinë." };
}
