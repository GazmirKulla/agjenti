"use client";
import { useState } from "react";
import { measureUnits, priceUnitChoice, type PriceUnitChoice } from "@/lib/products/price-units";
import { priceModeLabels, priceModes, type PriceMode } from "@/lib/products/pricing";
import { PRODUCT_CURRENCIES, productCurrencyLabel } from "@/lib/products/currencies";
import { readOtherPrices } from "@/lib/currency/other-prices";
import { productMoney } from "@/lib/products/catalog";

type Priced = {
  price_amount?: number | null; price_max?: number | null; price_unit?: string | null; currency?: string | null;
  other_prices?: unknown; source?: string | null;
};
type OtherRow = { key: number; currency: string; amount: string };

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
    </label> : <input type="hidden" name="price_unit" value={choice === "article" ? "" : choice} />}
  </>;
}

/**
 * The product's price: how it is priced and what for, then the amount with its currency, and for a fixed price the
 * same product's own price in other currencies (other_prices: the business's numbers, never converted). A product
 * from the business website is priced there, so it is shown and sent back unchanged.
 */
export function PricingSection({ product, mode, onMode }: { product?: Priced; mode: PriceMode; onMode: (mode: PriceMode) => void }) {
  const [currency, setCurrency] = useState(product?.currency ?? "ALL");
  const [others, setOthers] = useState<OtherRow[]>(() =>
    Object.entries(readOtherPrices(product?.other_prices, product?.currency)).map(([code, amount], key) => ({ key, currency: code, amount: String(amount) })));
  const codes = [...PRODUCT_CURRENCIES, ...(product?.currency && !(PRODUCT_CURRENCIES as readonly string[]).includes(product.currency) ? [product.currency] : [])];

  if (product?.source === "linked") {
    const others = Object.entries(readOtherPrices(product.other_prices, product.currency));
    return (
      <fieldset id="product-pricing" className="grid gap-3">
        <legend className="font-semibold">Çmimi</legend>
        <input type="hidden" name="price_mode" value={mode} />
        <input type="hidden" name="price" value={product.price_amount ?? ""} />
        <input type="hidden" name="price_max" value={product.price_max ?? ""} />
        <input type="hidden" name="price_unit" value={product.price_unit ?? ""} />
        <input type="hidden" name="currency" value={product.currency ?? "ALL"} />
        <p className="product-price-readonly">
          {mode === "request" ? priceModeLabels.request
            : productMoney(product.price_amount ?? null, product.currency ?? "ALL", { mode, max: product.price_max ?? null, unit: product.price_unit ?? null })}
          {others.map(([code, amount]) => <span key={code}> · {productMoney(amount, code)}</span>)}
        </p>
        <p className="muted-copy">Çmimi vjen nga uebi i biznesit dhe ndryshohet atje.</p>
      </fieldset>
    );
  }

  const free = (own?: string) => codes.filter(code => code !== currency && (code === own || !others.some(row => row.currency === code)));
  const update = (key: number, change: Partial<OtherRow>) => setOthers(rows => rows.map(row => row.key === key ? { ...row, ...change } : row));
  const add = () => setOthers(rows => [...rows, { key: Math.max(-1, ...rows.map(row => row.key)) + 1, currency: free()[0] ?? "", amount: "" }]);

  return (
    <fieldset id="product-pricing" className="grid gap-3">
      <legend className="font-semibold">Çmimi</legend>
      <div className="grid gap-3 items-end sm:grid-cols-2">
        <label className="form-label">
          Mënyra e çmimit
          <select name="price_mode" className="field" value={mode} onChange={e => onMode(e.target.value as PriceMode)}>
            {priceModes.map(m => <option key={m} value={m}>{priceModeLabels[m]}</option>)}
          </select>
        </label>
        {mode !== "request" && <PriceUnitSelect value={product?.price_unit} />}
      </div>
      {mode === "request" ? <>
        <input type="hidden" name="currency" value={currency} />
        <p className="muted-copy">Klienti e merr çmimin nga stafi. Agjenti nuk jep çmim dhe nuk e porosit vetë këtë produkt.</p>
      </> : <>
        <div className={mode === "range" ? "grid gap-3 items-end sm:grid-cols-3" : "grid gap-3 items-end grid-cols-2"}>
          <label className="form-label">
            {mode === "range" ? "Nga" : mode === "from" ? "Duke filluar nga" : "Shuma"}
            <input name="price" type="number" min="0" step="0.01" className="field" defaultValue={product?.price_amount ?? ""} required={mode !== "fixed"} />
          </label>
          {mode === "range" && <label className="form-label">
            Deri
            <input name="price_max" type="number" min="0" step="0.01" className="field" defaultValue={product?.price_max ?? ""} required />
          </label>}
          <label className="form-label">
            Monedha
            <select name="currency" className="field" value={currency} onChange={e => setCurrency(e.target.value)} required>
              {codes.map(code => <option key={code} value={code}>{productCurrencyLabel(code)}</option>)}
            </select>
          </label>
        </div>
        {mode === "fixed" && <>
          <input type="hidden" name="other_prices_shown" value="1" />
          {others.map(row => (
            <div key={row.key} className="grid gap-3 items-end product-price-other">
              <label className="form-label">
                <span className="sr-only">Çmimi në monedhën tjetër</span>
                <input name="other_price_amount" type="number" min="0" step="0.01" className="field" required value={row.amount}
                  onChange={e => update(row.key, { amount: e.target.value })} />
              </label>
              <label className="form-label">
                <span className="sr-only">Monedha tjetër</span>
                <select name="other_price_currency" className="field" value={row.currency} onChange={e => update(row.key, { currency: e.target.value })} required>
                  {free(row.currency).map(code => <option key={code} value={code}>{productCurrencyLabel(code)}</option>)}
                </select>
              </label>
              <button type="button" className="btn btn-small" aria-label="Hiqe këtë çmim" onClick={() => setOthers(rows => rows.filter(other => other.key !== row.key))}>×</button>
            </div>
          ))}
          {free().length > 0 && <button type="button" className="product-price-add" onClick={add}>+ Çmim në monedhë tjetër</button>}
        </>}
        {mode !== "fixed" && <p className="muted-copy">Agjenti e tregon këtë çmim. Porosia automatike kërkon një çmim të caktuar, p.sh. te variantet.</p>}
      </>}
    </fieldset>
  );
}
