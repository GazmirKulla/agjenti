"use client";

/**
 * The product's stock, in one row: a count means the stock is counted, a blank count means it is not (the server
 * derives the mode the same way, stockModeFor). "Vetëm një copë" is a unique piece: in sale or sold. The order rule
 * is fixed in code and shown on the product's Stoku tab. Variant counts are entered in the variant table; this count
 * is for the product and for variants without their own.
 */
export function StockSection({ unique, onUnique, quantity, onQuantity, hasVariantFields, unit, linked }: {
  unique: boolean; onUnique: (unique: boolean) => void;
  quantity: string; onQuantity: (value: string) => void; hasVariantFields: boolean; unit?: string | null; linked: boolean;
}) {
  if (linked) return (
    <fieldset id="product-stock" className="grid gap-3">
      <legend className="font-semibold">Gjendja</legend>
      <p className="muted-copy">Stoku mbahet te uebi i biznesit dhe ndryshohet atje.</p>
    </fieldset>
  );
  return (
    <fieldset id="product-stock" className="grid gap-3">
      <legend className="font-semibold">Gjendja</legend>
      <input type="hidden" name="stock_mode" value={unique ? "unique" : "count"} />
      <div className="grid gap-3 items-end sm:grid-cols-2">
        {unique ? (
          <label className="form-label">
            Gjendja
            <select className="field" value={quantity === "0" ? "0" : "1"} onChange={e => onQuantity(e.target.value)}>
              <option value="1">Në shitje</option>
              <option value="0">U shit</option>
            </select>
            <input type="hidden" name="stock_quantity" value={quantity === "0" ? "0" : "1"} />
          </label>
        ) : (
          <label className="form-label">
            Sasia{unit ? ` (${unit})` : ""}
            <input name="stock_quantity" className="field" type="number" min="0" step="any" inputMode="decimal" value={quantity}
              placeholder="Bosh: nuk ndiqet" onChange={e => onQuantity(e.target.value)} />
          </label>
        )}
        <label className="product-stock-unique">
          <input type="checkbox" checked={unique}
            onChange={e => { onUnique(e.target.checked); onQuantity(e.target.checked ? quantity.trim() === "0" ? "0" : "1" : ""); }} />
          Vetëm një copë
        </label>
      </div>
      {hasVariantFields && !unique && <p className="muted-copy">Variantet me sasinë e tyre i vendos te tabela e varianteve.</p>}
    </fieldset>
  );
}
