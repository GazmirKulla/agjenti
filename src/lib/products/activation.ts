import { requireRuntimeModules } from "@/lib/capabilities/enforcement";
import { priceReady, type ProductPrice } from "./pricing";

/** Catalog visibility is not permission to prepare or submit an order. */
export async function requireCatalogActivation(businessId: string, products: (ProductPrice & { currency: string })[]) {
  await requireRuntimeModules(businessId, ["products"]);
  // A price on request needs no amount; every other product shows its price. What the agent asks
  // when ordering comes from the product's own data (variants, customer questions), not from here.
  if (products.some(p => !priceReady(p) || !/^[A-Z]{3}$/.test(p.currency)))
    throw new Error("Për aktivizim në katalog duhen çmimi (ose “Sipas kërkesës”) dhe monedha. Workflow-i konfigurohet veçmas.");
}
