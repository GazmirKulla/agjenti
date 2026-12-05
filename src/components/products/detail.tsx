"use client";
import Link from "next/link";
import { useState } from "react";
import { attributeDetails, availabilityLabels, fieldsOf } from "@/lib/items/kinds";
import { attributeFields, variantFields, type BusinessField } from "@/lib/items/fields";
import { catalogStatus, productMoney, type Option, type ProductRow } from "@/lib/products/catalog";
import { priceMode, priceModeLabels } from "@/lib/products/pricing";
import { usePageAssistantContext } from "@/components/business-assistant/workspace";
import { useManualOperation } from "@/components/dashboard/operation-button";
import { RowMenu, type RowMenuItem } from "@/components/dashboard/row-menu";
import { Icon } from "@/components/dashboard/icon";
import { ProductBusinessWorkflow } from "./business-workflow";
import { ReadinessList } from "./readiness-list";
import { filledFields, productReadiness } from "@/lib/products/readiness";
import { countsStock, effectiveQuantity, stockCustomerSentence, stockDeductLabels, stockModeLabels, stockReasonLabels, type StockMovement, type StockSettings } from "@/lib/products/stock";
import { BackLink } from "@/components/dashboard/ui";
import { OrderPreviewPanel } from "./order-preview-panel";
import { formatDate } from "./format-date";
import { productPhotos } from "@/lib/products/photos";
import { ProductEditor } from "./editor";
import type { OrderPreviewState } from "@/lib/orders/order-preview-load";
import type { FieldUsage } from "@/lib/items/field-visibility";

const STATUS_LABEL: Record<string, string> = { archived: "I arkivuar", active: "Publik", draft: "Draft", unlinked: "I palidhur" };
type Tab = "overview" | "variants" | "stock" | "media" | "workflow";


/** The product page in view mode, in the layout of the new design: a header with name, status and
 * a menu; tabs; a summary card with three tiles; the key data as label–value rows. "Përditëso"
 * opens the existing form (`?edit=1`), so every field keeps working as before. */
