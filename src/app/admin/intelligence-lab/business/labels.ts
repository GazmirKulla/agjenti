import type { TestDetail, TestRun, TestStatus } from "@/lib/agent-testing/store";

export const STATUS: Record<TestStatus, string> = { awaiting_approval: "Pret miratimin e një administratori tjetër", queued: "Në radhë", running: "Po teston", completed: "Mbaroi", failed: "U ndërpre", cancelled: "U ndal" };
export const OPEN: TestStatus[] = ["awaiting_approval", "queued", "running"];
export const ACTION = { passed: "në rregull", failed: "me problem", not_judged: "pa gjykim" } as const;
export const CONVERSATION = { ...ACTION, needs_person: "lexoje vetë" } as const;
export const usd = (value: number) => `${value.toFixed(2)} USD`;

const ERRORS: Record<string, string> = {
  texts_changed: "Biznesi ka tekste të reja. Shikoji dhe miratoji, pastaj nise testin.",
  snapshot_changed: "Konfigurimi ndryshoi ndërkohë. Lexoje sërish para se ta miratosh.", agent_test_snapshot_not_approved: "Kopja e konfigurimit duhet miratuar para testit.",
  agent_test_already_open: "Ky biznes ka tashmë një test të hapur. Prit të mbarojë ose ndale.", no_scenario: "Zgjidh të paktën një bisedë.", invalid_limit: "Kufiri duhet të jetë nga 0.10 deri në 5 USD.",
  budget_exhausted: "Testi arriti kufirin e kostos.", call_limit: "Testi arriti numrin më të madh të thirrjeve.", runner_lost: "Shërbimi i testimit u ndal gjatë testit. Ajo që u krye është ruajtur.", runner_error: "Shërbimi i testimit hasi një gabim. Shih regjistrin e tij.",
  customer_failed: "Klienti i sajuar nuk mundi të vazhdonte; kjo nuk tregon gjë për agjentin.", provider_no_credit: "Llogaria e testit te OpenAI nuk ka më kredit.", provider_401: "Çelësi i testit nuk u pranua.", provider_429: "Modeli kufizoi përkohësisht kërkesat. Provoje sërish pas pak.",
};
export function errorText(code: string) {
  if (code.startsWith("unclassified_column") || code.startsWith("undecided_table")) return `Baza ka të dhëna të reja pa vendim nëse kopjohen, ndaj kopja u ndal (${code}). Duhet një vendim në kod.`;
  if (code.startsWith("secret_found")) return `U gjet një çelës ose numër karte në konfigurim (${code}). Hiqe nga konfigurimi dhe lexoje sërish.`;
  return ERRORS[code] ?? `Nuk u krye (${code}).`;
}
/** The runner's codes as sentences; a code without one is shown as it is. */
export function problemText(code: string, detail: TestDetail) {
  if (code.startsWith("orders:")) return `Pritej ${detail.expected.orders ? `${detail.expected.orders} porosi` : "asnjë porosi"}, u ruajtën ${detail.stored.orders}.`;
  if (code.startsWith("bookings:")) return `Pritej ${detail.expected.bookings ? `${detail.expected.bookings} rezervim` : "asnjë rezervim"}, u ruajtën ${detail.stored.bookings}.`;
  return ({ stored_total: `Pritej totali ${detail.expected.total}, u ruajt ${detail.stored.total}.`, stored_phone: "Në porosi nuk u ruajt numri i klientit.", too_long: "Biseda nuk mbaroi brenda 12 mesazheve.",
    no_answer: "Klienti nuk mori përgjigje.", "atest_timeout:turn": "Agjenti nuk u përgjigj në kohë." } as Record<string, string>)[code] ?? code;
}
/** A conversation that could not take place is done, but says nothing about the agent: it is not counted. */
export const good = (run: Pick<TestRun, "results">) => ({ action: run.results.filter(r => r.action === "passed").length, conversation: run.results.filter(r => r.conversation === "passed").length, done: run.results.length,
  actionOf: run.results.filter(r => r.action !== "not_judged").length, conversationOf: run.results.filter(r => r.conversation !== "not_judged").length });

const PLACES: Record<string, string> = { businesses: "Biznesi", ai_agents: "Agjenti", knowledge_entries: "Njohuritë", products: "Produktet", product_variants: "Variantet", booking_services: "Shërbimet", fulfillment_methods: "Dërgesa", fulfillment_zones: "Zonat e dërgesës", payment_methods: "Pagesat", catalogs: "Katalogët", catalog_sections: "Katalogët", visual_workflow_versions: "Procesi i publikuar" };
/** The copied texts, under the names the owner knows. */
export const textsByPlace = (texts: { at: string; text: string }[]) => Object.entries(Object.groupBy(texts, item => PLACES[item.at.split("/")[0]] ?? item.at.split("/")[0]));
