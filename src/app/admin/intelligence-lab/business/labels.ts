import type { Group } from "@/lib/agent-testing/scenarios";
import { exitLabel } from "@/lib/tracking/labels";
import type { Difference } from "@/lib/agent-testing/snapshot";
import type { TestDetail, TestRun, TestStatus } from "@/lib/agent-testing/store";

export const STATUS: Record<TestStatus, string> = { awaiting_approval: "Pret miratimin e një administratori tjetër", queued: "Në radhë", running: "Po teston", completed: "Mbaroi", failed: "U ndërpre", cancelled: "U ndal" };
export const OPEN: TestStatus[] = ["awaiting_approval", "queued", "running"];
export const ACTION = { passed: "në rregull", failed: "me problem", not_judged: "pa gjykim" } as const;
export const CONVERSATION = { ...ACTION, needs_person: "lexoje vetë" } as const;
export const GROUP: Record<Group, string> = { actions: "Veprime", information: "Informacione", language: "Gjuha", behaviour: "Sjellja me klientin" };
export const GROUP_ORDER: Group[] = ["actions", "information", "language", "behaviour"];
export const usd = (value: number) => `${value.toFixed(2)} USD`;

/** What the test does without, in words. */
export const DIFFERENCE: Record<Difference, string> = {
  history: "Çdo klient i sajuar shkruan për herë të parë: nuk ka biseda, porosi ose të dhëna të ruajtura nga më parë.",
  models_unknown: "Kjo kopje është bërë para se të kopjohej modeli: testi përdor modelin fillestar.",
  website: "Lidhja me webin e biznesit nuk përdoret.",
  documents: "Skedarët e dokumenteve nuk kopjohen; përdoret vetëm teksti i lexuar prej tyre.",
  live_values: "Vlerat që lexohen drejtpërdrejt nga një faqe interneti nuk lexohen gjatë testit.",
  photos: "Fotot e produkteve nuk shfaqen; në bisedë shënohen si “[foto e produktit]”.",
};
/** The exits the health page does not name, because there they are only counted. */
const EXITS: Record<string, string> = {
  started: "Nisi", registered: "U regjistrua", collected: "U mblodhën të dhënat", closed: "U mbyll pa u kryer", booked: "U rezervua", requested: "U kërkua", sent: "U dërgua", answered: "U përgjigj",
  cancelled: "U anulua", moved: "U zhvendos", completed: "U krye", available: "Gjeti orare të lira", no_slots: "Nuk kishte orare të lira", no_booking: "Nuk gjeti rezervim", no_reply: "Nuk duhej përgjigje",
  notified: "U njoftua stafi", agent_answers: "Vazhdon agjenti", recomposed: "Përgjigjja u rishkrua", recorded: "U regjistrua", queued: "Në radhë", applied: "U zbatua", read: "U lexua", not_read: "Nuk u lexua",
  value_left_out: "Një vlerë u la jashtë", approval_after_correction: "U konfirmua pas një ndryshimi", candidate_held: "Pret sqarim",
};
export const actionText = (point: string, reason: string | null) => EXITS[point] && !reason ? EXITS[point] : EXITS[point] ? `${EXITS[point]}${exitLabel("", reason)}` : exitLabel(point, reason);
/** What became of a question the agent left to the owner. */
export const questionText = (status: string) => ({ waiting: "Pret përgjigjen e biznesit", handed_off: "Biseda iu kalua stafit", answered_by_staff: "U përgjigj stafi", resumed: "U përgjigj" })[status] ?? "U mbyll";
const ERRORS: Record<string, string> = {
  old_page: "Sapo u publikua një version i ri i Agjenti.app. Rifresko faqen dhe vazhdo; një test i nisur nuk ndërpritet.", unavailable: "Serveri nuk u përgjigj. Provo përsëri pas pak.",
  texts_changed: "Biznesi ka tekste të reja. Shikoji dhe miratoji, pastaj nise testin.",
  snapshot_changed: "Konfigurimi ndryshoi ndërkohë. Lexoje sërish para se ta miratosh.", agent_test_snapshot_not_approved: "Kopja e konfigurimit duhet miratuar para testit.",
  agent_test_already_open: "Ky biznes ka tashmë një test të hapur. Prit të mbarojë ose ndale.", no_scenario: "Zgjidh të paktën një bisedë.", invalid_limit: "Kufiri duhet të jetë nga 0.10 deri në 5 USD.",
  budget_exhausted: "Testi arriti kufirin e kostos.", call_limit: "Testi arriti numrin më të madh të thirrjeve.", runner_lost: "Shërbimi i testimit u ndal gjatë testit. Ajo që u krye është ruajtur.", runner_error: "Shërbimi i testimit hasi një gabim. Shih regjistrin e tij.",
  import_differs: "Kopja në databazën e testit nuk doli e njëjtë me konfigurimin, ndaj testi nuk u nis. Shkaku është në regjistrin e shërbimit.",
  atest_import_failed: "Kopja e biznesit nuk u fut dot në databazën e testit. Shkaku është në regjistrin e shërbimit; biznesi nuk ka faj.", atest_barrier_unavailable: "Shërbimi i testimit kishte dalje në internet, ndaj refuzoi të nisë.",
  scenario_unknown: "Shërbimi i testimit (agjenti-test) ka ende kodin e vjetër dhe nuk e njeh këtë test. Te Coolify shtyp Redeploy për agjenti-test, prit të mbarojë dhe nise testin sërish.",
  snapshot_altered: "Shërbimi i testimit (agjenti-test) ka ende kodin e vjetër dhe nuk e njeh këtë test. Te Coolify shtyp Redeploy për agjenti-test, prit të mbarojë dhe nise testin sërish.",
  no_reply: "Nuk pati përgjigje për të gjykuar.",
  customer_failed: "Klienti i sajuar nuk mundi të vazhdonte; kjo nuk tregon gjë për agjentin.", provider_no_credit: "Llogaria e testit te OpenAI nuk ka më kredit.", provider_key_missing: "Te shërbimi agjenti-test mungon çelësi i OpenAI (ATEST_OPENAI_KEY). Vendose te Coolify dhe rivendose shërbimin.", panel_500: "Rezultati nuk u ruajt dot te paneli.", provider_401: "Çelësi i testit nuk u pranua.", provider_429: "Modeli kufizoi përkohësisht kërkesat. Provoje sërish pas pak.",
};
export function errorText(code: string) {
  if (code.startsWith("unclassified_column") || code.startsWith("undecided_table")) return `Baza ka të dhëna të reja pa vendim nëse kopjohen, ndaj kopja u ndal (${code}). Duhet një vendim në kod.`;
  if (code.startsWith("model_unpriced")) return `Ky biznes përdor modelin ${code.split(": ")[1] ?? ""}, që nuk ka çmim te lista jonë, ndaj kufiri i kostos nuk llogaritet dot. Çmimi duhet shtuar në kod para testit.`;
  if (code.startsWith("secret_found")) return `Në tekstet e biznesit ka një çelës sekret (te: ${[...new Set(code.split(": ").slice(1).join(": ").split(", ").map(at => PLACES[at.split("/")[0]] ?? at.split("/")[0]))].join(", ")}). Hiqe që andej dhe hape testin sërish.`;
  if (/^(sanitisation_unverified|dangling_reference|unsafe_value|foreign_row|missing_table)/.test(code)) return `Kopja e konfigurimit u ndal nga një kontroll yni; biznesi nuk ka faj dhe asgjë nuk u dërgua. Na dërgo këtë kod: ${code}`;
  return ERRORS[code] ?? `Nuk u krye (${code}).`;
}
/** The runner's codes as sentences; a code without one is shown as it is. */
export function problemText(code: string, detail: TestDetail) {
  if (code.startsWith("orders:")) return `Pritej ${detail.expected.orders ? `${detail.expected.orders} porosi` : "asnjë porosi"}, u ruajtën ${detail.stored.orders}.`;
  if (code.startsWith("bookings:")) return `Pritej ${detail.expected.bookings ? `${detail.expected.bookings} rezervim` : "asnjë rezervim"}, u ruajtën ${detail.stored.bookings}.`;
  if (code === "staff:0") return "Klienti kishte nevojë për një person, por stafi nuk u njoftua.";
  if (code === "no_answer:owner") return "Agjentit i mungonte informacioni dhe priti stafin.";
  return ({ stored_total: `Pritej totali ${detail.expected.total}, u ruajt ${detail.stored.total}.`, stored_phone: "Në porosi nuk u ruajt numri i klientit.", too_long: "Biseda nuk mbaroi brenda numrit të lejuar të mesazheve.",
    no_answer: "Klienti nuk mori përgjigje.", "no_answer:staff": "Klienti nuk mori përgjigje: biseda i kaloi stafit.", "no_answer:failed": "Klienti nuk mori përgjigje: agjenti provoi disa herë dhe nuk ia doli.", "no_answer:uncertain": "Nuk dihet nëse përgjigjja arriti te klienti.", "atest_timeout:turn": "Agjenti nuk u përgjigj në kohë." } as Record<string, string>)[code] ?? code;
}
/** A conversation that could not take place is done, but says nothing about the agent: it is not counted. */
export const good = (run: Pick<TestRun, "results">) => ({ action: run.results.filter(r => r.action === "passed").length, conversation: run.results.filter(r => r.conversation === "passed").length, done: run.results.length,
  actionOf: run.results.filter(r => r.action !== "not_judged").length, conversationOf: run.results.filter(r => r.conversation !== "not_judged").length });

const PLACES: Record<string, string> = { agent_training_memories: "Çfarë i ke mësuar agjentit", businesses: "Biznesi", ai_agents: "Agjenti", knowledge_entries: "Njohuritë", products: "Produktet", product_variants: "Variantet", booking_services: "Shërbimet", fulfillment_methods: "Dërgesa", fulfillment_zones: "Zonat e dërgesës", payment_methods: "Pagesat", catalogs: "Katalogët", catalog_sections: "Katalogët", visual_workflow_versions: "Procesi i publikuar" };
/** The copied texts, under the names the owner knows. */
export const textsByPlace = (texts: { at: string; text: string }[]) => Object.entries(Object.groupBy(texts, item => PLACES[item.at.split("/")[0]] ?? item.at.split("/")[0]));
