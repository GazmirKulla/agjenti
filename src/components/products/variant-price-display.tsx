import { distinctVariantPrices, EACH_PRICE_UP_TO, type ProductVariant } from "@/lib/products/variants";

/**
 * How the customer agent tells this product's variant prices. Shown only when its variants have more than three
 * different prices: up to three the agent always gives each one, so there is nothing to choose (owner, 19 Dec).
 */
export function VariantPriceDisplay({ variants, basePrice, value }: { variants: ProductVariant[]; basePrice: number | null; value: "each" | "range" | null | undefined }) {
  if (distinctVariantPrices(variants, basePrice) <= EACH_PRICE_UP_TO) return null;
  return <label className="form-label">
    <input type="hidden" name="variant_price_display_shown" value="1" />
    Si i tregon Agjenti çmimet e varianteve
    <select className="field" name="variant_price_display" defaultValue={value ?? ""}>
      <option value="">Automatik (nga më i ulëti te më i larti)</option>
      <option value="each">Çdo çmim, me variantin e vet</option>
      <option value="range">Nga më i ulëti te më i larti</option>
    </select>
    <small className="muted-copy">Kur klienti pyet për një variant, Agjenti i jep gjithmonë çmimin e tij.</small>
  </label>;
}
