import Link from "next/link";
import { ActionForm } from "@/components/dashboard/action-form";
import { getDashboardTranslator } from "@/lib/dashboard/language/server";
import { fetchLinkedCatalog } from "@/lib/integrations/zana";
import { linkExternalProduct } from "@/lib/products/actions";
import { refreshLinkedProducts } from "@/lib/products/linked-actions";

/** The website's price: its own, or the lowest variant price ("nga 1200 ALL"). */
function externalPriceLabel(p: { price: number | null; currency?: string; formats?: { price: number | null }[] } & Record<string, unknown>, from: string, none: string) {
  const variants = Array.isArray(p.variants) ? (p.variants as { price?: unknown }[]) : p.formats ?? [];
  const prices = variants.map((v) => v.price).filter((x): x is number => typeof x === "number");
  const currency = p.currency ?? "ALL";
  if (typeof p.price === "number") return `${prices.length > 1 && new Set(prices).size > 1 ? `${from} ` : ""}${p.price} ${currency}`;
  return prices.length ? `${from} ${Math.min(...prices)} ${currency}` : none;
}

/**
 * The business website's products, in the dialog that "Sinkronizo" opens on Produktet: refresh the linked ones
 * from the website, open one, or link one the business does not have yet as a draft.
 */
export async function ExternalCatalog({ slug, businessId, linked }: { slug: string; businessId: string; linked: { id: string; external_id: string | null }[] }) {
  const t = await getDashboardTranslator();
  let remote: Awaited<ReturnType<typeof fetchLinkedCatalog>> = [];
  try {
    remote = await fetchLinkedCatalog(businessId);
  } catch {
    return <p role="alert" className="catalog-notice">
      {t("Katalogu i webit nuk u ngarkua. Kontrollo lidhjen te cilësimet.")} <Link href={`/b/${slug}/products?detail=website`} scroll={false}>{t("Lidhja me webin →")}</Link>
    </p>;
  }
  const byExternal = new Map(linked.filter((p) => p.external_id).map((p) => [p.external_id!, p.id]));
  return <div className="product-external">
    <p className="muted-copy">
      {t("Produktet që ka webi i biznesit. Çmimet, variantet, fotot dhe të dhënat që kërkon porosia vijnë nga webi; «Rifresko nga webi» i përditëson te produktet e lidhura.")}
    </p>
    {byExternal.size > 0 && (
      <ActionForm action={refreshLinkedProducts.bind(null, slug)}>
        <button className="btn btn-primary">{t("Rifresko nga webi")}</button>
      </ActionForm>
    )}
    {remote.length ? <div>{remote.map((p) => {
      const own = byExternal.get(p.id);
      return <div key={p.id} className="product-external-row">
        <div>
          <strong>{p.name}</strong>
          <p>{externalPriceLabel(p, t("nga"), t("Pa çmim"))}{own ? ` · ${t("I lidhur")}` : ""}</p>
        </div>
        {own ? (
          <Link className="btn btn-ghost" href={`/b/${slug}/products/${own}`}>{t("Hap produktin")}</Link>
        ) : (
          <ActionForm action={linkExternalProduct.bind(null, slug)}>
            <input type="hidden" name="external_id" value={p.id} />
            <input type="hidden" name="name" value={p.name} />
            <input type="hidden" name="price" value={p.price ?? ""} />
            <input type="hidden" name="currency" value="ALL" />
            <button className="btn btn-ghost">{t("Lidh si draft")}</button>
          </ActionForm>
        )}
      </div>;
    })}</div> : <p className="muted-copy">{t("Webi nuk ka asnjë produkt në katalog.")}</p>}
  </div>;
}
