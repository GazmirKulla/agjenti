"use client";
import { measureUnits, priceUnitChoice, type PriceUnitChoice } from "@/lib/products/price-units";
import Link from "next/link";
import { useEffect, useRef, useState, useTransition } from "react";
import { suggestProductFields } from "@/lib/products/ai-actions";
import { priceModeLabels, priceModes, priceMode } from "@/lib/products/pricing";
import { ProductBusinessWorkflow } from "@/components/products/business-workflow";
import type { Option } from "@/lib/products/catalog";
import { availabilityLabels, fieldsOf, itemKind } from "@/lib/items/kinds";
import { askFields, attributeFields, variantFields, type BusinessField } from "@/lib/items/fields";
import { shownFieldKeys, type FieldUsage } from "@/lib/items/field-visibility";
import type { ProductVariant } from "@/lib/products/variants";
import { VariantEditor } from "@/components/products/variant-editor";
import { StockSection } from "@/components/products/stock-section";
import { ProductSellingChoice } from "@/components/products/selling-choice";
import { effectiveSelling, sellingText, sellsBy, type ProductSelling, type Selling } from "@/lib/products/selling";
import { ProductDelivery } from "@/components/products/product-delivery";
import type { ProductDeliveryMethod } from "@/lib/fulfillment/model";
import { filledFields } from "@/lib/products/readiness";
import type { StockMode, StockSettings } from "@/lib/products/stock";
import { PRODUCT_CURRENCIES, productCurrencyLabel } from "@/lib/products/currencies";

type ProductFieldValues = {
  id?: string;
  name?: string;
  sku?: string | null;
  description?: string | null;
  image_url?: string | null;
  price_amount?: number | null;
  price_mode?: string | null;
  price_max?: number | null;
  price_unit?: string | null;
  currency?: string | null;
  is_active?: boolean;
  agent_orders?: boolean;
  selling?: ProductSelling | null;
  fulfillment_method_ids?: string[] | null;
  attributes?: Record<string, string | number | boolean | string[]>;
  availability?: string;
  variants?: ProductVariant[];
  source?: string | null;
  stock_mode?: StockMode;
  stock_quantity?: number | null;
  visual_draft?: { id: string; name: string; status: string } | null;
  visual_workflow?: { flowId: string; name: string } | null;
};

/** What the price is for: an article (nothing is said to the customer), a measure, or the owner's own unit. */
function PriceUnitSelect({ value }: { value?: string | null }) {
  const [choice, setChoice] = useState(priceUnitChoice(value));
  return <>
    <label className="form-label">
      Çmimi është për
      <select className="field" value={choice} onChange={e => setChoice(e.target.value as PriceUnitChoice)}>
        <option value="article">Artikull</option>
        {measureUnits.map(m => <option key={m.value} value={m.value}>{m.label}</option>)}
        <option value="other">Tjetër…</option>
      </select>
    </label>
    {choice === "other" ? <label className="form-label">
      Shkruaje vetë
      <input name="price_unit" className="field" maxLength={20} required placeholder="P.sh. karton, palë, set" defaultValue={priceUnitChoice(value) === "other" ? value ?? "" : ""} />
      <small className="muted-copy">Agjenti ia thotë klientit në gjuhën e tij.</small>
    </label> : <input type="hidden" name="price_unit" value={choice === "article" ? "" : choice} />}
  </>;
}

/** The product's one status: public (the agent offers and sells it) or not, a draft it does not see. */
export function PublishSwitch({ defaultChecked }: { defaultChecked: boolean }) {
  return <label className="toggle-label product-publish-switch">
    <span>Publik<small>Kur është i fikur, produkti është draft: Agjenti nuk e sheh.</small></span>
    <input type="hidden" name="publish_switch" value="1" />
    <input className="switch-input" type="checkbox" name="is_active" defaultChecked={defaultChecked} />
  </label>;
}

/**
 * Beside Publik, for kinds held by hand (a flat reserved, a car rented): the owner's hold. "Sold" is not chosen
 * here: it follows the stock (a unique piece whose count is 0), so it is shown, not offered.
 */
