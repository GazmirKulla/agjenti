import Link from "next/link";
import { isTransportId } from "@/lib/conversations/transport-access";
import { ParticipantAvatar } from "@/components/dashboard/participant-avatar";
import { participantAvatarUrl } from "@/lib/conversations/participant-avatar";
import { refusalText } from "@/lib/orders/dispatch-detail";
import { orderDelivery } from "@/lib/customers/contact";
import { OrderEditor } from "@/components/dashboard/order-editor";
import { OrderDelete } from "@/components/dashboard/order-delete";
import { websiteMayHaveOrder } from "@/lib/orders/remove";
import { isOwner } from "@/lib/team/service";
import { WebsiteStatusControl } from "@/components/dashboard/website-status-control";
import { ShipmentControl } from "@/components/dashboard/shipment-control";
import { COURIER_NAMES, readCourierAccounts } from "@/lib/couriers/accounts";
import { readShipments, type ShipmentView } from "@/lib/couriers/shipments";

/** The parcel's latest status at its courier, as the courier names it, for the list: "Express 24: U krijua". */
function courierLine(shipment: ShipmentView | undefined) {
  if (!shipment) return null;
  if (shipment.state === "created") return `${shipment.courier}: ${shipment.status?.label ?? "pa status ende"}`;
  if (shipment.state === "uncertain") return `${shipment.courier}: pa përgjigje të qartë`;
  return null;
}
import { orderCountry, orderFulfillmentView } from "@/lib/orders/fulfillment-view";
import { RecordBrowser } from "@/components/dashboard/record-browser";
import { OrderOutputPhotos } from "@/components/dashboard/order-output-photos";
import { Icon } from "@/components/dashboard/icon";
import { OrdersSyncButton } from "@/components/dashboard/orders-sync-button";
import { readBusinessFields, type BusinessField } from "@/lib/items/fields";
import {
  PageHeading,
  StatusBadge,
  formatDate,
  money,
} from "@/components/dashboard/ui";
import { redirect } from "next/navigation";
import { createServiceSupabase } from "@/lib/supabase/service";
import { getSessionUser, requireBusinessAccess } from "@/lib/tenant/access";
import { requireEnabledModule } from "@/lib/dashboard/modules/permissions";
import { loadOrderStockMovements } from "@/lib/products/stock-history";
import { stockReasonLabels } from "@/lib/products/stock";

const ORDER_STATUSES = [
  ["draft", "Draft"],
  ["confirmed", "Të konfirmuara"],
  ["submitted", "Të përcjella"],
  ["failed", "Të dështuara"],
  ["pending_reconciliation", "Për verifikim nga stafi"],
] as const;

type OrderItemRow = {
  id: string; quantity: number | string; unit_amount: number | string | null; unit_currency?: string | null; options: Record<string, unknown> | null;
  position: number | null; products: { name: string } | null;
};

/** The business's name for a stored choice key: a variant (variant_<key>), a customer question (ask_<key>) or a field. */
function choiceLabel(key: string, fields: BusinessField[]) {
  const own = key.replace(/^(variant_|ask_)/, "");
  return fields.find(f => f.key === own)?.label ?? key;
}
/**
 * Every item of the order in the order it was written, with its readable choices. A unit price recorded in another
 * currency than the order's (the website priced the order again) is not shown as the order's: it is left out.
 */
function orderLines(rows: OrderItemRow[] | null, fields: BusinessField[] = [], currency?: string | null) {
  return [...(rows ?? [])]
    .sort((a, b) => (a.position ?? 0) - (b.position ?? 0))
    .map((row) => {
      const quantity = Number(row.quantity);
      const unit = row.unit_amount == null || (row.unit_currency && currency && row.unit_currency !== currency) ? null : Number(row.unit_amount);
      const choices = Object.entries(row.options ?? {})
        .filter(([key]) => key !== "website_product")
        .filter(([, value]) => ["string", "number", "boolean"].includes(typeof value) && String(value).trim())
        .map(([key, value]) => ({ key, label: choiceLabel(key, fields), value: value === true ? "po" : String(value) }));
      const website = typeof row.options?.website_product === "string" ? row.options.website_product : null;
      return { id: row.id, name: row.products?.name ?? website ?? "Produkt i hequr", quantity, unit,
        total: unit == null ? null : Math.round(unit * quantity * 100) / 100, choices };
    });
}

