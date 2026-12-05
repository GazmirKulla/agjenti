import { createServiceSupabase } from "@/lib/supabase/service";
import { loadCourierAuth } from "./accounts";
import {
  createElitePostPackage, ELITE_POST_CURRENCIES, ELITE_POST_PARCEL, ELITE_POST_STATUS_PICK_UP, ElitePostError,
  readElitePostTracking, setElitePostStatus, type ElitePostPackage, type ElitePostTrackingEntry,
} from "./elite-post";

/**
 * The parcel of an order at the business's courier (Elite Post): prepared from the order as it was saved (recipient,
 * address, cash to collect), created once (begin_order_shipment / finish_order_shipment), then tracked through the
 * courier's notices or a refresh. Orders on the business website are shipped by the website, never from here.
 */
export class ShipmentError extends Error {}

export type ShipmentState = "sending" | "created" | "failed" | "uncertain";
export type ShipmentView = {
  state: ShipmentState; trackingCode: string | null; trackingUrl: string | null; cod: number; currency: string | null; error: string | null;
  status: { id: number | null; label: string | null; at: string | null } | null; createdAt: string;
  events: { statusId: number | null; label: string | null; notes: string | null; at: string }[];
};
export type PreparedShipment = {
  orderId: string; orderNumber: number; updatedAt: string; cod: number; currency: string | null; package: ElitePostPackage;
  lines: { label: string; value: string }[];
};

type Input = Record<string, unknown>;
const textOf = (value: unknown) => typeof value === "string" && value.trim() ? value.trim() : null;
const money = (n: number, currency: string | null) => `${Math.round(n * 100) / 100}${currency ? ` ${currency}` : ""}`;
const STALE_MS = 2 * 60_000;

/** The shipment of an order as staff and the customer agent see it; a send that stopped mid-way counts as uncertain. */
function viewOf(row: Record<string, unknown>, events: Record<string, unknown>[] = [], now = Date.now()): ShipmentView {
  const stale = row.state === "sending" && Date.parse(String(row.updated_at)) < now - STALE_MS;
  const statusId = typeof row.carrier_status_id === "number" ? row.carrier_status_id : null;
  const label = textOf(row.carrier_status_label);
  return {
    state: stale ? "uncertain" : row.state as ShipmentState,
    trackingCode: textOf(row.tracking_code), trackingUrl: textOf(row.tracking_url),
    cod: Number(row.cod_amount ?? 0), currency: textOf(row.currency), error: textOf(row.error),
    status: statusId !== null || label ? { id: statusId, label, at: textOf(row.carrier_status_at) } : null,
    createdAt: String(row.created_at),
    events: events.map(e => ({ statusId: typeof e.status_id === "number" ? e.status_id : null, label: textOf(e.label), notes: textOf(e.notes), at: String(e.occurred_at) })),
  };
}

const shipmentColumns = "id,order_id,state,tracking_code,tracking_url,cod_amount,currency,error,carrier_status_id,carrier_status_label,carrier_status_at,created_at,updated_at,request_id";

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

/**
 * The parcel for an order, from what the order holds: the recipient and address it was saved with, the cash the
 * courier collects (the total when the customer pays on delivery, nothing when paid otherwise, or what staff state),
 * and the account's usual weight. Shows what will be sent; sends nothing.
 */
