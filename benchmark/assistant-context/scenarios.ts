/**
 * The 26 design scenarios of the context benchmark (README.md): two per category. Each names the workspace modules the
 * business has on, whether the per-business switches are on, and what answering it needs: operations whose full contract
 * the model must have to propose the change, and readers or operational searches it must be able to call. The needs are
 * labelled by hand from the registry and reader contracts; they are fixtures, not a model's choices.
 */
export type ContextScenario = {
  id: string;
  category: string;
  /** Owner's request, for the future paid evaluation only; the deterministic benchmark never reads it. */
  request: string;
  modules: string[];
  switchesOn: boolean;
  operations: string[];
  /** Reader kinds (readers.ts) or operational search kinds (search.ts). */
  reads: string[];
};

export const OPERATIONAL_KINDS = new Set(["knowledge", "product", "order", "customer", "booking", "service", "conversation", "channel"]);

const s = (id: string, category: string, request: string, modules: string[], operations: string[], reads: string[], switchesOn = true): ContextScenario =>
  ({ id, category, request, modules, switchesOn, operations, reads });

export const CONTEXT_SCENARIOS: ContextScenario[] = [
  s("simple-hours", "simple", "Cili është orari ynë?", ["knowledge"], [], ["knowledge"]),
  s("simple-product-price", "simple", "Sa kushton bluza?", ["products", "knowledge"], [], ["product"]),
  s("fin-placed-month", "financial", "Sa porosi kemi bërë këtë muaj dhe me çfarë vlere?", ["orders"], [], ["analytics"]),
  s("fin-lifetime", "financial", "Sa porosi kemi gjithsej që nga fillimi?", ["orders"], [], ["order"]),
  s("hist-month-vs-month", "historical", "Krahaso nëntorin me tetorin për porositë.", ["orders"], [], ["analytics"]),
  s("hist-new-customers", "historical", "Sa klientë të rinj kishim këtë javë kundrejt javës së kaluar?", ["customers", "orders"], [], ["analytics"]),
  s("prod-best-seller", "product/customer", "Cili produkt shitet më shumë dhe sa kushton?", ["products", "orders"], [], ["analytics", "product_detail"]),
  s("cust-detail", "product/customer", "Më trego gjithçka për klienten Arta.", ["customers", "orders"], [], ["customer", "customer_detail"]),
  s("cross-stock-and-orders", "cross-domain", "Cilat produkte po mbarojnë dhe a kemi porosi të ngecura?", ["products", "orders", "inbox"], [], ["product", "analytics", "follow_up"]),
  s("cross-delivery-change-and-products", "cross-domain", "Hiq marrjen në dyqan dhe më thuaj cilat produkte preken.", ["orders", "products"], ["fulfillment.manage"], ["fulfillment"]),
  s("follow-also-the-lamp", "follow-up", "Edhe llambën.", ["products"], ["product.archive"], ["product"]),
  s("follow-and-in-euro", "follow-up", "Po në euro?", ["orders"], [], ["analytics"]),
  s("ambig-change-the-price", "ambiguous", "Ndrysho çmimin.", ["products"], ["product.edit"], ["product"]),
  s("ambig-fix-delivery", "ambiguous", "Rregullo dërgesën.", ["orders"], ["fulfillment.manage"], ["fulfillment"]),
  s("config-courier-fee", "configuration", "Bëje korrierin 400 lekë.", ["orders"], ["fulfillment.manage"], ["fulfillment"]),
  s("config-agent-tone", "configuration", "Agjenti të flasë më shkurt dhe më ngrohtë.", ["agents"], ["agent.behavior"], []),
  s("wf-create-flow", "workflow", "Krijo një proces që pyet për adresën para porosisë.", ["workflows", "agents"], [], ["workflow"]),
  s("wf-publish", "workflow", "Publiko procesin.", ["workflows", "agents"], [], ["workflow"]),
  s("off-analytics-switch", "disabled", "Sa shitëm muajin e kaluar?", ["orders"], [], ["analytics"], false),
  s("off-module-products", "disabled", "Ndrysho çmimin e bluzës në 2000.", ["knowledge"], ["product.edit"], []),
  s("missing-profit", "missing information", "Sa fitim kemi bërë?", ["orders", "products"], [], ["analytics"]),
  s("missing-payments-received", "missing information", "Sa para kemi marrë realisht?", ["orders"], [], ["analytics"]),
  s("large-6000-orders", "large data", "Sa vlejnë të gjitha porositë tona?", ["orders"], [], ["order"]),
  s("large-catalog-search", "large data", "Gjej të gjitha xhaketat nën 5000 lekë.", ["products"], [], ["product"]),
  s("lang-en-price", "languages", "Change the price of the Oslo shelf to 5000.", ["products"], ["product.edit"], ["product"]),
  s("lang-it-hours", "languages", "Qual è il nostro orario?", ["knowledge"], [], ["knowledge"]),
];