/** How the order's discount was given: per item, on the order or a percentage (payload.discount, set by the database). */
function discountLabel(raw: unknown, currency?: string | null) {
  const d = raw && typeof raw === "object" ? raw as { kind?: unknown; value?: unknown } : null;
  const value = typeof d?.value === "number" ? d.value : null;
  if (value == null) return "";
  return d?.kind === "per_item" ? ` (${money(value, currency ?? undefined)} për copë)` : d?.kind === "percent" ? ` (${value}%)` : "";
}
function discountEvidence(raw: unknown) {
  const evidence = raw && typeof raw === "object" ? (raw as { evidence?: unknown }).evidence : null;
  return typeof evidence === "string" && evidence.trim() ? `«${evidence.trim()}»` : "";
}

export default async function OrdersPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ order?: string }>;
}) {
  const { slug } = await params;
  const { order: openOrder } = await searchParams;
  await requireEnabledModule(slug, "orders");
  const user = await getSessionUser();
  if (!user) redirect("/login");
  const access = await requireBusinessAccess(user.id, slug);
  if (!access) redirect("/auth/continue");
  const db = createServiceSupabase();
  const businessId = access.business.id;
  async function readOrders(id?: string) {
    const scoped = <S extends string>(columns: S) => {
      const query = db.from("orders").select(columns).eq("business_id", businessId);
      return id ? query.eq("id", id).limit(1) : query.order("created_at", { ascending: false }).limit(1000);
    };
    const result = await scoped("id,order_number,status,total_amount,currency,external_order_id,external_system,external_status,external_status_label,external_removed_at,external_order_number,created_at,order_submissions(rejection,status,external_order_id),items_amount,fulfillment_fee,discount_amount,discount:payload->discount,fulfillment,payment,fulfillment_delivery:delivery,delivery:payload->customer,note:payload->note,customers(display_name,username,phone),conversations(id,business_id,participant_avatar_path,participant_avatar_checked_at),order_items(id,quantity,unit_amount,unit_currency,options,position,products(name))");
    type Orders = NonNullable<typeof result.data>;
    if (!result.error) return result.data;
    // Older schemas lack the submission rejection and fulfillment fields.
    const fallback = await scoped("id,order_number,status,total_amount,currency,external_order_id,external_system,external_status,external_status_label,created_at,delivery:payload->customer,note:payload->note,customers(display_name,username,phone),conversations(id,business_id,participant_avatar_path,participant_avatar_checked_at),order_items(id,quantity,unit_amount,options,position,products(name))");
    if (fallback.error) throw new Error("Nuk u ngarkuan porositë.");
    return fallback.data as unknown as Orders;
  }
  const orders = await readOrders();
  if (openOrder && isTransportId(openOrder) && !orders.some(row => row.id === openOrder)) {
    orders.push(...await readOrders(openOrder));
  }
  // What each order took from or gave back to counted stock, shown with the order.
  const movements = await loadOrderStockMovements(access.business.id, (orders ?? []).map(o => o.id));
  // The business's own couriers (Elite Post, Express 24) and each order's parcel; orders on the website are shipped by it.
  const [couriers, shipments, owner] = await Promise.all([
    readCourierAccounts(access.business.id).catch(() => [] as Awaited<ReturnType<typeof readCourierAccounts>>),
    readShipments(access.business.id, (orders ?? []).filter(o => !o.external_system).map(o => o.id)).catch(() => new Map<string, ShipmentView>()),
    isOwner(access.business.id, user.id).catch(() => false),
  ]);
  // Whether the agent registers a confirmed order or only collects it for staff (server-owned policy).
  const policy = await createServiceSupabase().from("business_automation_policies").select("local_orders").eq("business_id", access.business.id).maybeSingle();
  const localOrders = policy.error ? null : policy.data?.local_orders === true;
  const { data: business } = await createServiceSupabase().from("businesses").select("product_fields").eq("id", access.business.id).maybeSingle();
  const productFields = readBusinessFields(business?.product_fields);

  return (
    <>
      <PageHeading
        title="Porositë"
      >
        <div className="agent-heading-actions">
          {/* Only for a business that sends orders to its website: reads them all again. */}
          {(orders ?? []).some(o => o.external_system === "external" && o.external_order_id) && <OrdersSyncButton businessId={access.business.id} />}
          <Link className="btn btn-ghost" href={`/b/${slug}/orders/settings`}><Icon name="settings" size={16} />Cilësimet</Link>
        </div>
      </PageHeading>
      {localOrders !== null && <p className="muted-copy mb-3">
        Si sillet Agjenti me porositë.{" "}
        <Link className="inline-link" href={`/b/${slug}/orders/settings#order-intake`}>Ndrysho →</Link>
      </p>}
      <RecordBrowser
        listTitle="Të gjitha porositë"
        placeholder="Kërko numër porosie ose klient…"
        columns={["Porosia / Klienti", "Shuma", "Statusi", "Data"]}
        facets={[{ key: "status", label: "Statusi", options: ORDER_STATUSES.map(([value, label]) => ({ value, label })) }]}
        facetChips="status"
        sortable
        detailAsModal
        detailClassName="order-record-modal"
        initialOpenId={openOrder}
        emptyIcon="orders"
        emptyTitle="Ende nuk ka porosi"
        emptyDescription="Konfirmo një porosi nga biseda me klientin për ta parë këtu."
        records={(orders ?? []).map((o) => {
          const c = o.customers as unknown as {
            display_name: string | null;
            username: string | null;
            phone: string | null;
          } | null;
          const conversation = o.conversations as unknown as {
            id: string;
            business_id: string;
            participant_avatar_path: string | null;
            participant_avatar_checked_at: string | null;
          } | null;
          const avatarUrl = conversation?.business_id === access.business.id
            ? participantAvatarUrl(access.business.id, conversation.id, conversation.participant_avatar_path, conversation.participant_avatar_checked_at)
            : null;
          const items = orderLines(o.order_items as unknown as OrderItemRow[] | null, productFields, o.currency);
          // What this order was saved and sent with; the customer card may have changed since.
          const delivery = orderDelivery({ customer: o.delivery });
          // How the order is delivered and paid, as the customer confirmed it (orders placed with Dorëzimi dhe pagesa).
          const fulfillment = "fulfillment" in o ? orderFulfillmentView({ ...o, delivery: (o as { fulfillment_delivery?: unknown }).fulfillment_delivery }) : null;
          const extraDetails = (fulfillment?.details ?? []).filter(d => d.key !== "city" && d.key !== "address" && d.key !== "country");
          const country = orderCountry(o.delivery, (o as { fulfillment_delivery?: unknown }).fulfillment_delivery);
          const sent = o.external_system === "external" && Boolean(o.external_order_id);
          // The website answered that it no longer has this order (deleted there): nothing to read or change on it.
          const removedThere = sent && "external_removed_at" in o && Boolean(o.external_removed_at);
          const websiteNumber = sent && "external_order_number" in o && typeof o.external_order_number === "number" ? o.external_order_number : null;
          const websiteStatus = typeof o.external_status === "string" && o.external_status
            ? { key: o.external_status, label: typeof o.external_status_label === "string" && o.external_status_label ? o.external_status_label : o.external_status }
            : null;
          // Why a failed order failed: the website's refusal, kept with the order.
          const submission = o.order_submissions as unknown as { rejection: { code?: string; field?: string; item?: number } | null } | { rejection: { code?: string; field?: string; item?: number } | null }[] | null;
          const refusal = o.status === "failed" ? refusalText((Array.isArray(submission) ? submission[0] : submission)?.rejection) : null;
          // One person, said once: the delivery repeats a name or phone only when it differs from the customer's.
          const customerName = c?.display_name || c?.username || delivery?.name || "";
          const same = (a?: string | null, b?: string | null) => (a ?? "").trim().toLocaleLowerCase() === (b ?? "").trim().toLocaleLowerCase();
          const digits = (v?: string | null) => (v ?? "").replace(/\D/g, "");
          const phone = c?.phone || delivery?.phone || null;
          const recipient = delivery?.name && !same(delivery.name, customerName) ? delivery.name : null;
          const otherPhone = delivery?.phone && c?.phone && digits(delivery.phone) !== digits(c.phone) ? delivery.phone : null;
          const chat = conversation?.business_id === access.business.id ? conversation.id : null;
          return {
            id: o.id,
            // The number to the left of the customer, on one line; the website's own number below, so staff match the order there (e.g. Zana #558).
            title: `#${o.order_number} · ${c?.display_name || c?.username || "Klient"}`,
            subtitle: websiteNumber ? `web #${websiteNumber}` : undefined,
            leading: <ParticipantAvatar name={(c?.display_name || c?.username || "K").trim()} src={avatarUrl} size={40} />,
            facets: { status: o.status },
            cells: [
              money(o.total_amount, o.currency),
              removedThere ? <StatusBadge key="status" status="website-removed" label="U fshi në web" />
                : websiteStatus ? <StatusBadge key="status" status={`website-${websiteStatus.key}`} label={websiteStatus.label} />
                : <span key="status" className="order-status-cell"><StatusBadge status={o.status} />{o.status === "failed" && <small>{refusal ?? "Shkaku nuk u ruajt"}</small>}
                  {courierLine(shipments.get(o.id)) && <small className="order-courier-status">{courierLine(shipments.get(o.id))}</small>}</span>,
              formatDate(o.created_at),
            ],
            detail: (
              <div className="order-detail">
                <header className="order-detail-head">
                  <div className="order-detail-title">
                    <p className="order-detail-eyebrow">Porosia</p>
                    <h2>#{o.order_number}</h2>
                    <p className="order-detail-meta"><Icon name="calendar" size={14} /> {formatDate(o.created_at)}</p>
                    {chat && (
                      <div className="order-detail-actions">
                        <Link className="btn btn-ghost btn-small" href={`/b/${slug}/inbox/${chat}`}><Icon name="inbox" size={15} /> Hap bisedën</Link>
                      </div>
                    )}
                  </div>
                  <div className="order-detail-total">
                    <span>{fulfillment?.fee != null ? "Totali me dërgesën" : o.external_system ? "Totali, pa transportin" : "Totali"}</span>
                    <strong>{money(o.total_amount, o.currency)}</strong>
                    {fulfillment?.fee != null && <small>Artikujt {money(fulfillment.itemsTotal ?? Number(o.total_amount) - fulfillment.fee, o.currency)} · Dërgesa {fulfillment.fee ? money(fulfillment.fee, o.currency) : "falas"}</small>}
                    {o.discount_amount != null && <small>Me ulje: −{money(o.discount_amount, o.currency)}</small>}
                    <StatusBadge status={o.status} />
                  </div>
                </header>
                {o.status === "failed" && <p className="order-failure" role="note"><strong>Pse dështoi:</strong> {refusal ?? "Shkaku nuk u ruajt (porosi e vjetër). Kontrollo porosinë te webi i biznesit."}</p>}
                {o.status === "pending_reconciliation" && <p className="order-failure" role="note"><strong>Për verifikim:</strong> kontrollo në sistemin e jashtëm nëse porosia është pranuar. Mos e ridërgo: një timeout nuk provon dështim.</p>}
                {!o.external_system && (shipments.has(o.id) || (couriers.length > 0 && (o.status === "confirmed" || o.status === "submitted"))) && (
                  <section className="order-web order-courier" aria-label="Dërgesa te korrieri">
                    <span className="order-web-label"><Icon name="link" size={15} /> {shipments.get(o.id)?.courier ?? couriers.map(c => COURIER_NAMES[c.provider]).join(" · ")}</span>
                    <ShipmentControl businessId={access.business.id} orderId={o.id} initial={shipments.get(o.id) ?? null}
                      couriers={couriers.map(c => ({ provider: c.provider, name: COURIER_NAMES[c.provider] }))} />
                  </section>
                )}
                {sent && (
                  <section className="order-web" aria-label="Statusi në webin e biznesit">
                    <span className="order-web-label"><Icon name="link" size={15} /> Webi i biznesit{websiteNumber ? ` · porosia #${websiteNumber}` : ""}</span>
                    {removedThere
                      ? <p><span className="muted-copy">Statusi në web: </span><strong>U fshi në web</strong> · <span className="muted-copy">kjo porosi nuk ekziston më atje.</span></p>
                      : <WebsiteStatusControl businessId={access.business.id} orderId={o.id} initial={websiteStatus} />}
                  </section>
                )}

                <div className="order-detail-grid">
                  <div className="order-detail-main">
                  <section className="order-card order-items-card">
                    <h3 className="order-card-title">{items.length > 1 ? `Artikujt (${items.length})` : "Artikulli"}</h3>
                    {items.length ? (
                      <ul className="order-items">
                        {items.map((item) => (
                          <li key={item.id} className="order-item">
                            <span className="order-item-qty">{item.quantity}×</span>
                            <div className="order-item-body">
                              <strong>{item.name}</strong>
                              {item.choices.length > 0 && (
                                <div className="order-item-choices">
                                  {item.choices.map((choice) => (
                                    <span key={choice.key} className="order-chip"><em>{choice.label}</em> {choice.value}</span>
                                  ))}
                                </div>
                              )}
                              {item.unit != null && item.quantity !== 1 && <small>{money(item.unit, o.currency)} / copë</small>}
                            </div>
                            <span className="order-item-total">{money(item.total, o.currency)}</span>
                          </li>
                        ))}
                      </ul>
                    ) : <p className="muted-copy">Kjo porosi nuk ka artikuj të ruajtur.</p>}
                    {typeof o.note === "string" && o.note ? (
                      <div className="order-note"><Icon name="file" size={14} /><p>{o.note}</p></div>
                    ) : null}
                    {(items.length > 1 || o.discount_amount != null) && (
                      <div className="order-items-sum">
                        <span>Totali i artikujve</span>
                        <strong>{money(o.items_amount ?? o.total_amount, o.currency)}</strong>
                      </div>
                    )}
                    {/* The discount the owner confirmed when recording the order, with the words of the offer when it was read from the conversation. */}
                    {o.discount_amount != null && (
                      <div className="order-items-sum order-discount">
                        <span>Ulja{discountLabel(o.discount, o.currency)}{discountEvidence(o.discount) && <q> {discountEvidence(o.discount)}</q>}</span>
                        <strong>−{money(o.discount_amount, o.currency)}</strong>
                      </div>
                    )}
                    {(movements.get(o.id) ?? []).length > 0 && (
                      <div className="order-stock">
                        <h4>Stoku</h4>
                        <ul>
                          {(movements.get(o.id) ?? []).map((m) => (
                            <li key={m.id}>
                              <span>{stockReasonLabels[m.reason]}: {m.product_name ?? "Produkt i hequr"}</span>
                              <strong className={m.delta < 0 ? "is-out" : "is-in"}>{m.delta > 0 ? "+" : ""}{m.delta}</strong>
                            </li>
                          ))}
                        </ul>
                      </div>
                    )}
                  </section>
                  {/* The photos belong to the items: they sit under them, not across the page. */}
                  {o.external_system === "external" && o.external_order_id && !removedThere && <OrderOutputPhotos businessId={access.business.id} orderId={o.id} />}
                  </div>

                  <section className="order-card order-customer-card">
                    <h3 className="order-card-title">Klienti dhe dërgesa</h3>
                    <div className="order-person">
                      <ParticipantAvatar name={customerName.trim() || "K"} src={avatarUrl} size={42} className="order-avatar" />
                      <div>
                        <strong>{customerName || "Klient pa emër"}</strong>
                        {c?.username && <p><Icon name="instagram" size={13} /> @{c.username.replace(/^@/, "")}</p>}
                      </div>
                    </div>
                    {phone && <a className="order-contact" href={`tel:${phone.replace(/\s+/g, "")}`}><Icon name="phone" size={15} /> {phone}</a>}
                    {delivery ? (
                      <dl className="order-facts order-delivery-facts">
                        {recipient && <div className="order-delivery-wide"><dt>Marrësi</dt><dd>{recipient}</dd></div>}
                        {otherPhone && <div><dt>Telefoni i dërgesës</dt><dd>{otherPhone}</dd></div>}
                        <div><dt>Qyteti</dt><dd>{delivery.city || "—"}</dd></div>
                        <div><dt>Shteti</dt><dd>{country || "—"}</dd></div>
                        <div className="order-delivery-wide"><dt>Adresa</dt><dd>{delivery.address || "—"}</dd></div>
                      </dl>
                    ) : null}
                    {fulfillment && (
                      <dl className="order-facts order-delivery-facts">
                        {fulfillment.method && <div><dt>Mënyra</dt><dd>{fulfillment.method}{fulfillment.zone ? ` · ${fulfillment.zone}` : ""}</dd></div>}
                        {fulfillment.eta && <div><dt>Afati</dt><dd>{fulfillment.eta}</dd></div>}
                        {fulfillment.payment && <div className="order-delivery-wide"><dt>Pagesa</dt><dd>{fulfillment.payment}{fulfillment.paymentInstructions ? ` · ${fulfillment.paymentInstructions}` : ""}</dd></div>}
                        {extraDetails.map(d => <div key={d.key} className={d.key === "note" ? "order-delivery-wide" : undefined}><dt>{d.label}</dt><dd>{d.value}</dd></div>)}
                      </dl>
                    )}
                    {delivery || fulfillment ? null : (
                      <p className="muted-copy">Kjo porosi nuk ka të dhëna dërgese të ruajtura.</p>
                    )}
                    {o.status !== "pending_reconciliation" && <OrderEditor businessId={access.business.id} orderId={o.id} />}
                    {/* Only what the owner can delete here: an order not sent to the website (or deleted there) and without a parcel. */}
                    {owner && (removedThere || !o.external_system && !websiteMayHaveOrder(o.order_submissions as unknown as Parameters<typeof websiteMayHaveOrder>[0])) && !shipments.get(o.id) && <OrderDelete businessId={access.business.id} orderId={o.id} label={`#${o.order_number}`} />}
                  </section>
                </div>

                <details className="order-tech">
                  <summary>Detaje teknike</summary>
                  <dl className="order-facts order-facts-inline">
                    <div><dt>Sistemi i jashtëm</dt><dd>{o.external_system || "—"}</dd></div>
                    <div><dt>Referenca e jashtme</dt><dd>{o.external_order_id || "—"}</dd></div>
                    <div><dt>ID në Agjenti</dt><dd>{o.id.slice(0, 8)}</dd></div>
                  </dl>
                  <p className="order-detail-foot">
                    Statusi pasqyron krijimin dhe përcjelljen e porosisë. Totali është shuma e artikujve; pagesat dhe transporti menaxhohen jashtë këtij paneli.
                  </p>
                </details>
              </div>
            ),
          };
        })}
      />
      {orders?.length === 1000 && (
        <p className="muted-copy">Po shfaqen 1 000 porositë më të fundit.</p>
      )}
    </>
  );
}
