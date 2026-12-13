import { notFound } from "next/navigation";
import { loadProducts } from "@/lib/products/load";
import { ProductHeading } from "@/components/products/shared";
import { ProductEditor } from "@/components/products/editor";
import { ProductDetail } from "@/components/products/detail";
import { loadStockMovements } from "@/lib/products/stock-history";
import { loadOrderPreview } from "@/lib/orders/order-preview-load";
export default async function ProductDetailPage({
  params,
  searchParams,
}: {
  params: Promise<{ slug: string; id: string }>;
  searchParams: Promise<{ edit?: string }>;
}) {
  const { slug, id } = await params;
  const { edit } = await searchParams;
  const data = await loadProducts(slug);
  const product = data.products.find((p) => p.id === id);
  if (!product) notFound();
  // The page opens in view mode; "Përditëso" adds ?edit=1 for the full form.
  if (!edit) {
    const [movements, orderPreview] = await Promise.all([loadStockMovements(data.business.id, { productId: product.id }),
      loadOrderPreview(data.business.id, product.id).catch(() => null)]);
    return (
      <ProductDetail
        key={product.id + (product.updated_at ?? "")}
        slug={slug}
        product={product}
        workflows={data.workflows}
        kind={product.item_kind ?? data.items.kind.id}
        fields={data.items.fields}
        stock={data.items.stock}
        movements={movements}
        orderPreview={orderPreview}
        usage={data.usage}
        delivery={data.delivery}
        selling={data.items.selling}
        ordersWebsite={data.ordersWebsite}
      />
    );
  }
  return (
    <>
      <ProductHeading
        slug={slug}
        names={data.items.names}
        title="Përditëso produktin"
        back={{ href: `/b/${slug}/products/${product.id}`, label: product.name }}
        actions="none"
      />
      <ProductEditor
        key={product.id + JSON.stringify(product)}
        slug={slug}
        product={product}
        workflows={data.workflows}
        kind={product.item_kind ?? data.items.kind.id}
        fields={data.items.fields}
        usage={data.usage}
        stock={data.items.stock}
        delivery={data.delivery}
        selling={data.items.selling}
      />
    </>
  );
}