export async function prepareShipment(businessId: string, input: Input): Promise<PreparedShipment> {
  const number = typeof input.orderNumber === "number" ? input.orderNumber : typeof input.orderNumber === "string" ? Number(input.orderNumber.replace(/^#/, "")) : NaN;
  const byId = typeof input.orderId === "string" && /^[0-9a-f-]{36}$/i.test(input.orderId) ? input.orderId : null;
  if (!byId && (!Number.isSafeInteger(number) || number < 1)) throw new ShipmentError("Shkruaj numrin e porosisë (p.sh. 1003).");
  const courier = await loadCourierAuth(businessId).catch(() => { throw new ShipmentError("Llogaria e korrierit nuk u lexua. Provo përsëri."); });
  if (!courier) throw new ShipmentError("Biznesi nuk ka lidhur Elite Post. Lidhe te Porositë → Cilësimet → Dorëzimi dhe pagesa.");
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
  const { data: existing } = await db.from("order_shipments").select("state,updated_at,tracking_code").eq("order_id", order.id).maybeSingle();
  if (existing) {
    const state = viewOf({ ...existing, created_at: "" }).state;
    if (state === "created") throw new ShipmentError(`Porosia e ka tashmë dërgesën ${existing.tracking_code}.`);
    if (state === "uncertain") throw new ShipmentError("Krijimi i mëparshëm i dërgesës nuk mori përgjigje të qartë. Kontrolloje te Elite Post dhe shëno kodin ose që nuk u krijua, para se ta provosh sërish.");
    if (state === "sending") throw new ShipmentError("Dërgesa e kësaj porosie po krijohet tani.");
  }

  const delivery = { ...((order.customer ?? {}) as Record<string, unknown>), ...((order.delivery ?? {}) as Record<string, unknown>) };
  const customer = order.customers as unknown as { display_name: string | null; phone: string | null } | null;
  const name = textOf(delivery.name) ?? textOf(customer?.display_name);
  const phone = textOf(delivery.phone) ?? textOf(customer?.phone);
  const address = textOf(delivery.address);
  const city = textOf(delivery.city);
  const missing = [!name && "emri", !phone && "telefoni", !address && "adresa"].filter(Boolean);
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
  if (cod > 0 && !(currency && ELITE_POST_CURRENCIES[currency])) throw new ShipmentError("Elite Post mbledh para vetëm në ALL, EUR ose USD.");

  const weight = input.weight === undefined || input.weight === null || input.weight === "" ? courier.settings.weight : Number(input.weight);
  if (!Number.isFinite(weight) || weight <= 0 || weight > 30) throw new ShipmentError("Pesha duhet të jetë mbi 0 dhe deri në 30 kg.");
  const items = (order.order_items ?? []) as unknown as { quantity: number | null; products: { name: string | null } | null }[];
  const quantity = Math.max(1, items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0));
  const names = [...new Set(items.map(item => textOf(item.products?.name)).filter((n): n is string => Boolean(n)))];
  const notes = textOf(input.notes) ?? textOf(delivery.note);
  const email = textOf(delivery.email);
  const pkg: ElitePostPackage = {
    consignee_full_name: name!.slice(0, 120), consignee_cell_phone: phone!.slice(0, 40), consignee_address: address!.slice(0, 300),
    ...(city ? { consignee_zone_name: city.slice(0, 120) } : {}), ...(email ? { consignee_email: email.slice(0, 200) } : {}),
    package_type_id: ELITE_POST_PARCEL, weight: Math.round(weight * 100) / 100, quantity,
    consignee_has_payment: cod > 0, ...(cod > 0 ? { consignee_payment_amount: cod, consignee_payment_currency_id: ELITE_POST_CURRENCIES[currency!] } : {}),
    invoice_number: String(order.order_number), ...(names.length ? { description: names.join(", ").slice(0, 200) } : {}),
    ...(notes ? { r_notes: notes.slice(0, 300) } : {}), can_be_opened_on_delivery: courier.settings.canOpen, include_tracking_url: true,
  };
  return {
    orderId: order.id, orderNumber: order.order_number, updatedAt: String(order.updated_at), cod, currency, package: pkg,
    lines: [
      { label: "Korrieri", value: "Elite Post" },
      { label: "Marrësi", value: `${pkg.consignee_full_name} · ${pkg.consignee_cell_phone}` },
      { label: "Adresa", value: [city, address].filter(Boolean).join(", ") },
      { label: "Mbledh korrieri", value: cod > 0 ? money(cod, currency) : "Asgjë (e paguar)" },
      { label: "Pesha", value: `${pkg.weight} kg · ${quantity} copë` },
      ...(notes ? [{ label: "Shënim për korrierin", value: notes }] : []),
    ],
  };
}

/** The business's Elite Post shipment with this tracking code (matched without case), or null when it has none. */
export async function findElitePostShipment(businessId: string, trackingCode: string): Promise<string | null> {
  const { data, error } = await createServiceSupabase().from("order_shipments").select("id").eq("business_id", businessId).eq("provider", "elite_post")
    .ilike("tracking_code", trackingCode.replace(/[%_\\]/g, "\\$&")).maybeSingle();
  if (error) throw new ShipmentError("Dërgesa nuk u lexua.");
  return data?.id ?? null;
}

/** Keeps tracking entries (each once) and the newest as the shipment's status. */
export async function recordTracking(shipmentId: string, entries: ElitePostTrackingEntry[], source: "webhook" | "refresh" | "create") {
  if (!entries.length) return;
  const db = createServiceSupabase();
  const kept = await db.from("order_shipment_events").upsert(entries.map(e => ({ shipment_id: shipmentId, status_id: e.statusId, label: e.label, notes: e.notes, occurred_at: e.occurredAt, source })),
    { onConflict: "shipment_id,occurred_at,status_id,label", ignoreDuplicates: true });
  if (kept.error) throw new ShipmentError("Gjurmimi nuk u ruajt.");
  const latest = [...entries].sort((a, b) => b.occurredAt.localeCompare(a.occurredAt))[0];
  const updated = await db.from("order_shipments").update({ carrier_status_id: latest.statusId, carrier_status_label: latest.label, carrier_status_at: latest.occurredAt, updated_at: new Date().toISOString() })
    .eq("id", shipmentId).or(`carrier_status_at.is.null,carrier_status_at.lte.${latest.occurredAt}`);
  if (updated.error) throw new ShipmentError("Gjurmimi nuk u ruajt.");
}

export type ShipmentOutcome = { state: ShipmentState; trackingCode: string | null; trackingUrl: string | null; message: string; warning?: string };

/**
 * Creates the parcel once. The request id is the attempt: the same id again returns that attempt's outcome. A clear
 * refusal frees the order to try again; no clear answer leaves it uncertain until staff settle it.
 */
export async function createShipment(businessId: string, userId: string, prepared: PreparedShipment, requestId: string): Promise<ShipmentOutcome> {
  const db = createServiceSupabase();
  const courier = await loadCourierAuth(businessId).catch(() => null);
  if (!courier) throw new ShipmentError("Biznesi nuk ka lidhur Elite Post.");
  const { data: begun, error } = await db.rpc("begin_order_shipment", { p_business: businessId, p_order: prepared.orderId, p_account: courier.accountId,
    p_request: requestId, p_package: prepared.package, p_cod: prepared.cod, p_currency: prepared.currency, p_user: userId });
  if (error) throw new ShipmentError(beginErrors[error.message] ?? "Dërgesa nuk u nis. Provo përsëri.");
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
  let created: Awaited<ReturnType<typeof createElitePostPackage>>;
  try { created = await createElitePostPackage(courier.auth, prepared.package); }
  catch (cause) {
    const uncertain = !(cause instanceof ElitePostError) || cause.uncertain;
    const message = cause instanceof Error ? cause.message : "Gabim i panjohur.";
    await finish(uncertain ? "uncertain" : "failed", { error: message });
    if (uncertain) return { state: "uncertain", trackingCode: null, trackingUrl: null,
      message: `Elite Post nuk dha përgjigje të qartë për porosinë ${name}. Mos e ridërgo: kontrollo te Elite Post nëse pakoja u krijua dhe shëno kodin te porosia.` };
    throw new ShipmentError(`Elite Post nuk e krijoi dërgesën: ${message}`);
  }
  const { data: finished } = await finish("created", { tracking: created.trackingCode, url: created.trackingUrl, statusId: created.statusId, statusLabel: created.statusLabel });
  const warnings: string[] = [];
  if (finished !== true) warnings.push(`Pakoja u krijua (${created.trackingCode}) por kodi nuk u ruajt te porosia: shënoje me dorë.`);
  try {
    await setElitePostStatus(courier.auth, created.trackingCode, ELITE_POST_STATUS_PICK_UP, "Gati për pick up");
  } catch (cause) { warnings.push(`Statusi «Për pick up» nuk u vendos: ${cause instanceof Error ? cause.message : "gabim"}.`); }
  return { state: "created", trackingCode: created.trackingCode, trackingUrl: created.trackingUrl,
    message: `Dërgesa e porosisë ${name} u krijua te Elite Post: ${created.trackingCode}.`, ...(warnings.length ? { warning: warnings.join(" ") } : {}) };
}
const beginErrors: Record<string, string> = {
  order_not_found: "Porosia nuk u gjet.", order_on_website: "Kjo porosi është te webi i biznesit: dërgesën e krijon webi.",
  order_not_shippable: "Dërgesa krijohet vetëm për një porosi të regjistruar.", courier_not_connected: "Biznesi nuk ka lidhur Elite Post.",
  invalid_shipment: "Të dhënat e dërgesës nuk janë të vlefshme.", shipment_exists: "Porosia e ka tashmë një dërgesë.",
  shipment_uncertain: "Krijimi i mëparshëm i dërgesës nuk mori përgjigje të qartë. Kontrolloje te Elite Post para se ta provosh sërish.",
};

/** Reads the parcel's tracking from Elite Post now and keeps it. */
export async function refreshShipment(businessId: string, orderId: string): Promise<ShipmentView | null> {
  const db = createServiceSupabase();
  const { data: row } = await db.from("order_shipments").select("id,tracking_code,state").eq("business_id", businessId).eq("order_id", orderId).maybeSingle();
  if (!row?.tracking_code || row.state !== "created") return readShipment(businessId, orderId);
  const courier = await loadCourierAuth(businessId).catch(() => null);
  if (!courier) throw new ShipmentError("Biznesi nuk ka lidhur Elite Post.");
  let entries: ElitePostTrackingEntry[];
  try { entries = (await readElitePostTracking(courier.auth, [row.tracking_code])).get(row.tracking_code.toLowerCase()) ?? []; }
  catch (cause) { throw new ShipmentError(cause instanceof Error ? cause.message : "Gjurmimi nuk u lexua."); }
  await recordTracking(row.id, entries, "refresh");
  return readShipment(businessId, orderId);
}

/**
 * Staff settle a parcel whose creation got no clear answer: with the tracking code they found at Elite Post (which
 * must exist there), or as not created, which lets the order be shipped again.
 */
export async function resolveShipment(businessId: string, orderId: string, trackingCode: string | null): Promise<ShipmentView | null> {
  const code = trackingCode?.trim() || null;
  if (code && !/^[A-Za-z0-9_.-]{3,100}$/.test(code)) throw new ShipmentError("Kodi i gjurmimit nuk është i vlefshëm.");
  let entries: ElitePostTrackingEntry[] = [];
  if (code) {
    const courier = await loadCourierAuth(businessId).catch(() => null);
    if (!courier) throw new ShipmentError("Biznesi nuk ka lidhur Elite Post.");
    let found: Map<string, ElitePostTrackingEntry[]>;
    try { found = await readElitePostTracking(courier.auth, [code]); }
    catch (cause) { throw new ShipmentError(cause instanceof Error ? cause.message : "Kodi nuk u kontrollua te Elite Post."); }
    if (!found.has(code.toLowerCase())) throw new ShipmentError("Elite Post nuk e njeh këtë kod gjurmimi për këtë llogari.");
    entries = found.get(code.toLowerCase()) ?? [];
  }
  const { data, error } = await createServiceSupabase().rpc("resolve_order_shipment", { p_business: businessId, p_order: orderId, p_tracking: code, p_url: null });
  if (error) throw new ShipmentError(error.message === "shipment_not_uncertain" ? "Kjo dërgesë nuk është në pritje verifikimi." : error.message === "shipment_not_found" ? "Porosia nuk ka dërgesë." : "Dërgesa nuk u përditësua.");
  if (code && entries.length) await recordTracking((data as { id: string }).id, entries, "refresh");
  return readShipment(businessId, orderId);
}

/** The outcome of an attempt already made with this request id (a retry of the same request), or null. */
export async function attemptOutcome(businessId: string, orderId: string, requestId: string): Promise<ShipmentOutcome | null> {
  const { data } = await createServiceSupabase().from("order_shipments").select("request_id").eq("business_id", businessId).eq("order_id", orderId).eq("request_id", requestId).maybeSingle();
  if (!data) return null;
  const view = await readShipment(businessId, orderId);
  if (!view) return null;
  return { state: view.state, trackingCode: view.trackingCode, trackingUrl: view.trackingUrl,
    message: view.state === "created" ? `Dërgesa u krijua: ${view.trackingCode}.` : view.state === "failed" ? `Elite Post nuk e krijoi dërgesën: ${view.error ?? ""}`.trim()
      : "Kjo kërkesë është dërguar tashmë dhe pret përgjigje. Rifresko porosinë." };
}
