"use client";
import { STOCK_ORDER_RULE } from "@/lib/products/stock";

/**
 * The product's stock: a count means the stock is counted, a blank count means it is not (the server derives the
 * mode the same way, stockModeFor). A unique piece is the one choice of its own: in sale or sold. The order rule is
 * fixed in code and only shown here. Variant counts are entered in the variant table; this count is for the product
 * and for variants without their own.
 */
export function StockSection({ unique, onUnique, quantity, onQuantity, hasVariantFields, unit, linked }: {
  unique: boolean; onUnique: (unique: boolean) => void;
  quantity: string; onQuantity: (value: string) => void; hasVariantFields: boolean; unit?: string | null; linked: boolean;
}) {
  if (linked) return (
    <fieldset id="product-stock" className="grid gap-3">
      <legend className="font-semibold">Gjendja</legend>
      <p className="muted-copy">Ky produkt vjen nga uebi i biznesit: stoku i tij mbahet atje dhe nuk ndryshohet këtu.</p>
    </fieldset>
  );
  return (
    <fieldset id="product-stock" className="grid gap-3">
      <legend className="font-semibold">Gjendja</legend>
      <input type="hidden" name="stock_mode" value={unique ? "unique" : "count"} />
      {unique ? (
        <label className="toggle-label">
          <span>Është ende në shitje<small>Kur shitet nga një porosi, kalon vetë te “Shitur”.</small></span>
          <input className="switch-input" type="checkbox" checked={quantity !== "0"} onChange={e => onQuantity(e.target.checked ? "1" : "0")} />
          <input type="hidden" name="stock_quantity" value={quantity === "0" ? "0" : "1"} />
        </label>
      ) : (
        <label className="form-label">
          Sasia në gjendje{unit ? ` (${unit})` : ""}
          <input name="stock_quantity" className="field" type="number" min="0" step="any" inputMode="decimal" value={quantity}
            placeholder={hasVariantFields ? "Bosh kur çdo variant ka sasinë e vet" : "Bosh: stoku nuk ndiqet"} onChange={e => onQuantity(e.target.value)} />
          <small className="muted-copy">
            {hasVariantFields ? "Sasinë e çdo varianti e vendos te tabela e varianteve; një variant pa sasi përdor këtë. " : ""}
            Pa sasi, Agjenti nuk flet për stok dhe porosia nuk kufizohet. Me sasi, Agjenti thotë vetëm “e kemi” ose “ka mbaruar”.
          </small>
        </label>
      )}
      <label className="toggle-label">
        <span>Copë unike<small>Ekziston vetëm një. Pasi shitet, kalon te “Shitur” dhe Agjenti nuk e ofron më.</small></span>
        <input className="switch-input" type="checkbox" checked={unique}
          onChange={e => { onUnique(e.target.checked); onQuantity(e.target.checked ? quantity.trim() === "0" ? "0" : "1" : ""); }} />
      </label>
      {(unique || quantity.trim() !== "") && <p className="muted-copy">{STOCK_ORDER_RULE}</p>}
    </fieldset>
  );
}
