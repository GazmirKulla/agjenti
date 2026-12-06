import { loadProducts } from "@/lib/products/load";
import { ProductHeading, ProductMethods } from "@/components/products/shared";
import Link from "next/link";
import { ProductCatalog } from "@/components/products/catalog";
import { isExternalCatalogLinked } from "@/lib/integrations/zana";
export default async function ImportedProductsPage({
  params,
}: {
  params: Promise<{ slug: string }>;
}) {
  const { slug } = await params;
  const data = await loadProducts(slug);
  const linked = await isExternalCatalogLinked(data.business.id);
  return (
    <>
      <ProductHeading
        slug={slug}
        title="Lidh produktet e importuara"
        description="Rishiko produktet përpara aktivizimit."
      />
      <details className="panel section-pad product-import-picker">
        <summary>Importo produkte të tjera</summary>
        <ProductMethods slug={slug} />
        {/* The website's catalog (link a product, refresh the linked ones) is in its dialog on Produktet. */}
        {linked && <Link className="btn btn-ghost" href={`/b/${slug}/products?detail=catalog`}>Produktet nga webi</Link>}
      </details>
      <ProductCatalog
        slug={slug}
        products={data.products}
      />
    </>
  );
}