export function ProductDetail({ slug, product, workflows, kind, fields = [], stock, movements = [], orderPreview = null, usage, delivery = null }: {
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
}) {
  usePageAssistantContext({ entityType: "product", entityId: product.id, selectionLabel: product.name });
  const [tab, setTab] = useState<Tab>("overview");
  const base = `/b/${slug}/products/${product.id}`;
  const edit = (anchor = "") => `${base}?edit=1${anchor}`;
  const status = catalogStatus(product);
  const kindId = product.item_kind ?? kind ?? "product";
  const extra = attributeFields(fields);
  const choices = variantFields(fields);
  const variants = product.variants ?? [];
  const activeVariants = variants.filter(v => v.is_active).length;
  const businessWorkflow = workflows.find(w => w.businessWorkflow)?.businessWorkflow;
  const price = productMoney(product.price_amount, product.currency, { mode: product.price_mode, max: product.price_max, unit: product.price_unit });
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
  const photos = productPhotos(product);
  const readiness = productReadiness({ ...product, name: product.name, description: product.description, image: product.image_url,
    details: filledFields(fieldsOf(kindId, extra).map(f => f.key), values),
    // The agent's own process takes every public product's orders; no workflow is linked to a product.
    workflow: true,
    informationOnly: product.agent_orders === false,
    active: product.is_active, archived: Boolean(product.archived_at), availability: product.availability });

  const archive = useManualOperation(slug, product.archived_at ? "product.restore" : "product.archive");
  const removal = useManualOperation(slug, "product.delete", `/b/${slug}/products`);
  const menu: RowMenuItem[] = [
    { label: "Përditëso produktin", href: edit() },
    { label: product.archived_at ? "Rikthe si draft" : "Arkivo produktin", disabled: archive.busy, onSelect: () => void archive.prepare({ id: product.id }) },
    { label: "Fshi produktin", danger: true, disabled: removal.busy, onSelect: () => void removal.prepare({ id: product.id }) },
  ];
  const tabs: [Tab, string][] = [
    ["overview", "Përmbledhje"],
    ...(choices.length || variants.length ? [["variants", variants.length ? `Variante (${variants.length})` : "Variante"] as [Tab, string]] : []),
    ...(stock ? [["stock", "Gjendja"] as [Tab, string]] : []),
    ["media", "Media"],
    ["workflow", "Procesi"],
  ];
  const counted = countsStock(product);
  const stockFor = (variant?: { stock_quantity?: number | null }) => effectiveQuantity(product, variant);
  const stockSummary = !stock ? null : product.source === "linked" ? "Nga uebi" : !counted ? "Nuk ndiqet"
    : product.stock_mode === "unique" ? (stockFor() ?? 1) > 0 ? "Copë unike · në shitje" : "Copë unike · shitur"
    : stockFor() === null ? "Sipas varianteve" : `${stockFor()}${product.price_unit ? ` ${product.price_unit}` : ""}`;

  const preview = (
    <OrderPreviewPanel slug={slug} productId={product.id} state={orderPreview} currency={product.currency}
      editor={<ProductEditor key={product.id + (product.updated_at ?? "")} slug={slug} product={product} workflows={workflows} kind={kindId} fields={fields} usage={usage} stock={stock} />} />
  );
  return (
    <div className="product-detail">
      <header className="product-detail-head">
        <BackLink href={`/b/${slug}/products`}>Produktet</BackLink>
        <div className="product-detail-title">
          <h1>{product.name}</h1>
          <span className={`product-status is-${status}`}>{STATUS_LABEL[status] ?? status}</span>
          <span className="product-detail-menu"><RowMenu label={`Më shumë për ${product.name}`} title={product.name} items={menu} /></span>
        </div>
        <p>Detajet e produktit, çmimi, variantet dhe si e merr agjenti porosinë.</p>
      </header>

      <div className="product-detail-tabs" role="tablist" aria-label="Seksionet e produktit">
        {tabs.map(([id, text]) => (
          <button key={id} type="button" role="tab" id={`product-tab-${id}`} aria-selected={tab === id} aria-controls={`product-panel-${id}`}
            className={tab === id ? "is-active" : ""} onClick={() => setTab(id)}>{text}</button>
        ))}
      </div>

      {tab === "overview" && (
        <div className="product-detail-panel" role="tabpanel" id="product-panel-overview" aria-labelledby="product-tab-overview">
          {/* After creating or importing, and after a change, until the owner marks it reviewed. */}
          {orderPreview?.review?.current !== true && preview}
          <section className="panel product-detail-summary">
            <div className="product-detail-photo">
              {product.image_url ? <img src={product.image_url} alt={product.name} /> : <Icon name="products" size={40} />}
            </div>
            <div className="product-detail-info">
              <h2>{product.name}</h2>
              <strong className="product-detail-price">{price}</strong>
              <div className="product-detail-chips">
                {product.sku && <span className="product-chip">Kodi: {product.sku}</span>}
                {product.availability && product.availability !== "available" && <span className={`product-availability is-${product.availability}`}>{availabilityLabels[product.availability]}</span>}
              </div>
              <p>{product.description || "Ende pa përshkrim."}</p>
            </div>
            <dl className="product-detail-tiles">
              <div><dt>Statusi</dt><dd>{STATUS_LABEL[status] ?? status}</dd></div>
              <div><dt>Variantet</dt><dd>{variants.length ? (activeVariants === variants.length ? variants.length : `${activeVariants} nga ${variants.length}`) : "—"}</dd></div>
              <div><dt>Në katalog</dt><dd>{inCatalog ? "Po" : "Jo"}</dd></div>
              {stockSummary && <div><dt>Gjendja</dt><dd>{stockSummary}</dd></div>}
            </dl>
          </section>

          <div className="product-detail-columns">
            <section className="panel product-detail-card">
              <div className="product-detail-card-head">
                <h2>Të dhënat kryesore</h2>
                <Link className="btn btn-ghost" href={edit()}><Icon name="edit" size={15} /> Përditëso</Link>
              </div>
              <dl className="product-detail-rows">
                <div><dt>Kodi</dt><dd>{product.sku || "—"}</dd></div>
                <div><dt>Çmimi</dt><dd>{price}<small>{priceModeLabels[priceMode(product.price_mode)]}</small></dd></div>
                {details.map(([name, text]) => <div key={name}><dt>{name}</dt><dd>{text}</dd></div>)}
                <div><dt>Krijuar më</dt><dd>{formatDate(product.created_at)}</dd></div>
                <div><dt>Përditësuar më</dt><dd>{formatDate(product.updated_at)}</dd></div>
              </dl>
            </section>
            <section className="panel product-detail-card">
              <div className="product-detail-card-head">
                <h2>Gati për Agjentin</h2>
              </div>
              <ReadinessList items={readiness} hrefFor={anchor => edit(`#${anchor}`)} />
            </section>
          </div>
        </div>
      )}

      {tab === "variants" && (
        <div className="product-detail-panel" role="tabpanel" id="product-panel-variants" aria-labelledby="product-tab-variants">
          <section className="panel product-detail-card">
            <div className="product-detail-card-head">
              <h2>Variantet dhe çmimet</h2>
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
                        <td className="product-table-price">{v.price_amount === null ? <span className="muted-copy">si produkti</span> : productMoney(v.price_amount, product.currency)}</td>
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
              <h2>Gjendja</h2>
              {product.source !== "linked" && <Link className="btn btn-ghost" href={edit("#product-stock")}><Icon name="edit" size={15} /> Ndrysho</Link>}
            </div>
            {product.source === "linked" ? <p className="muted-copy">Ky produkt vjen nga uebi i biznesit: stoku i tij mbahet atje.</p>
              : !counted ? <p className="muted-copy">Stoku i këtij produkti nuk ndiqet. Agjenti nuk flet për sasi dhe porosia nuk kufizohet. <Link className="inline-link" href={edit("#product-stock")}>Fillo ta ndjekësh →</Link></p>
              : <>
                <dl className="product-detail-rows">
                  <div><dt>Mënyra</dt><dd>{stockModeLabels[product.stock_mode ?? "off"].label}</dd></div>
                  {stockFor() !== null && <div><dt>Sasia</dt><dd>{stockFor()}{product.price_unit ? ` ${product.price_unit}` : ""}</dd></div>}
                  {variants.filter(v => v.is_active && v.stock_quantity != null).map((v, i) => <div key={v.id ?? i}><dt>{label(v.options)}</dt><dd>{v.stock_quantity}</dd></div>)}
                  <div><dt>Nëse klienti pyet</dt><dd>{variants.some(v => v.stock_quantity != null) ? "Agjenti e thotë për çdo variant veç." : stockCustomerSentence(stockFor(), stock, product.price_unit)}</dd></div>
                  <div><dt>Porositë</dt><dd>{stockDeductLabels[stock.deduct].effect} <Link className="inline-link" href={`/b/${slug}/products/structure#stock`}>Ndrysho rregullin →</Link></dd></div>
                </dl>
                <h3 className="product-stock-history-title">Historiku</h3>
                {movements.length ? (
                  <ul className="product-stock-history">
                    {movements.map(m => (
                      <li key={m.id}>
                        <strong className={m.delta < 0 ? "is-out" : "is-in"}>{m.delta > 0 ? "+" : ""}{m.delta}</strong>
                        <span>{stockReasonLabels[m.reason]}{m.order_id && <> · <Link className="inline-link" href={`/b/${slug}/orders?order=${m.order_id}`}>porosia</Link></>}
                          {m.variant_id && variants.find(v => v.id === m.variant_id) ? ` · ${label(variants.find(v => v.id === m.variant_id)!.options)}` : ""}</span>
                        <small>{m.quantity_after !== null ? `mbeten ${m.quantity_after} · ` : ""}{formatDate(m.created_at)}</small>
                      </li>
                    ))}
                  </ul>
                ) : <p className="muted-copy">Ende pa ndryshime.</p>}
              </>}
          </section>
        </div>
      )}

      {tab === "media" && (
        <div className="product-detail-panel" role="tabpanel" id="product-panel-media" aria-labelledby="product-tab-media">
          <section className="panel product-detail-card">
            <div className="product-detail-card-head">
              <h2>Foto</h2>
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
          <section className="panel product-detail-card">
            <div className="product-detail-card-head">
              <h2>Si e merr agjenti porosinë</h2>
              <Link className="btn btn-ghost" href={edit("#product-process")}><Icon name="edit" size={15} /> Ndrysho</Link>
            </div>
            <ProductBusinessWorkflow slug={slug} workflow={businessWorkflow} product={product} />
            {delivery && delivery.filter(m => m.isActive).length > 1 && <dl className="product-detail-rows">
              <div><dt>Dorëzimi</dt><dd>{product.fulfillment_method_ids
                ? delivery.filter(m => product.fulfillment_method_ids!.includes(m.id)).map(m => m.label).join(", ") || "Asnjë mënyrë aktive"
                : "Me çdo mënyrë të biznesit"}</dd></div>
            </dl>}
          </section>
          {preview}
        </div>
      )}
      {archive.dialog}
      {removal.dialog}
    </div>
  );
}
