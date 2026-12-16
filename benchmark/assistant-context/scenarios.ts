/**
 * Context-benchmark scenarios (README.md). A scenario is a request's needs (operations whose full contract the model must
 * have to propose the change; readers it must be able to call) under a business profile: what the package entitles
 * (allowed_business_modules: the list that reaches the Assistant as access.modules), what the owner hid or shows in the
 * panel (navigation only: access-trace.eval.ts), the per-business switches, what the user is known not to be permitted,
 * and readers that would answer unavailable when read. Needs are labelled by hand from the operation registry and the
 * reader contracts: fixtures, not a model's choices.
 */
import { MODULE_IDS } from "@/lib/dashboard/modules/types";

export type SwitchState = "on" | "off" | "unverified";
export type Profile = {
  /** allowed_business_modules: today every business is allowed every module (business_module_allowed). */
  entitled: readonly string[];
  /** Sections the owner hid (dashboard_profile.hiddenModules): navigation only, never the Assistant's modules. */
  hidden?: readonly string[];
  /** Sections the stored profile shows; a shown section the package does not allow is dropped by loadDashboardProfile. */
  shown?: readonly string[];
  /** The per-business switches: all on, all off (the default for every business), or unreadable (assistantDisplay null). */
  switches: SwitchState;
  /** Operations a permission check known before planning refuses this user (can_execute_business_action, owner-only). */
  denied?: readonly string[];
  /** Readers that would answer unavailable when read (e.g. fulfillment_revision_unavailable): unknowable before the call. */
  runtimeUnavailable?: readonly string[];
};
export type ContextScenario = { id: string; category: string; request: string; profile: Profile; operations: string[]; reads: string[] };

/** Operational search kinds (search.ts): described in the prompt, not in the reader catalog; outside contract coverage. */
export const OPERATIONAL_KINDS = new Set(["knowledge", "product", "order", "customer", "booking", "service", "conversation", "channel"]);

export const ALL = [...MODULE_IDS] as readonly string[];
const without = (...ids: string[]) => ALL.filter(id => !ids.includes(id));
/** Today's production profile by the code: every module entitled, every switch off, nothing hidden. */
export const TODAY: Profile = { entitled: ALL, switches: "off" };
export const TODAY_SWITCHES_ON: Profile = { entitled: ALL, switches: "on" };

type Needs = [id: string, category: string, request: string, operations: string[], reads: string[]];
/** The 26 request shapes of the first benchmark, two per category; run under TODAY and TODAY_SWITCHES_ON. */
const CORE: Needs[] = [
  ["simple-hours", "simple", "Cili është orari ynë?", [], ["knowledge"]],
  ["simple-product-price", "simple", "Sa kushton bluza?", [], ["product"]],
  ["fin-placed-month", "financial", "Sa porosi kemi bërë këtë muaj dhe me çfarë vlere?", [], ["analytics"]],
  ["fin-lifetime", "financial", "Sa porosi kemi gjithsej që nga fillimi?", [], ["order"]],
  ["hist-month-vs-month", "historical", "Krahaso nëntorin me tetorin për porositë.", [], ["analytics"]],
  ["hist-new-customers", "historical", "Sa klientë të rinj kishim këtë javë kundrejt javës së kaluar?", [], ["analytics"]],
  ["prod-best-seller", "product/customer", "Cili produkt shitet më shumë dhe sa kushton?", [], ["analytics", "product_detail"]],
  ["cust-detail", "product/customer", "Më trego gjithçka për klienten Arta.", [], ["customer", "customer_detail"]],
  ["cross-stock-and-orders", "cross-domain", "Cilat produkte po mbarojnë dhe a kemi porosi të ngecura?", [], ["product", "analytics", "follow_up"]],
  ["cross-delivery-change-and-products", "cross-domain", "Hiq marrjen në dyqan dhe më thuaj cilat produkte preken.", ["fulfillment.manage"], ["fulfillment"]],
  ["follow-also-the-lamp", "follow-up", "Edhe llambën.", ["product.archive"], ["product"]],
  ["follow-and-in-euro", "follow-up", "Po në euro?", [], ["analytics"]],
  ["ambig-change-the-price", "ambiguous", "Ndrysho çmimin.", ["product.edit"], ["product"]],
  ["ambig-fix-delivery", "ambiguous", "Rregullo dërgesën.", ["fulfillment.manage"], ["fulfillment"]],
  ["config-courier-fee", "configuration", "Bëje korrierin 400 lekë.", ["fulfillment.manage"], ["fulfillment"]],
  ["config-agent-tone", "configuration", "Agjenti të flasë më shkurt dhe më ngrohtë.", ["agent.behavior"], []],
  ["wf-create-flow", "workflow", "Krijo një proces që pyet për adresën para porosisë.", ["workflow.configure"], ["workflow"]],
  ["wf-publish", "workflow", "Publiko procesin.", ["workflow.configure"], ["workflow"]],
  ["missing-profit", "missing information", "Sa fitim kemi bërë?", [], ["analytics"]],
  ["missing-payments-received", "missing information", "Sa para kemi marrë realisht?", [], ["analytics"]],
  ["large-6000-orders", "large data", "Sa vlejnë të gjitha porositë tona?", [], ["order"]],
  ["large-catalog-search", "large data", "Gjej të gjitha xhaketat nën 5000 lekë.", [], ["product"]],
  ["lang-en-price", "languages", "Change the price of the Oslo shelf to 5000.", ["product.edit"], ["product"]],
  ["lang-it-hours", "languages", "Qual è il nostro orario?", [], ["knowledge"]],
  ["disabled-analytics", "disabled", "Sa shitëm muajin e kaluar?", [], ["analytics"]],
  ["disabled-experience", "disabled", "Çfarë ka funksionuar nga propozimet e tua?", [], ["experience", "lesson"]],
];

