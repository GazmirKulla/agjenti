"use client";
import Link from "next/link";
import { useState } from "react";
import { attributeDetails, availabilityLabels, fieldsOf } from "@/lib/items/kinds";
import { attributeFields, variantFields, type BusinessField } from "@/lib/items/fields";
import { catalogStatus, productMoney, productPriceText, type Option, type ProductRow } from "@/lib/products/catalog";
import { readOtherPrices } from "@/lib/currency/other-prices";
import { effectivePrice } from "@/lib/products/effective-price";
import { priceModeLabels } from "@/lib/products/pricing";
import { effectiveSelling, sellingText, sellsBy, type Selling } from "@/lib/products/selling";
import { namedChoiceFields } from "@/lib/products/variants";
import { usePageAssistantContext } from "@/components/business-assistant/workspace";
import { useManualOperation } from "@/components/dashboard/operation-button";
import { RowMenu, type RowMenuItem } from "@/components/dashboard/row-menu";
import { Icon } from "@/components/dashboard/icon";
import { ReadinessList } from "./readiness-list";
import { filledFields, productReadiness } from "@/lib/products/readiness";
import { countsStock, effectiveQuantity, stockDeductLabels, stockModeLabels, stockReasonLabels, type StockMovement, type StockSettings } from "@/lib/products/stock";
import { BackLink } from "@/components/dashboard/ui";
import { OrderPreviewPanel } from "./order-preview-panel";
import { formatDate } from "./format-date";
import { productPhotos } from "@/lib/products/photos";
import { ProductEditor } from "./editor";
import { ProductPublishToggle } from "./publish-toggle";
import { ProductContentDialog } from "./content-dialog";
import type { OrderPreviewState } from "@/lib/orders/order-preview-load";
import type { FieldUsage } from "@/lib/items/field-visibility";

/** Whether the owner already confirmed the order preview as it is now (or there is nothing to confirm). */
const state = (preview: OrderPreviewState | null) => !preview || Boolean(preview.blocked) || preview.review?.current === true;
const STATUS_LABEL: Record<string, string> = { archived: "I arkivuar", active: "Publik", draft: "Draft", unlinked: "I palidhur" };
type Tab = "overview" | "variants" | "stock" | "media" | "workflow";


/** The product page in view mode: a header with name, status, «Përditëso» and a menu; tabs; the product itself
 * first (photo, price, description) with what is not shown elsewhere; the key data as label–value rows; and
 * on «Procesi» how the agent takes its order. "Përditëso" opens the existing form (`?edit=1`). */