export function HoldSelect({ kind, value }: { kind?: string; value?: string }) {
  const holds = itemKind(kind ?? "product").availability;
  if (holds.length < 2) return null;
  if (value === "sold") return <span className="product-hold-sold" title="Ndryshohet te Gjendja: “Është ende në shitje”">{availabilityLabels.sold} · nga stoku</span>;
  return <label className="product-hold">
    <span className="sr-only">Gjendja e ofertës</span>
    <select name="availability" className="field" defaultValue={holds.includes(value as never) ? value : holds[0]}>
      {holds.map(h => <option key={h} value={h}>{availabilityLabels[h]}</option>)}
    </select>
  </label>;
}

export function ProductFields({
  slug,
  product,
  workflows,
  kind,
  fields = [],
  photoAside = false,
  usage,
  autoSuggest = false,
  stock,
  delivery,
  selling,
}: {
  slug: string;
  product?: ProductFieldValues;
  workflows: Option[];
  /** The item kind; when given, its own fields are part of the form. */
  kind?: string;
  /** The business's own product fields and variant choices. */
  fields?: BusinessField[];
  /** The photo is edited beside the form, so there is no Media section here. */
  photoAside?: boolean;
  /** How many of the business's products fill each field: decides which fields show at once. */
  usage?: FieldUsage;
  /** Runs "Plotëso me AI" once when the form opens (a product read from a website). */
  autoSuggest?: boolean;
  /** How the business counts stock; without it the form has no stock section. */
  stock?: StockSettings;
  /** The business's delivery methods; with two or more the product may be limited to some of them. */
  delivery?: ProductDeliveryMethod[] | null;
  /** How the business sells; undefined when not read: the form then leaves the choice out. */
  selling?: Selling | null;
}) {
  const [ownSelling, setOwnSelling] = useState(product?.selling ?? null);
  const soldAs = effectiveSelling(ownSelling, selling ?? null);
  const kindDefinition = kind ? itemKind(kind) : null;
  const itemDefinition = kindDefinition ? { ...kindDefinition, fields: fieldsOf(kindDefinition.id, attributeFields(fields)) } : null;
  const choices = variantFields(fields);
  const own = attributeFields(fields);
  const [initiallyShown] = useState(() => shownFieldKeys(own, product?.attributes, usage));
  const [revealed, setRevealed] = useState<string[]>([]);
  const ownKeys = new Set(own.map(f => f.key));
  const visible = (key: string) => !ownKeys.has(key) || initiallyShown.has(key) || revealed.includes(key);
  const waiting = itemDefinition ? itemDefinition.fields.filter(f => !visible(f.key)) : [];
  const details = useRef<HTMLFieldSetElement>(null);
  const [suggesting, startSuggest] = useTransition();
  const [aiMessage, setAiMessage] = useState<{ error?: string; success?: string }>({});
  // Fills only the empty fields: what the owner typed is never overwritten.
  const suggest = () => startSuggest(async () => {
    const form = details.current?.form;
    if (!form || !itemDefinition) return;
    setAiMessage({});
    const result = await suggestProductFields(slug, new FormData(form));
    if ("error" in result) { setAiMessage({ error: result.error }); return; }
    const filled: string[] = [];
    const input = (name: string) => form.elements.namedItem(name) as HTMLInputElement | HTMLSelectElement | null;
    for (const field of itemDefinition.fields) {
      const value = result.suggestion.values[field.key];
      const element = input(`attr_${field.key}`);
      if (value === undefined || !element) continue;
      if (element instanceof HTMLInputElement && element.type === "checkbox") { if (element.checked) continue; element.checked = value === true; }
      else { if (element.value.trim()) continue; element.value = String(value); }
      filled.push(field.label);
    }
    for (const field of choices) {
      const list = result.suggestion.choices[field.key];
      const element = input(`choices_${field.key}`);
      if (!list?.length || !element || element.value.trim()) continue;
      element.value = list.join("; ");
      filled.push(field.label);
    }
    const keys = [...Object.keys(result.suggestion.values)];
    setRevealed(current => [...new Set([...current, ...keys])]);
    setAiMessage(filled.length
      ? { success: `AI plotësoi: ${filled.join(", ")}. Kontrolloji para se të ruash.` }
      : { error: "AI nuk gjeti të dhëna të qarta për fushat bosh. Shto më shumë te përshkrimi ose plotësoji vetë." });
  });
  const hasFields = !!itemDefinition && (itemDefinition.fields.length > 0 || choices.length > 0);
  const noDetails = hasFields && !!itemDefinition && filledFields(itemDefinition.fields.map(f => f.key), product?.attributes).filled === 0
    && choices.every(f => !(Array.isArray(product?.attributes?.[f.key]) && (product?.attributes?.[f.key] as string[]).length));
  const autoRan = useRef(false);
  useEffect(() => {
    if (!autoSuggest || !hasFields || autoRan.current) return;
    autoRan.current = true;
    suggest();
  });
  const [mode, setMode] = useState(priceMode(product?.price_mode));
  const [stockMode, setStockMode] = useState<StockMode>(product?.stock_mode ?? (product?.id ? "off" : itemKind(kind ?? "product").stockDefault ?? stock?.defaultMode ?? "off"));
  const [stockQuantity, setStockQuantity] = useState(product?.stock_quantity == null ? "" : String(product.stock_quantity));
  return (
    <>
      {itemDefinition && <input type="hidden" name="item_kind" value={itemDefinition.id} />}
      <fieldset id="product-identity" className="grid gap-3">
        <legend className="font-semibold">Identiteti</legend>
        <label className="form-label">
          Emri i produktit
          <input
            name="name"
            className="field"
            required
            minLength={2}
            defaultValue={product?.name ?? ""}
          />
        </label>
        <label className="form-label">
          SKU / kodi
          <input
            name="sku"
            className="field"
            placeholder="opsional"
            defaultValue={product?.sku ?? ""}
          />
        </label>
        <div className="grid gap-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="form-label mb-0">Përshkrimi</span>
          </div>
          <textarea
            name="description"
            className="field"
            rows={3}
            placeholder="Përshkruaj produktin, veçoritë dhe përdorimin e tij."
            defaultValue={product?.description ?? ""}
          />
        </div>
      </fieldset>

      {itemDefinition && (
        <fieldset id="product-details" className="grid gap-3" ref={details}>
          <legend className="font-semibold">Të dhënat</legend>
          {(itemDefinition.fields.length > 0 || choices.length > 0) && (
            // All empty: the agent can only match this product by its name, so filling them is the useful next step.
            <div className={`product-ai-fill${noDetails ? " is-empty" : ""}`}>
              {noDetails && <p><strong>Të dhënat janë bosh.</strong> Agjenti e gjen këtë produkt vetëm kur klienti thotë emrin. AI mund t’i plotësojë nga emri dhe përshkrimi; i kontrollon para se të ruash.</p>}
              <div className="flex flex-wrap items-center gap-3">
                <button type="button" className={noDetails ? "btn btn-primary" : "btn btn-ghost"} onClick={suggest} disabled={suggesting}>
                  {suggesting ? "AI po lexon…" : "✦ Plotëso me AI"}
                </button>
                {!noDetails && <span className="muted-copy">Nga emri dhe përshkrimi; plotëson vetëm fushat bosh.</span>}
              </div>
            </div>
          )}
          {aiMessage.error && <p className="form-feedback form-feedback-error" role="alert">{aiMessage.error}</p>}
          {aiMessage.success && <p className="form-feedback form-feedback-success" role="status">{aiMessage.success}</p>}
          {itemDefinition.fields.length === 0 && (
            <p className="muted-copy">Ende nuk ke fusha. Shto p.sh. Ngjyra, Masa ose Materiali, që Agjenti t’ua tregojë klientëve dhe t’i pyesë para porosisë.</p>
          )}
          <div className="grid gap-3 sm:grid-cols-2">
            {itemDefinition.fields.map((field) => {
              const value = product?.attributes?.[field.key];
              // A field waiting behind "+ Shto të dhënë" stays in the form (hidden), so saving keeps its value.
              const hidden = visible(field.key) ? undefined : { display: "none" } as const;
              if (field.type === "boolean") return (
                <label key={field.key} className="toggle-label" style={hidden} data-field={field.key}>
                  <span>{field.label}</span>
                  <input className="switch-input" type="checkbox" name={`attr_${field.key}`} defaultChecked={value === true} />
                </label>
              );
              if (field.type === "select") return (
                <label key={field.key} className="form-label" style={hidden} data-field={field.key}>
                  {field.label}
                  <select name={`attr_${field.key}`} className="field" defaultValue={typeof value === "string" ? value : ""}>
                    <option value="">—</option>
                    {field.options?.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                  </select>
                </label>
              );
              return (
                <label key={field.key} className="form-label" style={hidden} data-field={field.key}>
                  {field.label}{field.unit ? ` (${field.unit})` : ""}
                  <input name={`attr_${field.key}`} className="field" type={field.type === "number" ? "number" : "text"}
                    min={field.type === "number" ? 0 : undefined} step={field.type === "number" ? "any" : undefined}
                    placeholder={field.placeholder} defaultValue={value === undefined || value === true ? "" : String(value)} />
                </label>
              );
            })}
          </div>
          {waiting.length > 0 && (
            <label className="form-label">
              <span className="sr-only">Shto të dhënë</span>
              <select className="field" value="" aria-label="Shto të dhënë"
                onChange={e => { const key = e.target.value; if (key) setRevealed(current => [...current, key]); }}>
                <option value="">+ Shto të dhënë ({waiting.length})…</option>
                {waiting.map(f => <option key={f.key} value={f.key}>{f.label}{f.unit ? ` (${f.unit})` : ""}</option>)}
              </select>
            </label>
          )}
          <p className="muted-copy">
            {itemDefinition.fields.length > 0 && <>Agjenti i përdor këto të dhëna për të gjetur atë që kërkon klienti. </>}
            <Link className="inline-link" href={`/b/${slug}/products/structure#fields`}>{itemDefinition.fields.length > 0 ? "Ndrysho fushat" : "Shto fushat"} →</Link>
          </p>
        </fieldset>
      )}

      {itemDefinition && choices.length > 0 && (
        <fieldset id="product-choices" className="grid gap-3">
          <legend className="font-semibold">Vlerat që zgjedh klienti</legend>
          <div className="grid gap-3 sm:grid-cols-2">
            {choices.map(field => {
              const list = product?.attributes?.[field.key];
              return (
                <label key={field.key} className="form-label">
                  {field.label}{field.unit ? ` (${field.unit})` : ""}
                  <input name={`choices_${field.key}`} className="field" defaultValue={Array.isArray(list) ? list.join("; ") : ""}
                    placeholder={field.options?.length ? field.options.slice(0, 3).join("; ") : "P.sh. 2; 3; 4"} />
                </label>
              );
            })}
          </div>
          <p className="muted-copy">Ndaji vlerat me ;. Agjenti e pyet klientin cilën dëshiron. Kur një vlerë ka kod ose çmim tjetër, shtoje si variant më poshtë; atëherë vlejnë variantet. <Link className="inline-link" href={`/b/${slug}/products/structure#fields`}>Ndrysho fushat →</Link></p>
        </fieldset>
      )}

      {itemDefinition && choices.length > 0 && (
        <VariantEditor fields={choices} variants={product?.variants ?? []} currency={product?.currency ?? "ALL"}
          stockTracked={Boolean(stock) && stockMode === "tracked" && product?.source !== "linked"} />
      )}

      {!photoAside && <fieldset id="product-media" className="grid gap-3">
        <legend className="font-semibold">Media</legend>{" "}
        <label className="form-label">
          URL e fotos
          <input
            name="image_url"
            type="url"
            className="field"
            placeholder="https://"
            defaultValue={product?.image_url ?? ""}
          />
        </label>
        <p className="muted-copy">
          Vendos linkun e fotos që dëshiron të shfaqësh në katalog.
        </p>
      </fieldset>}
      <fieldset id="product-pricing" className="grid gap-3">
        <legend className="font-semibold">Çmimi</legend>
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="form-label">
            Mënyra e çmimit
            <select name="price_mode" className="field" value={mode} onChange={e => setMode(priceMode(e.target.value))}>
              {priceModes.map(m => <option key={m} value={m}>{priceModeLabels[m]}</option>)}
            </select>
          </label>
          <label className="form-label">
            Monedha
            <select name="currency" className="field" defaultValue={product?.currency ?? "ALL"} required>
              {/* A code imported earlier that is not in the list stays chosen. */}
              {[...PRODUCT_CURRENCIES, ...(product?.currency && !(PRODUCT_CURRENCIES as readonly string[]).includes(product.currency) ? [product.currency] : [])]
                .map(code => <option key={code} value={code}>{productCurrencyLabel(code)}</option>)}
            </select>
          </label>
          {mode !== "request" && (
            <label className="form-label">
              {mode === "range" ? "Nga" : mode === "from" ? "Duke filluar nga" : "Shuma"}
              <input
                name="price"
                type="number"
                min="0"
                step="0.01"
                className="field"
                defaultValue={product?.price_amount ?? ""}
                required={mode !== "fixed"}
              />
            </label>
          )}
          {mode === "range" && (
            <label className="form-label">
              Deri
              <input name="price_max" type="number" min="0" step="0.01" className="field" defaultValue={product?.price_max ?? ""} required />
            </label>
          )}
          {mode !== "request" && (
            <PriceUnitSelect value={product?.price_unit} />
          )}
        </div>
        {mode === "request" && <p className="muted-copy">Klienti e merr çmimin nga stafi. Agjenti nuk jep çmim dhe nuk e porosit vetë këtë produkt.</p>}
        {(mode === "range" || mode === "from") && <p className="muted-copy">Agjenti e tregon këtë çmim. Porosia automatike kërkon një çmim të caktuar, p.sh. te variantet.</p>}
      </fieldset>

      {itemDefinition && stock && (
        <StockSection slug={slug} settings={stock} mode={stockMode} onMode={setStockMode} quantity={stockQuantity} onQuantity={setStockQuantity}
          hasVariantFields={choices.length > 0} unit={product?.price_unit} linked={product?.source === "linked"} />
      )}

      <fieldset id="product-process" className="grid gap-3">
        <legend className="font-semibold">Si shitet dhe porositet</legend>
        {selling !== undefined && <ProductSellingChoice slug={slug} business={selling} product={product?.selling ?? null} onChange={setOwnSelling} />}
        {delivery && <ProductDelivery slug={slug} methods={delivery} allowed={product?.fulfillment_method_ids} />}
        <ProductBusinessWorkflow slug={slug} workflow={workflows.find(w => w.businessWorkflow)?.businessWorkflow} product={product?.id ? { id: product.id, agent_orders: soldAs ? sellsBy(soldAs, "chat") : product.agent_orders } : undefined}
          soldAnotherWay={soldAs && !sellsBy(soldAs, "chat") ? sellingText(soldAs) : undefined} />
        {itemDefinition && askFields(fields).length > 0 && <div className="grid gap-2">
          <span>Çfarë e pyet Agjenti klientin për këtë produkt <span className="muted-copy">(pas zgjedhjes, para përmbledhjes së porosisë)</span></span>
          {askFields(fields).map(field => (
            <label key={field.key} className="toggle-label">
              <span>{field.label}{field.type === "select" && field.options?.length ? <small>{field.options.join(", ")}</small> : null}</span>
              <input className="switch-input" type="checkbox" name={`ask_${field.key}`} defaultChecked={product?.attributes?.[field.key] === true} />
            </label>
          ))}
        </div>}
      </fieldset>

    </>
  );
}