/** The access cases the combined review asked for (P1-3). */
const ACCESS: ContextScenario[] = [
  { id: "entitled-products-hidden", category: "access: entitled but hidden", request: "Ndrysho çmimin e bluzës në 2000.",
    profile: { entitled: ALL, hidden: ["products"], switches: "off" }, operations: ["product.edit"], reads: ["product_detail"] },
  { id: "fulfillment-orders-hidden", category: "access: fulfillment with Orders hidden", request: "Bëje korrierin 400 lekë.",
    profile: { entitled: ALL, hidden: ["orders"], switches: "off" }, operations: ["fulfillment.manage"], reads: ["fulfillment"] },
  { id: "shown-not-entitled", category: "access: shown but not entitled", request: "Ndrysho orarin e takimeve.",
    profile: { entitled: without("bookings", "calendar"), shown: ALL, switches: "off" }, operations: ["calendar.settings"], reads: [] },
  { id: "entitled-switch-off", category: "access: entitled, switch off", request: "Sa porosi kemi bërë këtë muaj?",
    profile: { entitled: ALL, switches: "off" }, operations: [], reads: ["analytics", "calculation"] },
  { id: "reader-unverified", category: "access: reader unverified", request: "Sa porosi kemi bërë këtë muaj?",
    profile: { entitled: ALL, switches: "unverified" }, operations: [], reads: ["analytics"] },
  { id: "reader-runtime-unavailable", category: "access: reader unavailable when read", request: "Hiq marrjen në dyqan.",
    profile: { entitled: ALL, switches: "on", runtimeUnavailable: ["fulfillment"] }, operations: ["fulfillment.manage"], reads: ["fulfillment"] },
  { id: "user-not-permitted", category: "access: user not permitted", request: "Shto produktin Kapele me 1500 lekë.",
    profile: { entitled: ALL, switches: "on", denied: ["product.create"] }, operations: ["product.create"], reads: [] },
  { id: "multi-module", category: "access: several modules", request: "Cili klient porositi më shumë, çfarë mori, dhe ndrysho dërgesën e tij?",
    profile: { entitled: ALL, switches: "on" }, operations: ["fulfillment.manage", "order.delivery"], reads: ["analytics", "customer_detail", "order_detail", "product_detail", "fulfillment"] },
  { id: "workflow-without-agents", category: "access: workflow depends on agents", request: "Më trego procesin dhe publikoje.",
    profile: { entitled: without("agents"), switches: "on" }, operations: ["workflow.configure"], reads: ["workflow", "readiness"] },
  { id: "all-available", category: "access: everything available", request: "Krahaso porositë e muajit dhe ndrysho tarifën e korrierit.",
    profile: { entitled: ALL, switches: "on" }, operations: ["fulfillment.manage"], reads: ["analytics", "fulfillment"] },
  { id: "most-unavailable", category: "access: most unavailable", request: "Sa shitëm dhe ndrysho çmimin e bluzës.",
    profile: { entitled: ["dashboard", "settings", "knowledge"], switches: "off" }, operations: ["product.edit"], reads: ["analytics", "product_detail"] },
];

export const CONTEXT_SCENARIOS: ContextScenario[] = [
  ...CORE.map(([id, category, request, operations, reads]) => ({ id: `today-off:${id}`, category, request, profile: TODAY, operations, reads })),
  ...CORE.map(([id, category, request, operations, reads]) => ({ id: `today-on:${id}`, category, request, profile: TODAY_SWITCHES_ON, operations, reads })),
  ...ACCESS,
];