export function ProductDetail({ slug, product, workflows, kind, fields = [], stock, movements = [], orderPreview = null, usage, delivery = null, ordersWebsite = null, selling }: {
  slug: string;
  product: ProductRow;
  workflows: Option[];
  kind?: string;
  fields?: BusinessField[];
  /** How the business counts stock; without it there is no stock tab. */
  stock?: StockSettings;
  /** The product's latest stock changes, newest first. */
  movements?: StockMovement[];
  /** «Si do ta marrë Agjenti porosinë», built on the server from the agent's own rules. */
  orderPreview?: OrderPreviewState | null;
  /** For the product editor that «Ndrysho» opens. */
  usage?: FieldUsage;
  /** The business's delivery methods, to name the ones this product allows. */
  delivery?: import("@/lib/fulfillment/model").ProductDeliveryMethod[] | null;
  /** The website the orders go to (its host): it then delivers them, whatever this product's methods. */
  ordersWebsite?: string | null;
  /** How the business sells; the product follows it or has its own way. */
  selling?: Selling | null;
}) {
  usePageAssistantContext({ entityType: "product", entityId: product.id, selectionLabel: product.name });
  const [tab, setTab] = useState<Tab>("overview");
  const [longText, setLongText] = useState(false);
  const [editingContent, setEditingContent] = useState(false);
  const base = `/b/${slug}/products/${product.id}`;
  const edit = (anchor = "") => `${base}?edit=1${anchor}`;
  const status = catalogStatus(product);
  const kindId = product.item_kind ?? kind ?? "product";
  const extra = attributeFields(fields);
  const choices = variantFields(namedChoiceFields(product, fields));
  const variants = product.variants ?? [];
  const activeVariants = variants.filter(v => v.is_active).length;
  const businessWorkflow = workflows.find(w => w.businessWorkflow)?.businessWorkflow;
  const price = productPriceText(product);
  const inCatalog = product.is_active && !product.archived_at;
  const values = product.attributes ?? {};
  const details = fieldsOf(kindId, extra).flatMap(f => {
    const text = attributeDetails(kindId, { [f.key]: values[f.key] }, extra);
    return text ? [[f.label, text.slice(f.label.length + 2)] as const] : [];
  });
  const lists = choices.flatMap(f => {
    const list = values[f.key];
    return Array.isArray(list) && list.length ? [[f.label, `${list.join(", ")}${f.unit ? ` ${f.unit}` : ""}`] as const] : [];
  });
  const label = (options: Record<string, string>) =>
    Object.entries(options).map(([key, value]) => `${choices.find(f => f.key === key)?.label ?? key}: ${value}`).join(" · ");
  const soldAs = effectiveSelling(product.selling ?? null, selling ?? null);
  const soldAnotherWay = soldAs && !sellsBy(soldAs, "chat") ? sellingText(soldAs) : undefined;
  const photos = productPhotos(product);
  const readiness = productReadiness({ ...product, name: product.name, description: product.description, image: product.image_url,
    details: filledFields(fieldsOf(kindId, extra).map(f => f.key), values),
    // The agent's own process takes every public product's orders; no workflow is linked to a product.
    workflow: true,
    informationOnly: product.agent_orders === false, soldAnotherWay,
    active: product.is_active, archived: Boolean(product.archived_at), availability: product.availability });

  const archive = useManualOperation(slug, product.archived_at ? "product.restore" : "product.archive");
  const removal = useManualOperation(slug, "product.delete", `/b/${slug}/products`);
  const menu: RowMenuItem[] = [
    { label: product.archived_at ? "Rikthe si draft" : "Arkivo produktin", disabled: archive.busy, onSelect: () => void archive.prepare({ id: product.id }) },
    { label: "Fshi produktin", danger: true, disabled: removal.busy, onSelect: () => void removal.prepare({ id: product.id }) },
  ];
  const tabs: [Tab, string, string][] = [
    ["overview", "Përmbledhje", "info"],
    ...(choices.length || variants.length ? [["variants", variants.length ? `Variante (${variants.length})` : "Variante", "products"] as [Tab, string, string]] : []),
    ...(stock ? [["stock", "Gjendja", "reports"] as [Tab, string, string]] : []),
    ["media", photos.length ? `Media (${photos.length})` : "Media", "image"],
    ["workflow", "Procesi", "orders"],
  ];
  const counted = countsStock(product);
  const stockFor = (variant?: { stock_quantity?: number | null }) => effectiveQuantity(product, variant);
  const stockSummary = !stock ? null : product.source === "linked" ? "Nga uebi" : !counted ? "Nuk ndiqet"
    : product.stock_mode === "unique" ? (stockFor() ?? 1) > 0 ? "Copë unike · në shitje" : "Copë unike · shitur"
    : stockFor() === null ? "Sipas varianteve" : `${stockFor()}${product.price_unit ? ` ${product.price_unit}` : ""}`;

  const required = readiness.filter(item => !item.optional);
  const allReady = readiness.every(item => item.done);
  const description = (product.description ?? "").trim();
  // Imported descriptions often run their bullet points on one line: each starts its own line here (display only).
  const descriptionText = description.replace(/\s+•\s*/g, "\n• ");
  const longDescription = descriptionText.length > 320 || descriptionText.split("\n").length > 5;
  const unreviewed = !state(orderPreview);
  const ordersCapability = businessWorkflow?.automatic?.readiness.find(r => r.capability === "orders");
  const activeMethods = delivery?.filter(m => m.isActive) ?? [];
  const deliveryText = product.fulfillment_method_ids
    ? delivery?.filter(m => product.fulfillment_method_ids!.includes(m.id)).map(m => m.label).join(", ") || "Asnjë mënyrë aktive"
    : "Me çdo mënyrë të biznesit";
  const preview = (
    <OrderPreviewPanel slug={slug} productId={product.id} state={orderPreview} currency={product.currency}
      editor={<ProductEditor key={product.id + (product.updated_at ?? "")} slug={slug} product={product} workflows={workflows} kind={kindId} fields={fields} usage={usage} stock={stock} selling={selling} />} />
  );
  return (
    <div className="product-detail">
      <header className="product-detail-head">
        <BackLink href={`/b/${slug}/products`}>Produktet</BackLink>
        <div className="product-detail-title">
          <h1>{product.name}</h1>
          {!(status === "active" || status === "draft") && <span className={`product-status is-${status}`}>{STATUS_LABEL[status] ?? status}</span>}
          <span className="product-detail-actions">
            {(status === "active" || status === "draft") && <ProductPublishToggle slug={slug} id={product.id} active={product.is_active} updatedAt={product.updated_at} />}
            <Link className="btn btn-primary" href={edit()}><Icon name="edit" size={15} /> Përditëso</Link>
            <RowMenu label={`Më shumë për ${product.name}`} title={product.name} items={menu} />
          </span>
        </div>
      </header>

      <div className="product-detail-tabs" role="tablist" aria-label="Seksionet e produktit">
        {tabs.map(([id, text, icon]) => (
          <button key={id} type="button" role="tab" id={`product-tab-${id}`} aria-selected={tab === id} aria-controls={`product-panel-${id}`}
            className={tab === id ? "is-active" : ""} onClick={() => setTab(id)}><Icon name={icon} size={15} />{text}</button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="product-detail-panel" role="tabpanel" id="product-panel-overview" aria-labelledby="product-tab-overview">
          {/* After creating or importing, and after a change, until the owner marks the order preview reviewed. */}
          {unreviewed && <div className="product-detail-notice" role="status">
            <Icon name="info" size={18} />
            <span><strong>{orderPreview?.review ? "Si e merr Agjenti porosinë ndryshoi." : "Shiko si e merr Agjenti porosinë."}</strong> Çfarë pyet klientin dhe me çfarë radhe, para se të marrë porosi.</span>
            <button type="button" className="btn btn-ghost btn-small" onClick={() => setTab("workflow")}>Rishiko <Icon name="arrow" size={14} /></button>
          </div>}
          <section className="panel product-detail-summary">
            <button type="button" className="product-detail-content-edit" aria-label="Ndrysho emrin dhe përshkrimin" title="Ndrysho emrin dhe përshkrimin"
              onClick={() => setEditingContent(true)}><Icon name="edit" size={15} /></button>
            <div className="product-detail-photo">
              {product.image_url ? <img src={product.image_url} alt={product.name} /> : <Icon name="image" size={40} />}
            </div>
            <div className="product-detail-info">
              <strong className="product-detail-price">{price}</strong>
              <span className="product-detail-price-mode">{priceModeLabels[effectivePrice(product, variants).price_mode]}</span>
              {product.availability && product.availability !== "available" && <div className="product-detail-chips">
                <span className={`product-availability is-${product.availability}`}>{availabilityLabels[product.availability]}</span>
              </div>}
              {description ? <>
                <p className={`product-detail-description${longDescription && !longText ? " is-clamped" : ""}`}>{descriptionText}</p>
                {longDescription && <button type="button" className="product-detail-more" aria-expanded={longText} onClick={() => setLongText(v => !v)}>
                  {longText ? "Shfaq më pak" : "Shfaq më shumë"}</button>}
              </> : <p className="product-detail-description muted-copy">Ende pa përshkrim. <button type="button" className="inline-link" onClick={() => setEditingContent(true)}>Shto përshkrim →</button></p>}
            </div>
            <dl className="product-detail-tiles">
              {(variants.length > 0 || choices.length > 0) && <div><Icon name="products" size={18} /><dt>Variantet</dt>
                <dd>{variants.length ? (activeVariants === variants.length ? variants.length : `${activeVariants} nga ${variants.length}`) : "Asnjë"}</dd></div>}
              {stockSummary && <div><Icon name="reports" size={18} /><dt>Gjendja</dt><dd>{stockSummary}</dd></div>}
              <div><Icon name="cart" size={18} /><dt>{soldAs ? "Si shitet" : "Porositë nga Agjenti"}</dt><dd>{soldAs ? sellingText(soldAs) : product.agent_orders === false ? "Vetëm për informim" : inCatalog ? "Po" : "Pasi publikohet"}</dd></div>
              {ordersWebsite ? <div><Icon name="car" size={18} /><dt>Dorëzimi</dt><dd>Nga webi</dd></div>
                : activeMethods.length > 1 && <div><Icon name="car" size={18} /><dt>Dorëzimi</dt><dd>{deliveryText}</dd></div>}
            </dl>
            {editingContent && <ProductContentDialog slug={slug} product={product} onClose={() => setEditingContent(false)} />}
          </section>

          <div className="product-detail-columns">
            <section className="panel product-detail-card">
              <div className="product-detail-card-head">
                <h2><Icon name="file" size={17} />Të dhënat kryesore</h2>
              </div>
              <dl className="product-detail-rows">
                <div><dt>Kodi</dt><dd>{product.sku || "—"}</dd></div>
                {details.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}
                <div><dt>Krijuar më</dt><dd>{formatDate(product.created_at)}</dd></div>
                <div><dt>Përditësuar më</dt><dd>{formatDate(product.updated_at)}</dd></div>
              </dl>
            </section>
            <section className="panel product-detail-card">
              <div className="product-detail-card-head">
                <h2><Icon name="spark" size={17} />Gati për Agjentin</h2>
                <span className="product-detail-count">{required.filter(item => item.done).length}/{required.length}</span>
              </div>
              {allReady ? <p className="product-detail-ready"><Icon name="check" size={16} />Agjenti ka gjithçka që i duhet për këtë produkt.</p>
                : <ReadinessList headless items={readiness} hrefFor={anchor => edit(`#${anchor}`)} />}
            </section>
          </div>
        </div>
      )}

      {tab === "variants" && (
        <div className="product-detail-panel" role="tabpanel" id="product-panel-variants" aria-labelledby="product-tab-variants">
          <section className="panel product-detail-card">
            <div className="product-detail-card-head">
              <h2><Icon name="products" size={17} />Variantet dhe çmimet</h2>
              <Link className="btn btn-ghost" href={edit("#product-variants")}><Icon name="edit" size={15} /> Ndrysho</Link>
            </div>
            {lists.length > 0 && (
              <dl className="product-detail-rows">
                {lists.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}
              </dl>
            )}
            {variants.length > 0 ? (
              <div className="product-table-scroll product-detail-variants">
                <table className="product-table">
                  <thead><tr><th>Varianti</th><th>Kodi</th><th>Çmimi</th><th>Në shitje</th></tr></thead>
                  <tbody>
                    {variants.map((v, i) => (
                      <tr key={v.id ?? i}>
                        <td>{label(v.options)}</td>
                        <td>{v.sku || "—"}</td>
                        <td className="product-table-price">{v.price_amount === null ? <span className="muted-copy">si produkti</span> : productMoney(v.price_amount, product.currency)}
                          {Object.entries(readOtherPrices(v.other_prices, product.currency)).map(([code, amount]) => <span key={code}> · {productMoney(amount, code)}</span>)}</td>
                        <td>{v.is_active ? "Po" : "Jo"}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : !lists.length && <p className="muted-copy">Ky produkt nuk ka ende variante. Shtoji te “Ndrysho”, ose shto fusha “Zgjedh klienti” te <Link className="inline-link" href={`/b/${slug}/products/structure#fields`}>Cilësimet</Link>.</p>}
          </section>
        </div>
      )}

      {tab === "stock" && stock && (
        <div className="product-detail-panel" role="tabpanel" id="product-panel-stock" aria-labelledby="product-tab-stock">
          <section className="panel product-detail-card">
            <div className="product-detail-card-head">
              <h2><Icon name="reports" size={17} />Gjendja</h2>
              {product.source !== "linked" && <Link className="btn btn-ghost" href={edit("#product-stock")}><Icon name="edit" size={15} /> Ndrysho</Link>}
            </div>
            {product.source === "linked" ? <p className="muted-copy">Ky produkt vjen nga uebi i biznesit: stoku i tij mbahet atje.</p>
              : !counted ? <p className="muted-copy">Stoku i këtij produkti nuk ndiqet. Agjenti nuk flet për sasi dhe porosia nuk kufizohet. <Link className="inline-link" href={edit("#product-stock")}>Fillo ta ndjekësh →</Link></p>
              : <>
                <dl className="product-detail-tiles product-stock-tiles">
                  <div><Icon name="reports" size={18} /><dt>Në gjendje</dt><dd>{stockSummary}</dd></div>
                  <div><Icon name="check" size={18} /><dt>Mënyra</dt><dd>{stockModeLabels[product.stock_mode ?? "off"].label}</dd></div>
                  <div><Icon name="cart" size={18} /><dt>Ulet</dt><dd>{stockDeductLabels[stock.deduct].label}</dd></div>
                </dl>
                <dl className="product-detail-rows">
                  {variants.filter(v => v.is_active && v.stock_quantity != null).map((v, i) => <div key={v.id ?? i}><dt>{label(v.options)}</dt><dd>{v.stock_quantity}</dd></div>)}
                  <div><dt>Me porositë</dt><dd>{stockDeductLabels[stock.deduct].effect}<small><Link className="inline-link" href={`/b/${slug}/products/structure#stock`}>Ndrysho rregullin →</Link></small></dd></div>
                </dl>
                <h3 className="product-stock-history-title"><Icon name="history" size={16} />Historiku</h3>
                {movements.length ? (
                  <div className="product-table-scroll product-detail-variants">
                    <table className="product-table product-stock-table">
                      <thead><tr><th>Ndryshimi</th><th>Arsyeja</th><th>Mbeten</th><th>Data</th></tr></thead>
                      <tbody>
                        {movements.map(m => {
                          const variant = m.variant_id ? variants.find(v => v.id === m.variant_id) : undefined;
                          return <tr key={m.id}>
                            <td><strong className={m.delta < 0 ? "is-out" : "is-in"}>{m.delta > 0 ? "+" : ""}{m.delta}</strong></td>
                            <td>{stockReasonLabels[m.reason]}{variant ? ` · ${label(variant.options)}` : ""}
                              {m.order_id && <small><Link className="inline-link" href={`/b/${slug}/orders?order=${m.order_id}`}>Shiko porosinë →</Link></small>}</td>
                            <td>{m.quantity_after ?? "—"}</td>
                            <td>{formatDate(m.created_at)}</td>
                          </tr>;
                        })}
                      </tbody>
                    </table>
                  </div>
                ) : <p className="muted-copy">Ende pa ndryshime.</p>}
              </>}
          </section>
        </div>
      )}

      {tab === "media" && (
        <div className="product-detail-panel" role="tabpanel" id="product-panel-media" aria-labelledby="product-tab-media">
          <section className="panel product-detail-card">
            <div className="product-detail-card-head">
              <h2><Icon name="image" size={17} />Foto</h2>
              <Link className="btn btn-ghost" href={edit("#product-media")}><Icon name="edit" size={15} /> {photos.length ? "Ndrysho fotot" : "Shto foto"}</Link>
            </div>
            {photos.length ? <ol className="product-detail-gallery">
              {photos.map((photo, index) => <li key={photo.url}>
                <div className="product-detail-media">
                  <img src={photo.url} alt={photo.title || product.name} />
                  {index === 0 && <span className="product-photo-cover">Kopertina</span>}
                </div>
                <p>{photo.title || <span className="muted-copy">Pa titull</span>}</p>
              </li>)}
            </ol> : <div className="product-detail-media"><span><Icon name="image" size={36} /><small>Ende pa foto</small></span></div>}
          </section>
        </div>
      )}

      {tab === "workflow" && (
        <div className="product-detail-panel" role="tabpanel" id="product-panel-workflow" aria-labelledby="product-tab-workflow">
          {preview}
          <section className="panel product-detail-card">
            <div className="product-detail-card-head">
              <h2><Icon name="workflows" size={17} />Porosia e këtij produkti</h2>
              <Link className="btn btn-ghost" href={edit("#product-process")}><Icon name="edit" size={15} /> Ndrysho</Link>
            </div>
            <dl className="product-detail-rows">
              {soldAs && <div><dt>Si shitet</dt><dd>{sellingText(soldAs)}<small>{product.selling?.primary ? "Vetëm ky produkt." : "Si i gjithë biznesi."}</small></dd></div>}
              <div><dt>Agjenti</dt><dd>{soldAnotherWay ? <>Nuk merr porosi në bisedë<small>E prezanton dhe e çon klientin atje ku shitet.</small></>
                : product.agent_orders === false
                ? <>Vetëm për informim<small>E prezanton produktin, por nuk merr porosi për të.</small></>
                : ordersCapability && !ordersCapability.ready ? <>Nuk merr porosi ende<small>{ordersCapability.reason}</small></>
                : inCatalog ? "Merr porosi dhe e konfirmon me klientin para se ta ruajë" : <>Merr porosi pasi produkti publikohet<small>Tani është {STATUS_LABEL[status]?.toLowerCase() ?? status}.</small></>}</dd></div>
              {ordersWebsite && activeMethods.length <= 1 ? <div><dt>Dorëzimi</dt><dd>Nga webi<small>Porositë i dërgohen {ordersWebsite}, që menaxhon dorëzimin dhe pagesën. <Link className="inline-link" href={`/b/${slug}/orders/settings#delivery`}>Porositë → Cilësimet</Link></small></dd></div>
                : activeMethods.length > 1 && <div><dt>Dorëzimi</dt><dd>{deliveryText}<small>{ordersWebsite ? `Mënyrat e webit (${ordersWebsite}), që i dërgon porositë. ` : ""}Mënyrat te <Link className="inline-link" href={`/b/${slug}/orders/settings#delivery`}>Porositë → Cilësimet</Link></small></dd></div>}
              <div><dt>Procesi</dt><dd>{businessWorkflow?.automatic
                ? <>Agjenti e ndërton vetë nga produktet dhe cilësimet<small><Link className="inline-link" href={`/b/${slug}/agents/process`}>Çfarë bën Agjenti →</Link></small></>
                : businessWorkflow ? <>{businessWorkflow.name} · {businessWorkflow.status}<small><Link className="inline-link" href={`/b/${slug}/workflows`}>Shiko procesin →</Link></small></>
                : <span className="muted-copy">Nuk u verifikua. Provo përsëri pas pak.</span>}</dd></div>
            </dl>
          </section>
        </div>
      )}
      {archive.dialog}
      {removal.dialog}
    </div>
  );
}
