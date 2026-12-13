"use client";
import Link from "next/link";
import { useState } from "react";
import { ActionForm, type ActionResult } from "@/components/dashboard/action-form";
import { effectiveSelling, SELLING_LINK_MAX, sellingLabels, sellingModes, sellingText, sellsBy, type ProductSelling, type Selling, type SellingMode } from "@/lib/products/selling";

/** The second way: any but the primary one. */
function SecondWay({ primary, value, onChange }: { primary: SellingMode; value: SellingMode | null; onChange: (value: SellingMode | null) => void }) {
  return <label className="form-label">
    Edhe (opsionale)
    <select className="field" name="selling_secondary" value={value ?? ""} onChange={e => onChange((e.target.value || null) as SellingMode | null)}>
      <option value="">Vetëm mënyra kryesore</option>
      {sellingModes.filter(way => way !== primary).map(way => <option key={way} value={way}>{sellingLabels[way].label}</option>)}
    </select>
    <small className="muted-copy">Agjenti e përmend vetëm kur klienti e kërkon.</small>
  </label>;
}

function LinkField({ value, label, hint, placeholder }: { value: string | null; label: string; hint: string; placeholder?: string }) {
  return <label className="form-label">
    {label}
    <input className="field" type="url" name="selling_link" maxLength={SELLING_LINK_MAX} defaultValue={value ?? ""} placeholder={placeholder ?? "https://"} />
    <small className="muted-copy">{hint}</small>
  </label>;
}

/** How the whole business sells (Produktet → Cilësimet): one primary way, an optional second one and the website's link. */
export function SellingSettingsForm({ selling, action }: { selling: Selling | null; action: (data: FormData) => Promise<ActionResult | void> }) {
  const [primary, setPrimary] = useState<SellingMode | null>(selling?.primary ?? null);
  const [secondary, setSecondary] = useState<SellingMode | null>(selling?.secondary ?? null);
  const choose = (way: SellingMode) => { setPrimary(way); if (secondary === way) setSecondary(null); };
  const website = primary !== null && sellsBy({ primary, secondary }, "website");
  return (
    <ActionForm action={action} className="panel section-pad grid gap-5">
      <div className="section-title">
        <h2 id="selling">Si shitet</h2>
        <button className="btn btn-primary" type="submit" disabled={!primary}>Ruaj</button>
      </div>
      <p className="muted-copy">
        Zgjidh ku e çon Agjenti klientin që do të blejë. Vlen për të gjitha produktet; te një produkt e ndryshon vetëm kur shitet ndryshe.
        {!selling && " Derisa të zgjedhësh, Agjenti punon si deri tani."}
      </p>
      <fieldset className="grid gap-2">
        <legend className="font-semibold">Mënyra kryesore</legend>
        <div className="product-stock-modes">
          {sellingModes.map(way => (
            <label key={way} className={`product-stock-mode${primary === way ? " is-selected" : ""}`}>
              <input type="radio" name="selling_primary" value={way} checked={primary === way} onChange={() => choose(way)} />
              <span><strong>{sellingLabels[way].label}</strong><small>{sellingLabels[way].hint}</small></span>
            </label>
          ))}
        </div>
      </fieldset>
      {primary && <div className="grid items-start gap-3 sm:grid-cols-2">
        <SecondWay primary={primary} value={secondary} onChange={setSecondary} />
        {website && <LinkField value={selling?.link ?? null} label="Linku i dyqanit në faqe (opsional)" hint="Bosh: Agjenti jep faqen nga profili i biznesit." />}
      </div>}
      {primary && !sellsBy({ primary, secondary }, "chat") && <p className="muted-copy">Agjenti nuk do të marrë porosi në bisedë për këto produkte. Porosinë mund ta regjistrosh vetë.</p>}
    </ActionForm>
  );
}

/** In the product form: follows the business, or the product's own way; its own page's link when it sells on the website. */
export function ProductSellingChoice({ slug, business, product, onChange }: { slug: string; business: Selling | null; product: ProductSelling | null; onChange: (selling: ProductSelling | null) => void }) {
  const [primary, setPrimary] = useState<SellingMode | null>(product?.primary ?? null);
  const [secondary, setSecondary] = useState<SellingMode | null>(product?.secondary ?? null);
  const choose = (first: SellingMode | null, second: SellingMode | null) => { setPrimary(first); setSecondary(second); onChange(first ? { primary: first, secondary: second, link: null } : null); };
  const way = effectiveSelling(primary ? { primary, secondary, link: null } : null, business);
  return <div className="grid gap-3" role="group" aria-labelledby="product-selling-title">
    <input type="hidden" name="selling_shown" value="1" />
    <div className="grid items-start gap-3 sm:grid-cols-2">
      <label className="form-label">
        <span id="product-selling-title">Si shitet</span>
        <select className="field" name="selling_primary" value={primary ?? ""}
          onChange={e => { const next = (e.target.value || null) as SellingMode | null; choose(next, next && next !== secondary ? secondary : null); }}>
          <option value="">{business ? `Si biznesi: ${sellingText(business)}` : "Si biznesi (nuk është caktuar)"}</option>
          {sellingModes.map(option => <option key={option} value={option}>{sellingLabels[option].label}</option>)}
        </select>
        <small className="muted-copy">{primary ? sellingLabels[primary].hint : <>Ndryshoje vetëm kur ky produkt shitet ndryshe. <Link className="inline-link" href={`/b/${slug}/products/structure#selling`}>Mënyra e biznesit →</Link></>}</small>
      </label>
      {primary && <SecondWay primary={primary} value={secondary} onChange={second => choose(primary, second)} />}
      {sellsBy(way, "website") && <LinkField value={product?.link ?? null} label="Linku i këtij produkti (opsional)" hint="Agjenti ia jep klientit që do ta blejë te faqja."
        placeholder={business?.link ?? "https://"} />}
    </div>
  </div>;
}
